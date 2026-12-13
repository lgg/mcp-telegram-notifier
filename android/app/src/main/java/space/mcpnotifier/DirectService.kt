package space.mcpnotifier

import android.Manifest
import android.app.*
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.MutableStateFlow
import org.json.JSONObject
import kotlin.random.Random

object RuntimeState {
    val events=MutableStateFlow<List<Event>>(emptyList())
    val status=MutableStateFlow("Disconnected")
}
class DirectService:Service(){
    private val scope=CoroutineScope(SupervisorJob()+Dispatchers.IO)
    private lateinit var vault:Vault
    private var connection:Job?=null
    private val manager get()=getSystemService(NotificationManager::class.java)
    override fun onBind(intent:Intent?):IBinder?=null
    override fun onCreate(){super.onCreate();vault=Vault(this)
        manager.createNotificationChannel(NotificationChannel("connection","Direct connection",NotificationManager.IMPORTANCE_LOW))
        manager.createNotificationChannel(NotificationChannel("alerts","Notifications",NotificationManager.IMPORTANCE_HIGH))
        manager.createNotificationChannel(NotificationChannel("silent","Silent notifications",NotificationManager.IMPORTANCE_LOW).apply{setSound(null,null);enableVibration(false)})
    }
    private fun launchIntent()=PendingIntent.getActivity(this,0,Intent(this,MainActivity::class.java),PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    override fun onStartCommand(intent:Intent?,flags:Int,startId:Int):Int{
        val foreground=Notification.Builder(this,"connection").setContentTitle("MCP Notifier").setContentText("Direct connection enabled").setSmallIcon(android.R.drawable.ic_dialog_info).setContentIntent(launchIntent()).setOngoing(true).build()
        if(Build.VERSION.SDK_INT>=34)startForeground(1,foreground,ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)else startForeground(1,foreground)
        if(connection?.isActive!=true)connection=scope.launch{runConnection()}
        return START_NOT_STICKY
    }
    private suspend fun runConnection(){
        var delaySeconds=1L
        while(currentCoroutineContext().isActive){
            val token=vault.token();val origin=vault.prefs.getString("server",null)
            if(token==null||origin==null){RuntimeState.status.value="Not paired";stopSelf();return}
            val api=Api(origin,token)
            try{
                api.stream({snapshot->
                    RuntimeState.events.value=snapshot.events
                    val seen=vault.prefs.getStringSet("seen",emptySet())!!.toMutableSet()
                    val now=System.currentTimeMillis()
                    for(e in snapshot.events){
                        if(!e.active(now)){manager.cancel(e.id,2);continue}
                        val interactive=vault.prefs.getBoolean("interactive",false)
                        if(!Policy.alert(e,now,e.id in seen,snapshot.types,snapshot.pause,interactive))continue
                        if(Build.VERSION.SDK_INT>=33&&checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED)continue
                        if(!manager.areNotificationsEnabled())continue
                        seen.add(e.id);vault.prefs.edit().putStringSet("seen",seen.takeLastSafe(2048)).apply()
                        runCatching{api.post("receipt",JSONObject().put("event_id",e.id).put("state","received"))}
                        val channel=if(vault.prefs.getBoolean("mute",false))"silent" else "alerts"
                        manager.notify(e.id,2,Notification.Builder(this,channel).setContentTitle(e.title).setContentText(e.body).setStyle(Notification.BigTextStyle().bigText(e.body)).setSmallIcon(android.R.drawable.ic_dialog_info).setContentIntent(launchIntent()).setAutoCancel(true).setTimeoutAfter((e.expiresAt-now).coerceAtLeast(1)).build())
                        runCatching{api.post("receipt",JSONObject().put("event_id",e.id).put("state","displayed"))}
                    }
                },{RuntimeState.status.value="Connected";delaySeconds=1})
            }catch(e:CancellationException){throw e}
            catch(_:Exception){RuntimeState.status.value="Disconnected · reconnecting"}
            delay(delaySeconds*1000+Random.nextLong(250));delaySeconds=(delaySeconds*2).coerceAtMost(30)
        }
    }
    override fun onDestroy(){connection?.cancel();scope.cancel();RuntimeState.status.value="Disconnected";super.onDestroy()}
    private fun Set<String>.takeLastSafe(n:Int)=toList().takeLast(n).toSet()
}
