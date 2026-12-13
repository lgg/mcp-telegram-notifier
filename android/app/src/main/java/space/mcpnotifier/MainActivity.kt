package space.mcpnotifier

import android.Manifest
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import kotlinx.coroutines.delay
import org.json.JSONObject

class MainActivity:ComponentActivity(){
    private val pendingLink=kotlinx.coroutines.flow.MutableStateFlow<PairingLink?>(null)
    private fun receiveLink(intent:Intent?){
        if(intent?.action==Intent.ACTION_VIEW)pendingLink.value=PairingLink.parse(intent.dataString)
        // Do not retain the invitation in the activity launch intent.
        intent?.data=null
    }
    override fun onCreate(savedInstanceState:Bundle?){super.onCreate(savedInstanceState);receiveLink(intent);setContent{Notifier()}}
    override fun onNewIntent(intent:Intent){super.onNewIntent(intent);receiveLink(intent)}
    @OptIn(ExperimentalMaterial3Api::class)
    @Composable fun Notifier(){
        val vault=remember{Vault(this)};val prefs=vault.prefs;val scope=rememberCoroutineScope()
        var server by remember{mutableStateOf(prefs.getString("server","")?:"")}
        var name by remember{mutableStateOf(prefs.getString("name","Android")?:"Android")}
        var code by remember{mutableStateOf("")}
        var linkToken by remember{mutableStateOf<String?>(null)}
        var pasteLink by remember{mutableStateOf("")}
        val offeredLink by pendingLink.collectAsState()
        var paired by remember{mutableStateOf(vault.token()!=null)}
        var interactive by remember{mutableStateOf(prefs.getBoolean("interactive",false))}
        var mute by remember{mutableStateOf(prefs.getBoolean("mute",false))}
        var quiet by remember{mutableStateOf(prefs.getBoolean("quiet",false))}
        var quietStart by remember{mutableIntStateOf(prefs.getInt("quietStart",22))}
        var quietEnd by remember{mutableIntStateOf(prefs.getInt("quietEnd",7))}
        var presetMode by remember{mutableStateOf(PresetPolicy.migrateMode(prefs.getString("presetMode",null),prefs.getString("fixedPreset",null),prefs.getBoolean("remotePreset",true)))}
        var mapping by remember{mutableStateOf(PresetPolicy.statuses.associateWith{prefs.getString("statusPreset_"+it,PresetPolicy.defaultMapping(it))?:PresetPolicy.defaultMapping(it)})}
        var fixed by remember{mutableStateOf(prefs.getString("fixedPreset","")?:"")}
        var startAfterBoot by remember{mutableStateOf(prefs.getBoolean("startAfterBoot",false))}
        var vibrationEnabled by remember{mutableStateOf(prefs.getBoolean("vibrationEnabled",true))}
        var notifications by remember{mutableStateOf(prefs.getBoolean("notifications",true))}
        var snoozeSeconds by remember{mutableIntStateOf(prefs.getInt("snoozeSeconds",60))}
        var fallback by remember{mutableStateOf(prefs.getString("fallbackPreset","info")?:"info")}
        var historyDays by remember{mutableIntStateOf(prefs.getInt("historyDays",2))}
        var appearance by remember{mutableStateOf(prefs.getString("appearance",if(prefs.getBoolean("dark",true))"dark" else "light")?:"dark")}
        val dark=appearance=="dark"||(appearance=="system"&&isSystemInDarkTheme())
        var busy by remember{mutableStateOf(false)}
        var message by remember{mutableStateOf("")}
        var tab by remember{mutableIntStateOf(if(paired)0 else 2)}
        var filter by remember{mutableStateOf("")}
        var grouping by remember{mutableStateOf("none")}
        val events by RuntimeState.events.collectAsState();val status by RuntimeState.status.collectAsState()
        val history by RuntimeState.history.collectAsState();val admin by RuntimeState.admin.collectAsState();val effectiveTypes by RuntimeState.effectiveTypes.collectAsState()
        val historyStore=remember{HistoryStore(this)}
        LaunchedEffect(Unit){RuntimeState.history.value=historyStore.merge(emptyList(),historyDays)}
        LaunchedEffect(admin){if(!admin&&tab==5)tab=2}
        var now by remember{mutableLongStateOf(System.currentTimeMillis())}
        LaunchedEffect(Unit){while(true){delay(1000);now=System.currentTimeMillis()}}
        // Keep only transient UI drafts; scrolling or changing tabs must not discard them.
        val drafts=remember{mutableStateMapOf<String,String>()}
        val responding=remember{mutableStateMapOf<String,Boolean>()}
        LaunchedEffect(events,now,paired){
            val active=if(paired)events.filter{it.interactive&&it.active(now)}.map{it.id}.toSet() else emptySet()
            drafts.keys.toList().filter{it !in active}.forEach{drafts.remove(it)}
            responding.keys.toList().filter{it !in active}.forEach{responding.remove(it)}
        }
        fun start(){if(Build.VERSION.SDK_INT>=33)requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS),10);startForegroundService(Intent(this,DirectService::class.java).setAction("start"))}
        fun stop(){QuickControls.disable(this)}
        fun api()=Api(server,vault.token())
        LaunchedEffect(offeredLink){if(offeredLink!=null)tab=2}
        fun changeSubscription(enabled:Boolean){
            interactive=enabled;prefs.edit().putBoolean("interactive",enabled).apply()
            if(paired&&status!="Connected")message=L10n.t("reception.pending")
        }
        MaterialTheme(colorScheme=notifierColorScheme(dark)){
            Scaffold(topBar={TopAppBar(title={Column{Text(L10n.t("app"));Text(L10n.connectionStatus(status),style=MaterialTheme.typography.labelMedium)}})},
                bottomBar={NavigationBar{(listOf("inbox","history","connection","presets","settings")+if(admin)listOf("devices")else emptyList()).forEachIndexed{i,label->NavigationBarItem(selected=tab==i,onClick={tab=i},icon={Text(listOf("▤","◷","↔","♫","⚙","▦")[i])},label={Text(L10n.t(label),maxLines=1,overflow=TextOverflow.Ellipsis)})}}}){padding->
                LazyColumn(Modifier.fillMaxSize().padding(padding).padding(horizontal=16.dp),verticalArrangement=Arrangement.spacedBy(12.dp),contentPadding=PaddingValues(vertical=12.dp)){
                    if(message.isNotEmpty())item{Surface(color=MaterialTheme.colorScheme.surfaceVariant,shape=MaterialTheme.shapes.medium){Text(message,Modifier.fillMaxWidth().padding(12.dp).semantics{liveRegion=LiveRegionMode.Polite},color=MaterialTheme.colorScheme.onSurfaceVariant)}}
                    when(tab){
                        0,1->{
                            item{Column{
                                OutlinedTextField(filter,{filter=it},label={Text(L10n.t("history.search"))},modifier=Modifier.fillMaxWidth())
                                Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),horizontalArrangement=Arrangement.spacedBy(4.dp)){listOf("none","project","task","source").forEach{mode->FilterChip(selected=grouping==mode,onClick={grouping=mode},label={Text(L10n.t("history.group."+mode))})}}
                            }}
                            val selected=(if(tab==0)events else history).filter{(tab!=0||it.receipt!="suppressed"&&it.interactive&&it.active(now)&&interactive)&&HistoryPolicy.matches(it,filter)}.sortedByDescending{it.observedAt?:it.createdAt}
                            if(selected.isEmpty())item{Text(L10n.t(if(tab==0)"history.empty.inbox" else "history.empty.history"))}
                            val groups=selected.groupBy{HistoryPolicy.group(it,grouping)}
                            groups.forEach{(group,records)->
                                if(grouping!="none")item{Text(group?:L10n.t("history.unassigned"),style=MaterialTheme.typography.titleMedium)}
                                items(records,key={it.id}){e->
                                    val delete: (()->Unit)? = if(tab==1) { { scope.launch { try{RuntimeState.history.value=kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO){historyStore.delete(e.id)}}catch(_:Exception){message=L10n.t("history.delete.failed")} }; Unit } } else null
                                    EventCard(e,now,tab==0&&status=="Connected"&&Policy.canAnswer(e,now,effectiveTypes,interactive),delete,drafts[e.id].orEmpty(),{drafts[e.id]=it.take(2000)},responding.containsKey(e.id)){kind,value->
                                        val latest=RuntimeState.events.value.firstOrNull{it.id==e.id}
                                        if(latest!=null&&RuntimeState.status.value=="Connected"&&Policy.canAnswer(latest,System.currentTimeMillis(),RuntimeState.effectiveTypes.value,prefs.getBoolean("interactive",false))&&!responding.containsKey(e.id)){
                                            responding[e.id]=false
                                            scope.launch{
                                                try{api().post("answer",JSONObject().put("event_id",e.id).put("kind",kind).apply{value?.let{put("value",it)}});drafts.remove(e.id);if(responding.containsKey(e.id))responding[e.id]=true;message=L10n.t("ui.response.recorded")}
                                                catch(_:Exception){responding.remove(e.id);message=L10n.t("ui.response.not.confirmed.wait.for.synchronization")}
                                            }
                                        }
                                    }}
                            }
                        }
                        2->item{
                            Column(verticalArrangement=Arrangement.spacedBy(12.dp)){
                                Text(L10n.t("ui.connect.your.server"),style=MaterialTheme.typography.headlineSmall)
                                if(prefs.getBoolean("disablePending",false))Text(L10n.t("reception.pending.disabled"),style=MaterialTheme.typography.bodyMedium)
                                OutlinedTextField(server,{server=it;linkToken=null},label={Text(L10n.t("ui.https.server.url"))},singleLine=true,modifier=Modifier.fillMaxWidth(),enabled=!paired)
                                OutlinedTextField(name,{name=it},label={Text(L10n.t("name"))},singleLine=true,modifier=Modifier.fillMaxWidth(),enabled=!paired)
                                offeredLink?.let{link->AlertDialog(onDismissRequest={pendingLink.value=null},title={Text(L10n.t("ui.review.pairing.invitation"))},text={Text(if(paired)L10n.t("ui.pairing.already.connected") else L10n.t("ui.pairing.review.origin","origin" to link.origin))},confirmButton={TextButton(enabled=!paired,onClick={server=link.origin;code="";linkToken=link.token;pendingLink.value=null}){Text(L10n.t("ui.use.invitation"))}},dismissButton={TextButton(onClick={pendingLink.value=null}){Text(L10n.t("ui.cancel"))}})}
                                if(!paired){
                                    if(linkToken==null){OutlinedTextField(pasteLink,{pasteLink=it.take(4096)},label={Text(L10n.t("ui.paste.pairing.link.optional"))},visualTransformation=PasswordVisualTransformation(),singleLine=true,modifier=Modifier.fillMaxWidth());TextButton(enabled=pasteLink.isNotBlank(),onClick={val parsed=PairingLink.parse(pasteLink);pasteLink="";if(parsed==null)message=L10n.t("ui.invalid.invitation.link") else pendingLink.value=parsed}){Text(L10n.t("ui.review.link"))}}
                                    if(linkToken!=null){Text(L10n.t("ui.secure.invitation.selected.verify.server.before.pairing"));TextButton(onClick={linkToken=null}){Text(L10n.t("ui.use.manual.code.instead"))}}
                                    if(linkToken==null)OutlinedTextField(code,{code=it.filter(Char::isDigit).take(8)},label={Text(L10n.t("code"))},keyboardOptions=KeyboardOptions(keyboardType=KeyboardType.NumberPassword),visualTransformation=PasswordVisualTransformation(),singleLine=true)
                                    Button(enabled=(code.length==8||linkToken!=null)&&!busy,onClick={busy=true;scope.launch{
                                        try{val origin=Policy.origin(server);val result=Api(origin).post("pair",JSONObject().apply{val token=linkToken;if(token!=null)put("invitation_token",token)else put("code",code)}.put("name",name).put("platform","android").put("protocol_version",1).put("types",Api.subscriptions(true)).put("local_types",Api.subscriptions(interactive)).put("reception_enabled",true))
                                            historyStore.reset();LocalActions(this@MainActivity).clear();RuntimeState.history.value=emptyList();vault.save(origin,result.getString("token"));prefs.edit().putString("name",name).apply();server=origin;code="";linkToken=null;paired=true;start();tab=0
                                        }catch(_:Exception){linkToken=null;message=L10n.t("ui.pairing.failed.verify.url.and.invitation")}finally{busy=false}
                                    }}){if(busy){CircularProgressIndicator(Modifier.size(18.dp),strokeWidth=2.dp);Spacer(Modifier.width(8.dp))};Text(L10n.t(if(busy)"ui.pairing.in.progress" else "pair"))}
                                }else{
                                    Button(onClick={start()}){Text(L10n.t("ui.start.direct.connection"))}
                                    OutlinedButton(onClick={stop()}){Text(L10n.t("stop"))}
                                    OutlinedButton(onClick={scope.launch{runCatching{api().post("unpair",JSONObject())}.onSuccess{stop();vault.clear();LocalActions(this@MainActivity).clear();historyStore.reset();RuntimeState.history.value=emptyList();paired=false;RuntimeState.events.value=emptyList();message=L10n.t("ui.device.disconnected")}.onFailure{message=L10n.t("ui.could.not.revoke.device.retry.or.revoke.via.mcp")}}}){Text(L10n.t("unpair"))}
                                }
                                Text(L10n.t("ui.direct.mode.uses.an.ongoing.foreground.notification.android.or.device.battery.restrictions.may.inter"),style=MaterialTheme.typography.bodySmall)
                                val manager=getSystemService(android.app.NotificationManager::class.java)
                                val power=getSystemService(android.os.PowerManager::class.java)
                                Text(L10n.t("ui.notifications")+L10n.t(if(manager.areNotificationsEnabled())"admin.enabled" else "ui.permission.blocked"))
                                Text(L10n.t("ui.battery.optimization")+L10n.t(if(power.isIgnoringBatteryOptimizations(packageName))"ui.battery.exempt" else "ui.battery.managed"))
                                OutlinedButton(onClick={startActivity(Intent(android.provider.Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))}){Text(L10n.t("ui.battery.settings"))}
                            }
                        }
                        3->item{PresetScreen(this@MainActivity,remember{PresetStore(this@MainActivity)}){items->if(paired)scope.launch{runCatching{api().post("presets",JSONObject().put("presets",PresetStore(this@MainActivity).catalog(items)))}.onFailure{message=L10n.t("ui.preset.catalog.sync.pending")}}}}
                        4->item{
                            Column(verticalArrangement=Arrangement.spacedBy(12.dp)){
                                Text(L10n.t("ui.local.preferences"),style=MaterialTheme.typography.headlineSmall)
                                Setting(L10n.t("ui.receive.interactive.requests"),interactive,::changeSubscription)
                                Setting(L10n.t("ui.reconnect.after.reboot.when.android.permits"),startAfterBoot){startAfterBoot=it;prefs.edit().putBoolean("startAfterBoot",it).apply()}
                                Setting(L10n.t("ui.show.notifications"),notifications){notifications=it;prefs.edit().putBoolean("notifications",it).apply();if(!it)AlertPlayer.stop()}
                                Setting(L10n.t("ui.allow.vibration"),vibrationEnabled){vibrationEnabled=it;prefs.edit().putBoolean("vibrationEnabled",it).apply()}
                                Setting(L10n.t("quiet"),mute){mute=it;prefs.edit().putBoolean("mute",it).apply();if(it)AlertPlayer.stop()}
                                Text(L10n.t("ui.snooze")+snoozeSeconds+" seconds");Slider(snoozeSeconds.toFloat(),{snoozeSeconds=it.toInt();prefs.edit().putInt("snoozeSeconds",snoozeSeconds).apply()},valueRange=15f..600f)
                                Text(L10n.t("ui.fallback.preset"));PresetStore(this@MainActivity).list().forEach{p->FilterChip(selected=fallback==p.id,onClick={fallback=p.id;prefs.edit().putString("fallbackPreset",fallback).apply()},label={Text(p.name)})}
                                Text(L10n.t("routing.mode"))
                                Row(Modifier.horizontalScroll(rememberScrollState())){listOf("fixed","status","agent").forEach{mode->FilterChip(selected=presetMode==mode,onClick={presetMode=mode;prefs.edit().putString("presetMode",mode).apply()},label={Text(L10n.t("routing."+mode))})}}
                                val presets=PresetStore(this@MainActivity).list()
                                if(presetMode=="fixed"){
                                    presets.forEach{p->FilterChip(selected=fixed==p.id,onClick={fixed=p.id;prefs.edit().putString("fixedPreset",fixed).apply()},label={Text(p.name)})}
                                }else{
                                    Text(L10n.t("routing.mapping"))
                                    PresetPolicy.statuses.forEach{status->
                                        Text(L10n.t("routing.status."+status))
                                        Row(Modifier.horizontalScroll(rememberScrollState())){
                                            FilterChip(selected=mapping[status].isNullOrEmpty(),onClick={mapping=mapping+(status to "");prefs.edit().putString("statusPreset_"+status,"").apply()},label={Text(L10n.t("routing.fallback"))})
                                            presets.forEach{p->FilterChip(selected=mapping[status]==p.id,onClick={mapping=mapping+(status to p.id);prefs.edit().putString("statusPreset_"+status,p.id).apply()},label={Text(p.name)})}
                                        }
                                    }
                                }
                                Setting(L10n.t("ui.quiet.hours"),quiet){quiet=it;prefs.edit().putBoolean("quiet",it).apply()}
                                if(quiet){Text(L10n.t("ui.from")+quietStart+":00");Slider(quietStart.toFloat(),{quietStart=it.toInt();prefs.edit().putInt("quietStart",quietStart).apply()},valueRange=0f..23f,steps=22);Text(L10n.t("ui.until")+quietEnd+":00");Slider(quietEnd.toFloat(),{quietEnd=it.toInt();prefs.edit().putInt("quietEnd",quietEnd).apply()},valueRange=0f..23f,steps=22)}
                                OutlinedButton(onClick={RuntimeState.stopPlayback?.invoke()?:AlertPlayer.stop()}){Text(L10n.t("ui.stop.active.sound"))}
                                Text(L10n.t("ui.appearance"));Row{listOf("system","light","dark").forEach{mode->FilterChip(selected=appearance==mode,onClick={appearance=mode;prefs.edit().putString("appearance",mode).apply()},label={Text(L10n.t("appearance."+mode))})}}
                                Text(L10n.t("ui.history.retention")+historyDays+" days (0 disables storage)")
                                Slider(historyDays.toFloat(),{historyDays=it.toInt();prefs.edit().putInt("historyDays",historyDays).apply();scope.launch{RuntimeState.history.value=historyStore.merge(emptyList(),historyDays)}},valueRange=0f..30f,steps=29)
                                OutlinedButton(onClick={historyStore.clear();RuntimeState.history.value=emptyList()}){Text(L10n.t("ui.clear.local.history"))}
                                Text(L10n.t("ui.notification.permission.and.channel.settings.are.controlled.by.android"))
                                OutlinedButton(onClick={startActivity(Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(android.provider.Settings.EXTRA_APP_PACKAGE,packageName))}){Text(L10n.t("ui.notification.settings"))}
                            }
                        }
                        5->item{if(admin)ManagementScreen(this@MainActivity,api())}
                    }
                }
            }
        }
    }
    @Composable fun Setting(label:String,checked:Boolean,change:(Boolean)->Unit){Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.SpaceBetween){Text(label,Modifier.weight(1f));Switch(checked,change)}}
    @Composable fun EventCard(e:Event,now:Long,actions:Boolean,onDelete:(()->Unit)?,input:String,changeInput:(String)->Unit,sent:Boolean,submit:(String,String?)->Unit){
        Card(Modifier.fillMaxWidth()){Column(Modifier.padding(16.dp),verticalArrangement=Arrangement.spacedBy(8.dp)){
            Text(e.title,style=MaterialTheme.typography.titleLarge)
            listOf(e.project,e.task,e.source).filterNotNull().filter{it.isNotBlank()}.joinToString(" · ").takeIf{it.isNotBlank()}?.let{Text(it,style=MaterialTheme.typography.labelMedium,color=MaterialTheme.colorScheme.secondary)}
            Text(e.body,style=MaterialTheme.typography.bodyMedium)
            listOf("event.action" to e.action,"event.risk" to e.risk,"event.context" to e.context).forEach{(key,value)->if(!value.isNullOrBlank())Text(L10n.t(key)+": "+value)}
            Text(if(e.active(now))L10n.t("history.pending","seconds" to ((e.expiresAt-now)/1000).coerceAtLeast(0).toString()) else L10n.t("state."+e.state),style=MaterialTheme.typography.labelMedium)
            if(onDelete!=null){e.observedAt?.let{Text(L10n.t("history.observed","time" to java.text.DateFormat.getDateTimeInstance().format(java.util.Date(it))),style=MaterialTheme.typography.labelMedium)};e.appliedPresetName?.let{Text(L10n.t("history.applied","preset" to it),style=MaterialTheme.typography.labelMedium)};Text(L10n.t("history.receipt","state" to e.receipt),style=MaterialTheme.typography.labelMedium);TextButton(onClick=onDelete){Text(L10n.t("history.delete"))}}
            e.progress?.let{LinearProgressIndicator(progress={it/100f},modifier=Modifier.fillMaxWidth())}
            listOf(e.resourceUrl,e.chatUrl).mapNotNull{Policy.link(it)}.forEach{url->TextButton(onClick={runCatching{startActivity(Intent(Intent.ACTION_VIEW,Uri.parse(url)))}}){Text(L10n.t("ui.open.link"))}}
            if(actions&&e.active(now)&&sent)Text(L10n.t("ui.response.syncing"),style=MaterialTheme.typography.labelMedium)
            if(actions&&e.active(now)&&!sent){
                when(e.type){
                    "confirmation"->{Button(onClick={submit("approve",null)}){Text(L10n.t("approve"))};OutlinedButton(onClick={submit("reject",null)}){Text(L10n.t("reject"))};TextButton(onClick={submit("clarify",null)}){Text(L10n.t("clarify"))}}
                    "choice"->e.choices.forEach{(id,label)->OutlinedButton(onClick={submit("choice",id)}){Text(label)}}
                    "text"->{OutlinedTextField(input,changeInput,label={Text(L10n.t("ui.nonsecret.response"))},modifier=Modifier.fillMaxWidth(),minLines=2,maxLines=5);Button(enabled=input.isNotBlank(),onClick={submit("text",input)}){Text(L10n.t("submit"))}}
                }
            }
        }}
    }
}
