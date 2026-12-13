package space.mcpnotifier

import android.Manifest
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.*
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
        var remote by remember{mutableStateOf(prefs.getBoolean("remotePreset",true))}
        var fixed by remember{mutableStateOf(prefs.getString("fixedPreset","")?:"")}
        var startAfterBoot by remember{mutableStateOf(prefs.getBoolean("startAfterBoot",false))}
        var vibrationEnabled by remember{mutableStateOf(prefs.getBoolean("vibrationEnabled",true))}
        var notifications by remember{mutableStateOf(prefs.getBoolean("notifications",true))}
        var snoozeSeconds by remember{mutableIntStateOf(prefs.getInt("snoozeSeconds",60))}
        var fallback by remember{mutableStateOf(prefs.getString("fallbackPreset","info")?:"info")}
        var historyDays by remember{mutableIntStateOf(prefs.getInt("historyDays",2))}
        var dark by remember{mutableStateOf(prefs.getBoolean("dark",true))}
        var busy by remember{mutableStateOf(false)}
        var message by remember{mutableStateOf("")}
        var tab by remember{mutableIntStateOf(if(paired)0 else 2)}
        var filter by remember{mutableStateOf("")}
        val events by RuntimeState.events.collectAsState();val status by RuntimeState.status.collectAsState()
        val history by RuntimeState.history.collectAsState();val admin by RuntimeState.admin.collectAsState()
        val historyStore=remember{HistoryStore(this)}
        LaunchedEffect(Unit){RuntimeState.history.value=historyStore.merge(emptyList(),historyDays)}
        LaunchedEffect(admin){if(!admin&&tab==5)tab=2}
        var now by remember{mutableLongStateOf(System.currentTimeMillis())}
        LaunchedEffect(Unit){while(true){delay(1000);now=System.currentTimeMillis()}}
        fun start(){if(Build.VERSION.SDK_INT>=33)requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS),10);startForegroundService(Intent(this,DirectService::class.java).setAction("start"))}
        fun stop(){prefs.edit().putBoolean("directEnabled",false).apply();stopService(Intent(this,DirectService::class.java))}
        fun api()=Api(server,vault.token())
        LaunchedEffect(offeredLink){if(offeredLink!=null)tab=2}
        fun changeSubscription(enabled:Boolean){
            interactive=enabled;prefs.edit().putBoolean("interactive",enabled).apply()
            if(paired)scope.launch{runCatching{api().post("subscriptions",JSONObject().put("types",Api.subscriptions(enabled)))}.onFailure{message="Server subscription not updated. Local preference applied."}}
        }
        MaterialTheme(colorScheme=if(dark)darkColorScheme()else lightColorScheme()){
            Scaffold(topBar={TopAppBar(title={Column{Text("MCP Notifier");Text(status,style=MaterialTheme.typography.labelMedium)}})},
                bottomBar={NavigationBar{(listOf("Inbox","History","Connection","Presets","Settings")+if(admin)listOf("Devices")else emptyList()).forEachIndexed{i,label->NavigationBarItem(selected=tab==i,onClick={tab=i},icon={Text(listOf("▤","◷","↔","♫","⚙","▦")[i])},label={Text(label)})}}}){padding->
                LazyColumn(Modifier.fillMaxSize().padding(padding).padding(horizontal=16.dp),verticalArrangement=Arrangement.spacedBy(12.dp),contentPadding=PaddingValues(vertical=12.dp)){
                    if(message.isNotEmpty())item{Text(message,color=MaterialTheme.colorScheme.secondary)}
                    when(tab){
                        0,1->{
                            if(tab==1)item{OutlinedTextField(filter,{filter=it},label={Text("Search history")},modifier=Modifier.fillMaxWidth())}
                            val selected=(if(tab==0)events else history).filter{if(tab==0)it.interactive&&it.active(now)&&interactive else listOf(it.title,it.body,it.source,it.project,it.task).any{s->s?.contains(filter,true)==true}}.sortedByDescending{it.createdAt}
                            if(selected.isEmpty())item{Text(if(tab==0)"No pending requests."else"No notifications yet.")}
                            items(selected,key={it.id}){e->EventCard(e,now,tab==0&&status=="Connected"){kind,value->
                                try{api().post("answer",JSONObject().put("event_id",e.id).put("kind",kind).apply{value?.let{put("value",it)}});message="Response recorded";true}catch(_:Exception){message="Response not confirmed. Wait for synchronization.";false}
                            }}
                        }
                        2->item{
                            Column(verticalArrangement=Arrangement.spacedBy(12.dp)){
                                Text("Connect your server",style=MaterialTheme.typography.headlineSmall)
                                OutlinedTextField(server,{server=it;linkToken=null},label={Text("HTTPS server URL")},singleLine=true,modifier=Modifier.fillMaxWidth(),enabled=!paired)
                                OutlinedTextField(name,{name=it},label={Text("Device name")},singleLine=true,modifier=Modifier.fillMaxWidth(),enabled=!paired)
                                offeredLink?.let{link->AlertDialog(onDismissRequest={pendingLink.value=null},title={Text("Review pairing invitation")},text={Text(if(paired)"Disconnect the current device before using another invitation." else "Only continue if you trust this exact server:\n"+link.origin+"\nThe link is not a verified App Link. No request has been sent.")},confirmButton={TextButton(enabled=!paired,onClick={server=link.origin;code="";linkToken=link.token;pendingLink.value=null}){Text("Use invitation")}},dismissButton={TextButton(onClick={pendingLink.value=null}){Text("Cancel")}})}
                                if(!paired){
                                    if(linkToken==null){OutlinedTextField(pasteLink,{pasteLink=it.take(4096)},label={Text("Paste pairing link (optional)")},visualTransformation=PasswordVisualTransformation(),singleLine=true,modifier=Modifier.fillMaxWidth());TextButton(enabled=pasteLink.isNotBlank(),onClick={val parsed=PairingLink.parse(pasteLink);pasteLink="";if(parsed==null)message="Invalid invitation link." else pendingLink.value=parsed}){Text("Review link")}}
                                    if(linkToken!=null){Text("Secure invitation selected. Verify server before pairing.");TextButton(onClick={linkToken=null}){Text("Use manual code instead")}}
                                    if(linkToken==null)OutlinedTextField(code,{code=it.filter(Char::isDigit).take(8)},label={Text("8-digit invitation")},keyboardOptions=KeyboardOptions(keyboardType=KeyboardType.NumberPassword),visualTransformation=PasswordVisualTransformation(),singleLine=true)
                                    Button(enabled=(code.length==8||linkToken!=null)&&!busy,onClick={busy=true;scope.launch{
                                        try{val origin=Policy.origin(server);val result=Api(origin).post("pair",JSONObject().apply{val token=linkToken;if(token!=null)put("invitation_token",token)else put("code",code)}.put("name",name).put("platform","android").put("protocol_version",1).put("types",Api.subscriptions(interactive)))
                                            historyStore.reset();LocalActions(this@MainActivity).clear();RuntimeState.history.value=emptyList();vault.save(origin,result.getString("token"));prefs.edit().putString("name",name).apply();server=origin;code="";linkToken=null;paired=true;start();tab=0
                                        }catch(_:Exception){linkToken=null;message="Pairing failed. Verify URL and invitation."}finally{busy=false}
                                    }}){Text("Pair device")}
                                }else{
                                    Button(onClick={start()}){Text("Start direct connection")}
                                    OutlinedButton(onClick={stop()}){Text("Stop direct connection")}
                                    OutlinedButton(onClick={scope.launch{runCatching{api().post("unpair",JSONObject())}.onSuccess{stop();vault.clear();LocalActions(this@MainActivity).clear();historyStore.reset();RuntimeState.history.value=emptyList();paired=false;RuntimeState.events.value=emptyList();message="Device disconnected."}.onFailure{message="Could not revoke device. Retry or revoke via MCP."}}}){Text("Disconnect device")}
                                }
                                Text("Direct mode uses an ongoing foreground notification. Android or device battery restrictions may interrupt delivery.",style=MaterialTheme.typography.bodySmall)
                                val manager=getSystemService(android.app.NotificationManager::class.java)
                                val power=getSystemService(android.os.PowerManager::class.java)
                                Text("Notifications: "+if(manager.areNotificationsEnabled())"enabled" else "blocked")
                                Text("Battery optimization: "+if(power.isIgnoringBatteryOptimizations(packageName))"exempt" else "managed by Android")
                                OutlinedButton(onClick={startActivity(Intent(android.provider.Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))}){Text("Battery settings")}
                            }
                        }
                        3->item{PresetScreen(this@MainActivity,remember{PresetStore(this@MainActivity)}){items->if(paired)scope.launch{runCatching{api().post("presets",JSONObject().put("presets",PresetStore(this@MainActivity).catalog(items)))}.onFailure{message="Preset catalog sync pending."}}}}
                        4->item{
                            Column(verticalArrangement=Arrangement.spacedBy(12.dp)){
                                Text("Local preferences",style=MaterialTheme.typography.headlineSmall)
                                Setting("Receive interactive requests",interactive,::changeSubscription)
                                Setting("Reconnect after reboot (when Android permits)",startAfterBoot){startAfterBoot=it;prefs.edit().putBoolean("startAfterBoot",it).apply()}
                                Setting("Show notifications",notifications){notifications=it;prefs.edit().putBoolean("notifications",it).apply();if(!it)AlertPlayer.stop()}
                                Setting("Allow vibration",vibrationEnabled){vibrationEnabled=it;prefs.edit().putBoolean("vibrationEnabled",it).apply()}
                                Setting("Mute sound",mute){mute=it;prefs.edit().putBoolean("mute",it).apply();if(it)AlertPlayer.stop()}
                                Text("Snooze: "+snoozeSeconds+" seconds");Slider(snoozeSeconds.toFloat(),{snoozeSeconds=it.toInt();prefs.edit().putInt("snoozeSeconds",snoozeSeconds).apply()},valueRange=15f..600f)
                                Text("Fallback preset");PresetStore(this@MainActivity).list().forEach{p->FilterChip(selected=fallback==p.id,onClick={fallback=p.id;prefs.edit().putString("fallbackPreset",fallback).apply()},label={Text(p.name)})}
                                Setting("Allow remote preset selection",remote){remote=it;prefs.edit().putBoolean("remotePreset",it).apply()}
                                Text("Fixed preset (takes precedence)")
                                listOf(Preset("","Automatic")) .plus(PresetStore(this@MainActivity).list()).forEach{p->FilterChip(selected=fixed==p.id,onClick={fixed=p.id;prefs.edit().putString("fixedPreset",fixed).apply()},label={Text(p.name)})}
                                Setting("Quiet hours",quiet){quiet=it;prefs.edit().putBoolean("quiet",it).apply()}
                                if(quiet){Text("From "+quietStart+":00");Slider(quietStart.toFloat(),{quietStart=it.toInt();prefs.edit().putInt("quietStart",quietStart).apply()},valueRange=0f..23f,steps=22);Text("Until "+quietEnd+":00");Slider(quietEnd.toFloat(),{quietEnd=it.toInt();prefs.edit().putInt("quietEnd",quietEnd).apply()},valueRange=0f..23f,steps=22)}
                                OutlinedButton(onClick={RuntimeState.stopPlayback?.invoke()?:AlertPlayer.stop()}){Text("Stop active sound")}
                                Setting("Dark appearance",dark){dark=it;prefs.edit().putBoolean("dark",it).apply()}
                                Text("History retention: "+historyDays+" days (0 disables storage)")
                                Slider(historyDays.toFloat(),{historyDays=it.toInt();prefs.edit().putInt("historyDays",historyDays).apply();scope.launch{RuntimeState.history.value=historyStore.merge(emptyList(),historyDays)}},valueRange=0f..30f,steps=29)
                                OutlinedButton(onClick={historyStore.clear();RuntimeState.history.value=emptyList()}){Text("Clear local history")}
                                Text("Notification permission and channel settings are controlled by Android.")
                                OutlinedButton(onClick={startActivity(Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(android.provider.Settings.EXTRA_APP_PACKAGE,packageName))}){Text("Notification settings")}
                            }
                        }
                        5->item{if(admin)ManagementScreen(this@MainActivity,api())}
                    }
                }
            }
        }
    }
    @Composable fun Setting(label:String,checked:Boolean,change:(Boolean)->Unit){Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.SpaceBetween){Text(label,Modifier.weight(1f));Switch(checked,change)}}
    @Composable fun EventCard(e:Event,now:Long,actions:Boolean,answer:suspend (String,String?)->Boolean){
        var input by remember(e.id){mutableStateOf("")};var sent by remember(e.id){mutableStateOf(false)}
        val scope=rememberCoroutineScope()
        fun submit(kind:String,value:String?){if(sent)return;sent=true;scope.launch{if(!answer(kind,value))sent=false}}
        Card(Modifier.fillMaxWidth()){Column(Modifier.padding(16.dp),verticalArrangement=Arrangement.spacedBy(8.dp)){
            Text(e.title,style=MaterialTheme.typography.titleLarge)
            listOf(e.project,e.source,e.body,e.action,e.risk,e.context).filterNotNull().filter{it.isNotBlank()}.forEach{Text(it)}
            Text(if(e.active(now))"Pending · "+((e.expiresAt-now)/1000).coerceAtLeast(0)+"s remaining" else e.state,style=MaterialTheme.typography.labelMedium)
            e.progress?.let{LinearProgressIndicator(progress={it/100f},modifier=Modifier.fillMaxWidth())}
            listOf(e.resourceUrl,e.chatUrl).mapNotNull{Policy.link(it)}.forEach{url->TextButton(onClick={runCatching{startActivity(Intent(Intent.ACTION_VIEW,Uri.parse(url)))}}){Text("Open link")}}
            if(actions&&e.active(now)&&!sent){
                when(e.type){
                    "confirmation"->{Button(onClick={submit("approve",null)}){Text("Approve")};OutlinedButton(onClick={submit("reject",null)}){Text("Reject")};TextButton(onClick={submit("clarify",null)}){Text("Clarify")}}
                    "choice"->e.choices.forEach{(id,label)->OutlinedButton(onClick={submit("choice",id)}){Text(label)}}
                    "text"->{OutlinedTextField(input,{input=it.take(2000)},label={Text("Nonsecret response")});Button(enabled=input.isNotBlank(),onClick={submit("text",input)}){Text("Submit")}}
                }
            }
        }}
    }
}
