package space.mcpnotifier

import android.Manifest
import android.app.*
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.net.ConnectivityManager
import android.net.Network
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.sync.withLock
import org.json.JSONObject
import kotlin.random.Random

object RuntimeState {
    val events=MutableStateFlow<List<Event>>(emptyList())
    val history=MutableStateFlow<List<Event>>(emptyList())
    val admin=MutableStateFlow(false)
    val effectiveTypes=MutableStateFlow<Set<String>>(emptySet())
    val status=MutableStateFlow("Disconnected")
    @Volatile var stopPlayback:(()->Unit)?=null
}
class DirectService:Service(){
    private val scope=CoroutineScope(SupervisorJob()+Dispatchers.IO)
    private lateinit var vault:Vault
    private var connection:Job?=null
    private var disableJob:Job?=null
    private val receptionMutex=kotlinx.coroutines.sync.Mutex()
    @Volatile private var currentApi:Api?=null
    private val connectivity get()=getSystemService(ConnectivityManager::class.java)
    private val networkCallback=object:ConnectivityManager.NetworkCallback(){
        override fun onAvailable(network:Network){currentApi?.disconnectStream()}
        override fun onLost(network:Network){currentApi?.disconnectStream();RuntimeState.status.value="Network unavailable"}
    }
    private val displayedRevisions=mutableMapOf<String,Int>()
    private var lastSoundAt=0L
    private val audio by lazy{AudioScheduler(this){id,state->RuntimeState.events.value.firstOrNull{it.id==id}?.let{reportLocal(it,state)}}}
    private val snoozeJobs=java.util.concurrent.ConcurrentHashMap<String,Job>()
    private val localActions by lazy{LocalActions(this)}
    private val ackInFlight=java.util.concurrent.ConcurrentHashMap.newKeySet<String>()
    private val deliveryInFlight=java.util.concurrent.ConcurrentHashMap.newKeySet<String>()
    private val manager get()=getSystemService(NotificationManager::class.java)
    private val prefListener=android.content.SharedPreferences.OnSharedPreferenceChangeListener{_,key->
        if(key=="mute"&&vault.prefs.getBoolean("mute",false)){audio.clear()}
        if(key=="notifications"&&!vault.prefs.getBoolean("notifications",true)){audio.clear();manager.activeNotifications.filter{it.id==2}.forEach{manager.cancel(it.tag,it.id)}}
        if(key=="interactive"){if(!vault.prefs.getBoolean("interactive",false))RuntimeState.events.value.filter{it.interactive}.forEach{manager.cancel(it.id,2);audio.stop(it.id)};currentApi?.disconnectStream()}
    }
    override fun onBind(intent:Intent?):IBinder?=null
    override fun onCreate(){super.onCreate();vault=Vault(this);RuntimeState.stopPlayback={audio.clear();AlertPlayer.stop()};vault.prefs.registerOnSharedPreferenceChangeListener(prefListener)
        RuntimeState.history.value=HistoryStore(this).list()
        runCatching{connectivity.registerDefaultNetworkCallback(networkCallback)}
        manager.createNotificationChannel(NotificationChannel("connection","Direct connection",NotificationManager.IMPORTANCE_LOW))
        manager.createNotificationChannel(NotificationChannel("alerts","Notifications",NotificationManager.IMPORTANCE_HIGH))
        manager.createNotificationChannel(NotificationChannel("silent","Silent notifications",NotificationManager.IMPORTANCE_LOW).apply{setSound(null,null);enableVibration(false)})
        scope.launch{while(isActive){delay(5000);if(RuntimeState.status.value=="Connected"){
            val events=RuntimeState.events.value;val seen=vault.prefs.getStringSet("seen",emptySet())!!.toSet()
            events.filter{it.active(System.currentTimeMillis())&&localActions.get(it.id)?.until==-1L&&it.receipt!="acknowledged"&&it.receipt!="suppressed"}.take(8).forEach{reconcileAck(it)}
            events.filter{localActions.get(it.id)?.until!=-1L&&ReceiptRecovery.next(it.active(System.currentTimeMillis()),it.receipt,it.id in seen,it.id+":presented" in seen)!=null}.take(8).forEach{reconcileDelivery(it,seen)}
        }}}
    }
    private fun launchIntent()=PendingIntent.getActivity(this,0,Intent(this,MainActivity::class.java),PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    private fun actionIntent(kind:String,e:Event):PendingIntent {
        val intent=Intent(this,DirectService::class.java).setAction(kind).setData(android.net.Uri.parse("notifier-action://"+kind+"/"+e.id)).putExtra("event_id",e.id)
        return PendingIntent.getService(this,0,intent,PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }
    private fun applied(e:Event):Preset{
        val prefs=vault.prefs
        val fixed=prefs.getString("fixedPreset",null)
        val mode=PresetPolicy.migrateMode(prefs.getString("presetMode",null),fixed,prefs.getBoolean("remotePreset",true))
        val mapping=PresetPolicy.statuses.associateWith{prefs.getString("statusPreset_"+it,PresetPolicy.defaultMapping(it))?:PresetPolicy.defaultMapping(it)}
        return PresetPolicy.choose(PresetStore(this).list(),mode,fixed,e.presetId,e.status,prefs.getString("fallbackPreset","info"),mapping)
    }
    private fun localAction(kind:String,id:String){
        val e=RuntimeState.events.value.firstOrNull{it.id==id}?:return
        audio.stop(id)
        if(kind=="stop")return
        val now=System.currentTimeMillis();val deadline=PresetPolicy.deadline(e,applied(e))
        if(!Policy.canPresent(e,now,RuntimeState.effectiveTypes.value,0,vault.prefs.getBoolean("interactive",false))||deadline<=now){manager.cancel(id,2);return}
        if(kind=="ack"&&!e.interactive){if(runCatching{localActions.set(id,-1,e.expiresAt)}.isFailure){RuntimeState.status.value="Local action could not be saved";return};manager.cancel(id,2);snoozeJobs.remove(id)?.cancel();reconcileAck(e)}
        if(kind=="snooze"){
            snoozeJobs.remove(id)?.cancel()
            val until=PresetPolicy.snooze(now,deadline,vault.prefs.getInt("snoozeSeconds",60))?:return
            if(runCatching{localActions.set(id,until,deadline)}.isFailure){RuntimeState.status.value="Local action could not be saved";return};manager.cancel(id,2);scheduleSnooze(id,until)
        }
    }
    private fun reportLocal(e:Event,state:String){val api=currentApi?:return;scope.launch{runCatching{api.post("receipt",JSONObject().put("event_id",e.id).put("state",state))}}}
    private fun reconcileDelivery(e:Event,seen:Set<String>){
        val api=currentApi?:return
        val state=ReceiptRecovery.next(e.active(System.currentTimeMillis()),e.receipt,e.id in seen,e.id+":presented" in seen)?:return
        if(!deliveryInFlight.add(e.id))return
        scope.launch{try{api.post("receipt",JSONObject().put("event_id",e.id).put("state",state))}catch(cancel:CancellationException){throw cancel}catch(_:Exception){}finally{deliveryInFlight.remove(e.id)}}
    }
    private fun reconcileAck(e:Event){
        val api=currentApi?:return
        if(e.interactive||!e.active(System.currentTimeMillis())||e.receipt=="suppressed"||!ackInFlight.add(e.id))return
        scope.launch{
            try{
                if(e.receipt=="queued")api.post("receipt",JSONObject().put("event_id",e.id).put("state","received"))
                api.post("receipt",JSONObject().put("event_id",e.id).put("state","acknowledged"))
            }catch(cancel:CancellationException){throw cancel}catch(_:Exception){}finally{ackInFlight.remove(e.id)}
        }
    }
    private fun scheduleSnooze(id:String,until:Long){
        synchronized(snoozeJobs){if(snoozeJobs[id]?.isActive==true)return
        snoozeJobs[id]=scope.launch{
            delay((until-System.currentTimeMillis()).coerceAtLeast(1))
            val e=RuntimeState.events.value.firstOrNull{it.id==id}
            if(e!=null&&e.active(System.currentTimeMillis())&&vault.prefs.getBoolean("directEnabled",false))currentApi?.disconnectStream()
            snoozeJobs.remove(id)
        }}
    }
    private suspend fun syncReception(api:Api,enabled:Boolean):Unit=receptionMutex.withLock {
        api.post("reception",JSONObject().put("enabled",enabled).put("types",Api.subscriptions(vault.prefs.getBoolean("interactive",false))))
        if(!enabled)check(vault.prefs.edit().putBoolean("disablePending",false).commit())
    }
    override fun onStartCommand(intent:Intent?,flags:Int,startId:Int):Int{
        val kind=intent?.action
        if(kind in setOf("ack","stop","snooze")){if(connection?.isActive!=true){stopSelf();return START_NOT_STICKY};intent?.getStringExtra("event_id")?.let{localAction(kind!!,it)};return START_STICKY}
        if(kind=="start")vault.prefs.edit().putBoolean("directEnabled",true).apply()
        if(kind=="disable")vault.prefs.edit().putBoolean("directEnabled",false).putBoolean("disablePending",true).commit()
        if(kind!="disable"&&!vault.prefs.getBoolean("directEnabled",false)){stopSelf();return START_NOT_STICKY}
        val foreground=Notification.Builder(this,"connection").setContentTitle("MCP Notifier").setContentText(if(kind=="disable")L10n.t("reception.pending.disabled") else L10n.t("reception.starting")).setSmallIcon(android.R.drawable.ic_dialog_info).setContentIntent(launchIntent()).setOngoing(true).build()
        if(Build.VERSION.SDK_INT>=34)startForeground(1,foreground,ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)else startForeground(1,foreground)
        if(kind=="disable"){
            audio.clear();manager.activeNotifications.filter{it.id==2}.forEach{manager.cancel(it.tag,it.id)};RuntimeState.events.value=emptyList();RuntimeState.admin.value=false;RuntimeState.effectiveTypes.value=emptySet();RuntimeState.status.value="Disabled locally"
            currentApi?.disconnectStream();val old=connection;old?.cancel();connection=null
            if(disableJob?.isActive!=true)disableJob=scope.launch{
                old?.join()
                try{val token=vault.token();val origin=vault.prefs.getString("server",null);if(token!=null&&origin!=null&&vault.prefs.getBoolean("disablePending",false))syncReception(Api(origin,token),false)}catch(cancel:CancellationException){throw cancel}catch(_:Exception){}
                finally{QuickControls.refresh(this@DirectService);if(!vault.prefs.getBoolean("directEnabled",false))stopSelf()}
            }
        }else if(connection?.isActive!=true){val stopping=disableJob;connection=scope.launch{stopping?.join();runConnection()}}
        QuickControls.refresh(this)
        return START_STICKY
    }
    private suspend fun runConnection(){
        var delaySeconds=1L
        while(currentCoroutineContext().isActive){
            val token=vault.token();val origin=vault.prefs.getString("server",null)
            if(token==null||origin==null){RuntimeState.status.value="Not paired";stopSelf();return}
            val api=Api(origin,token);currentApi=api
            try{
                if(vault.prefs.getBoolean("disablePending",false))syncReception(api,false)
                if(!vault.prefs.getBoolean("directEnabled",false))return
                syncReception(api,true)
                api.post("presets",JSONObject().put("presets",PresetStore(this).catalog()))
                api.stream({snapshot->
                    if(!vault.prefs.getBoolean("directEnabled",false))return@stream
                    val desired=Api.strings(Api.subscriptions(vault.prefs.getBoolean("interactive",false))).toSet()
                    if(!snapshot.receptionEnabled||snapshot.localTypes!=desired){api.disconnectStream();return@stream}
                    RuntimeState.events.value=snapshot.events;RuntimeState.admin.value=snapshot.admin;RuntimeState.effectiveTypes.value=snapshot.types
                    if(RuntimeState.status.value!="Connected"){RuntimeState.status.value="Connected";delaySeconds=1;QuickControls.refresh(this)}
                    runCatching{RuntimeState.history.value=HistoryStore(this).merge(snapshot.events,vault.prefs.getInt("historyDays",2))}
                    val liveIds=snapshot.events.map{it.id}.toSet()
                    audio.retain(snapshot.events.filter{Policy.canPresent(it,System.currentTimeMillis(),snapshot.types,snapshot.pause,vault.prefs.getBoolean("interactive",false))}.map{it.id}.toSet())
                    displayedRevisions.keys.filter{it !in liveIds}.forEach{manager.cancel(it,2);displayedRevisions.remove(it)}
                    val seen=vault.prefs.getStringSet("seen",emptySet())!!.filter{it.substringBefore(":") in liveIds}.toMutableSet()
                    val now=System.currentTimeMillis()
                    for(e in snapshot.events){
                        if(!e.active(now)){manager.cancel(e.id,2);displayedRevisions.remove(e.id);continue}
                        val interactive=vault.prefs.getBoolean("interactive",false)
                        val action=localActions.get(e.id)
                        if(action?.until==-1L||e.receipt=="acknowledged"){manager.cancel(e.id,2);audio.stop(e.id);if(e.receipt=="acknowledged"&&action!=null)runCatching{localActions.remove(e.id)} else if(action?.until==-1L)reconcileAck(e);continue}
                        if(action!=null&&action.until>now){scheduleSnooze(e.id,action.until);continue}
                        val replay=action!=null&&action.until in 1L..now
                        val reminderKey=e.id+":reminder"
                        val reminder=Policy.reminder(e,now,reminderKey in seen,snapshot.types,snapshot.pause,interactive)
                        val update=!replay&&!reminder&&displayedRevisions[e.id]?.let{e.revision>it}==true
                        if(!Policy.canPresent(e,now,snapshot.types,snapshot.pause,interactive)){manager.cancel(e.id,2);audio.stop(e.id);continue}
                        if(!replay&&!reminder&&!update&&!Policy.alert(e,now,e.id in seen,snapshot.types,snapshot.pause,interactive))continue
                        if(Build.VERSION.SDK_INT>=33&&checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED)continue
                        if(!manager.areNotificationsEnabled())continue
                        val prefs=vault.prefs
                        val preset=applied(e)
                        val deadline=PresetPolicy.deadline(e,preset)
                        if(deadline<=now||!prefs.getBoolean("notifications",true)){manager.cancel(e.id,2);continue}
                        if(replay&&runCatching{localActions.remove(e.id)}.isFailure)continue
                        val quiet=prefs.getBoolean("quiet",false)&&PresetPolicy.quiet(java.util.Calendar.getInstance().get(java.util.Calendar.HOUR_OF_DAY),prefs.getInt("quietStart",22),prefs.getInt("quietEnd",7))
                        val presentation=PresetPolicy.presentation(preset,quiet,prefs.getBoolean("mute",false),prefs.getBoolean("vibrationEnabled",true),update)
                        val playSound=presentation.sound&&(preset.sound=="custom"||now-lastSoundAt>=1000)
                        val channel=if(update)manager.activeNotifications.firstOrNull{it.tag==e.id&&it.id==2}?.notification?.channelId?:"silent" else if(!playSound&&!presentation.vibration)"silent" else channelFor(preset,playSound,presentation.vibration)
                        val osChannel=manager.getNotificationChannel(channel)
                        if(osChannel.importance==NotificationManager.IMPORTANCE_NONE)continue
                        if(reminder){seen.add(reminderKey);if(!prefs.edit().putStringSet("seen",seen.toSet()).commit())continue}
                        if(!update&&!replay&&!reminder){
                            seen.add(e.id);if(!prefs.edit().putStringSet("seen",seen.toSet()).commit())continue
                            runCatching{api.post("receipt",JSONObject().put("event_id",e.id).put("state","received"))}
                        }
                        val builder=Notification.Builder(this,channel).setContentTitle(if(e.interactive||preset.titleOverride.isBlank())e.title else preset.titleOverride).setSmallIcon(icon(preset.icon)).setColor(android.graphics.Color.parseColor(preset.accent)).setVisibility(Notification.VISIBILITY_PRIVATE).setContentIntent(launchIntent()).setAutoCancel(true).setOnlyAlertOnce(!reminder).setTimeoutAfter((deadline-now).coerceAtLeast(1))
                        builder.addAction(Notification.Action.Builder(null,"Stop sound",actionIntent("stop",e)).build())
                        builder.addAction(Notification.Action.Builder(null,"Snooze",actionIntent("snooze",e)).build())
                        if(!e.interactive)builder.addAction(Notification.Action.Builder(null,"Acknowledge",actionIntent("ack",e)).build())
                        if(e.interactive||preset.showBody)builder.setContentText(e.body).setStyle(Notification.BigTextStyle().bigText(e.body))
                        e.progress?.let{builder.setProgress(100,it,false)}
                        manager.notify(e.id,2,builder.build());displayedRevisions[e.id]=e.revision
                        runCatching{RuntimeState.history.value=HistoryStore(this).markPresented(e.id,preset.name)}
                        if(!update){seen.add(e.id);seen.add(e.id+":presented");if(prefs.edit().putStringSet("seen",seen.toSet()).commit())reconcileDelivery(e,seen.toSet())}
                        if(playSound){
                            lastSoundAt=now
                            if(preset.sound=="custom"&&channel!="silent"&&osChannel.importance>=NotificationManager.IMPORTANCE_DEFAULT)audio.submit(AudioJob(e.id,preset,deadline))
                        }
                    }
                },{RuntimeState.status.value="Synchronizing";QuickControls.refresh(this)})
            }catch(e:CancellationException){throw e}
            catch(e:HttpFailure){if(e.status==401){RuntimeState.admin.value=false;RuntimeState.effectiveTypes.value=emptySet();RuntimeState.events.value=emptyList();RuntimeState.status.value="Pairing revoked";vault.prefs.edit().putBoolean("directEnabled",false).apply();stopSelf();return}else RuntimeState.status.value="Disconnected · reconnecting"}
            catch(_:Exception){RuntimeState.status.value="Disconnected · reconnecting"}
            finally{currentApi=null;audio.clear();RuntimeState.admin.value=false;RuntimeState.effectiveTypes.value=emptySet();if(RuntimeState.status.value=="Connected"||RuntimeState.status.value=="Synchronizing")RuntimeState.status.value="Disconnected · reconnecting";QuickControls.refresh(this)}
            delay(delaySeconds*1000+Random.nextLong(250));delaySeconds=(delaySeconds*2).coerceAtMost(30)
        }
    }
    private fun icon(name:String)=when(name){"success"->R.drawable.ic_success;"warning"->R.drawable.ic_warning;"error"->R.drawable.ic_error;else->R.drawable.ic_info}
    private fun channelFor(p:Preset,soundEnabled:Boolean,vibrationEnabled:Boolean):String {
        val signature=listOf(p.id,p.sound,p.vibration,p.pattern,p.importance,soundEnabled,vibrationEnabled).joinToString("|").hashCode().toUInt().toString(16)
        val id="preset-"+signature
        if(manager.getNotificationChannel(id)==null){
            // Never silently change an existing user-controlled channel.
            if(manager.notificationChannels.count{it.id.startsWith("preset-")}>=256)return "silent"
            val channel=NotificationChannel(id,p.name,when(p.importance){
                2->NotificationManager.IMPORTANCE_LOW
                4->NotificationManager.IMPORTANCE_HIGH
                else->NotificationManager.IMPORTANCE_DEFAULT
            })
            if(p.sound!="system"||!soundEnabled)channel.setSound(null,null)
            channel.enableVibration(vibrationEnabled&&p.vibration!="off")
            if(vibrationEnabled&&p.vibration=="custom")channel.vibrationPattern=p.pattern.toLongArray()
            manager.createNotificationChannel(channel)
        }
        return id
    }
    override fun onDestroy(){vault.prefs.unregisterOnSharedPreferenceChangeListener(prefListener);RuntimeState.stopPlayback=null;audio.clear();AlertPlayer.stop();currentApi?.disconnectStream();runCatching{connectivity.unregisterNetworkCallback(networkCallback)};connection?.cancel();scope.cancel();RuntimeState.admin.value=false;RuntimeState.effectiveTypes.value=emptySet();RuntimeState.events.value=emptyList();manager.activeNotifications.filter{it.id==2}.forEach{manager.cancel(it.tag,it.id)};if(RuntimeState.status.value!="Pairing revoked")RuntimeState.status.value="Disconnected";QuickControls.refresh(this);super.onDestroy()}
    private fun Set<String>.takeLastSafe(n:Int)=toList().takeLast(n).toSet()
}
