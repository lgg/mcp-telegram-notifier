package space.mcpnotifier

import android.content.Context
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

@Composable fun ManagementScreen(context:Context,api:Api){
    val scope=rememberCoroutineScope()
    var config by remember{mutableStateOf<JSONObject?>(null)}
    var error by remember{mutableStateOf("")}
    var loading by remember{mutableStateOf(false)}
    var confirm by remember{mutableStateOf<Triple<String,String,JSONObject>?>(null)}
    var backup by remember{mutableStateOf<JSONObject?>(null)}
    var pauseTarget by remember{mutableStateOf<Triple<String,String,String>?>(null)}
    var renameTarget by remember{mutableStateOf<Pair<String,String>?>(null)}
    var subscriptionTarget by remember{mutableStateOf<JSONObject?>(null)}
    var editor by remember{mutableStateOf<Pair<String,JSONObject>?>(null)}
    var exportData by remember{mutableStateOf<JSONObject?>(null)}
    suspend fun refresh(){if(loading)return;loading=true;try{config=api.manage("config");error=""}catch(_:Exception){error=L10n.t("ui.could.not.read.configuration.check.your.admin.grant.and.connection")}finally{loading=false}}
    val exportPicker=rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/json")){uri->
        if(uri!=null)scope.launch{try{val data=exportData?:return@launch;withContext(Dispatchers.IO){context.contentResolver.openOutputStream(uri)?.use{it.write(data.toString(2).toByteArray())}?:error("No output")};exportData=null}catch(_:Exception){error=L10n.t("ui.backup.export.failed")}}
    }
    val importPicker=rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()){uri->
        if(uri!=null)scope.launch{try{
            val data=withContext(Dispatchers.IO){context.contentResolver.openInputStream(uri)?.use{stream->val out=java.io.ByteArrayOutputStream();val buf=ByteArray(4096);while(true){val n=stream.read(buf);if(n<0)break;require(out.size()+n<=65536);out.write(buf,0,n)};JSONObject(out.toString("UTF-8"))}?:error("No input")}
            backup=data
        }catch(_:Exception){error=L10n.t("ui.backup.validation.failed")}}
    }
    suspend fun previewImport(data:JSONObject,mode:String){
        try{val rev=config?.getLong("revision")?:return
            val args=JSONObject().put("backup",data).put("mode",mode).put("preview",true).put("revision",rev)
            val preview=api.manage("import",args,true);val unresolved=preview.getJSONArray("unresolved")
            confirm=Triple(L10n.t("admin.import.preview","mode" to mode,"groups" to preview.getInt("group_count").toString(),"profiles" to preview.getInt("profile_count").toString(),"subscriptions" to preview.optInt("subscription_count").toString(),"unresolved" to if(unresolved.length()==0)L10n.t("admin.none") else unresolved.toString()),"import",args.put("preview",false))
        }catch(_:Exception){error=L10n.t("ui.backup.validation.failed")}
    }
    LaunchedEffect(Unit){refresh()}
    fun ask(label:String,op:String,args:JSONObject){args.put("revision",config?.getLong("revision")?:-1);confirm=Triple(label,op,args)}
    Column(verticalArrangement=Arrangement.spacedBy(12.dp)){
        Text(L10n.t("ui.central.routing"),style=MaterialTheme.typography.headlineSmall)
        Text(L10n.t("ui.only.explicitly.granted.administrators.can.edit.shared.configuration.local.settings.still.take.prece"))
        if(error.isNotBlank())Text(error,color=MaterialTheme.colorScheme.error)
        OutlinedButton(enabled=!loading,onClick={scope.launch{refresh()}}){Text(L10n.t("ui.refresh"))}
        if(loading)LinearProgressIndicator(Modifier.fillMaxWidth())
        val current=config
        if(current!=null){
            Text(L10n.t("ui.presence.profiles"),style=MaterialTheme.typography.titleLarge)
            val active=current.getString("active_profile");val profiles=current.getJSONArray("profiles");val devices=current.getJSONArray("devices")
            val names=(0 until devices.length()).associate{val d=devices.getJSONObject(it);d.getString("id") to d.getString("name")}
            for(i in 0 until profiles.length()){
                val item=profiles.getJSONObject(i);val id=item.getString("id");val name=item.getString("name")
                Card(Modifier.fillMaxWidth()){Column(Modifier.padding(12.dp)){
                    Text(name+if(id==active)" · "+L10n.t("admin.active") else "")
                    item.optJSONObject("eligible_by_type")?.let{routes->Text(L10n.t("admin.routing.preview"),style=MaterialTheme.typography.labelMedium);listOf("notification","confirmation","choice","text").forEach{kind->val labels=Api.strings(routes.optJSONArray(kind)?:JSONArray()).mapNotNull{names[it]};Text(L10n.t("event."+kind)+": "+labels.joinToString(", ").ifBlank{L10n.t("admin.none")},style=MaterialTheme.typography.bodySmall)}}
                    Row{TextButton(enabled=id!=active,onClick={ask(L10n.t("admin.activate.confirm","name" to name),"activate",JSONObject().put("profile_id",id))}){Text(L10n.t("ui.activate"))};TextButton(onClick={editor="profile" to JSONObject(item.toString())}){Text(L10n.t("ui.edit"))};TextButton(enabled=id!=active,onClick={ask(L10n.t("admin.delete.confirm","name" to name),"profile",JSONObject().put("id",id).put("delete",true))}){Text(L10n.t("ui.delete"))}}
                }}
            }
            OutlinedButton(onClick={editor="profile" to JSONObject().put("name","").put("device_ids",JSONArray()).put("group_ids",JSONArray()).put("types",JSONArray(listOf("notification","confirmation","choice","text")))}){Text(L10n.t("ui.new.profile"))}
            Text(L10n.t("ui.groups"),style=MaterialTheme.typography.titleLarge)
            val groups=current.getJSONArray("groups")
            for(i in 0 until groups.length()){
                val g=groups.getJSONObject(i);val id=g.getString("id");val name=g.getString("name")
                Card(Modifier.fillMaxWidth()){Column(Modifier.padding(12.dp)){
                    Text(name)
                    val groupUntil=g.optLong("paused_until",0);if(groupUntil==-1L||groupUntil>System.currentTimeMillis())Text(L10n.t("admin.paused","until" to if(groupUntil==-1L)L10n.t("admin.indefinite") else java.text.DateFormat.getDateTimeInstance().format(java.util.Date(groupUntil))))
                    Row{TextButton(onClick={editor="group" to JSONObject(g.toString())}){Text(L10n.t("ui.edit"))};TextButton(onClick={ask(L10n.t("admin.delete.confirm","name" to name),"group",JSONObject().put("id",id).put("delete",true))}){Text(L10n.t("ui.delete"))}}
                    Row{TextButton(onClick={pauseTarget=Triple("group_id",id,name)}){Text(L10n.t("admin.pause"))};TextButton(onClick={ask(L10n.t("admin.restore.confirm","name" to name),"pause",JSONObject().put("group_id",id).put("seconds",0))}){Text(L10n.t("ui.restore"))}}
                }}
            }
            OutlinedButton(onClick={editor="group" to JSONObject().put("name","").put("device_ids",JSONArray())}){Text(L10n.t("ui.new.group"))}
            Text(L10n.t("devices"),style=MaterialTheme.typography.titleLarge)
            for(i in 0 until devices.length()){
                val d=devices.getJSONObject(i);val id=d.getString("id");val name=d.getString("name");val until=d.getLong("paused_until")
                Card(Modifier.fillMaxWidth()){Column(Modifier.padding(12.dp)){
                    Text(name+" · "+d.getString("platform"))
                    if(until==-1L||until>System.currentTimeMillis())Text(L10n.t("admin.paused","until" to if(until==-1L)L10n.t("admin.indefinite") else java.text.DateFormat.getDateTimeInstance().format(java.util.Date(until))))
                    Text(L10n.t("admin.local.reception","state" to L10n.t(if(d.optBoolean("reception_enabled",true))"admin.enabled" else "admin.disabled")))
                    Text(L10n.t("admin.effective.types","types" to Api.strings(d.optJSONArray("effective_types")?:d.getJSONArray("types")).joinToString(", ").ifBlank{L10n.t("admin.none")}))
                    TextButton(onClick={subscriptionTarget=JSONObject(d.toString())}){Text(L10n.t("admin.subscriptions"))}
                    Row{TextButton(onClick={pauseTarget=Triple("device_id",id,name)}){Text(L10n.t("admin.pause"))};TextButton(onClick={ask(L10n.t("admin.restore.confirm","name" to name),"pause",JSONObject().put("device_id",id).put("seconds",0))}){Text(L10n.t("ui.restore"))}}
                    Row{TextButton(onClick={renameTarget=id to name}){Text(L10n.t("admin.rename"))};TextButton(onClick={ask(L10n.t("admin.revoke.confirm","name" to name),"revoke",JSONObject().put("device_id",id))}){Text(L10n.t("admin.revoke"))}}
                }}
            }
            editor?.let{(op,item)->
                var name by remember(item){mutableStateOf(item.optString("name"))}
                var ids by remember(item){mutableStateOf(Api.strings(item.optJSONArray("device_ids")?:JSONArray()).toSet())}
                var groupIds by remember(item){mutableStateOf(Api.strings(item.optJSONArray("group_ids")?:JSONArray()).toSet())}
                var types by remember(item){mutableStateOf(Api.strings(item.optJSONArray("types")?:JSONArray()).toSet())}
                Text(L10n.t(if(op=="profile")"admin.edit.profile" else "admin.edit.group"),style=MaterialTheme.typography.titleLarge)
                OutlinedTextField(name,{name=it.take(100)},label={Text(L10n.t("ui.name"))})
                for(i in 0 until devices.length()){
                    val d=devices.getJSONObject(i);val id=d.getString("id")
                    Row{Checkbox(id in ids,{ids=if(it)ids+id else ids-id});Text(d.getString("name"),Modifier.padding(top=12.dp))}
                }
                if(op=="profile"){
                    for(i in 0 until groups.length()){
                        val g=groups.getJSONObject(i);val id=g.getString("id")
                        Row{Checkbox(id in groupIds,{groupIds=if(it)groupIds+id else groupIds-id});Text(g.getString("name"),Modifier.padding(top=12.dp))}
                    }
                    listOf("notification","confirmation","choice","text").forEach{t->Row{Checkbox(t in types,{types=if(it)types+t else types-t});Text(L10n.t("event."+t),Modifier.padding(top=12.dp))}}
                }
                Row{Button(enabled=name.isNotBlank(),onClick={val args=JSONObject().put("name",name).put("device_ids",JSONArray(ids.toList()));if(item.has("id"))args.put("id",item.getString("id"));if(op=="profile")args.put("group_ids",JSONArray(groupIds.toList())).put("types",JSONArray(types.toList()));ask(L10n.t(if(op=="profile")"admin.save.profile" else "admin.save.group"),op,args);editor=null}){Text(L10n.t("ui.save"))};TextButton(onClick={editor=null}){Text(L10n.t("ui.cancel"))}}
            }
            Text(L10n.t("ui.configuration.backup"),style=MaterialTheme.typography.titleLarge)
            OutlinedButton(onClick={scope.launch{try{exportData=api.manage("export");exportPicker.launch("notifier-config.json")}catch(_:Exception){error=L10n.t("ui.backup.export.failed")}}}){Text(L10n.t("ui.export"))}
            OutlinedButton(onClick={importPicker.launch(arrayOf("application/json","text/plain"))}){Text(L10n.t("admin.preview.backup"))}
        }
        backup?.let{data->AlertDialog(onDismissRequest={backup=null},title={Text(L10n.t("admin.preview.backup"))},text={Text(L10n.t("admin.import.mode"))},
            confirmButton={TextButton(onClick={backup=null;scope.launch{previewImport(data,"merge")}}){Text(L10n.t("admin.merge"))}},
            dismissButton={Row{TextButton(onClick={backup=null;scope.launch{previewImport(data,"replace")}}){Text(L10n.t("admin.replace"))};TextButton(onClick={backup=null}){Text(L10n.t("ui.cancel"))}}})}
        pauseTarget?.let{(field,id,name)->
            var minutes by remember(field,id){mutableStateOf("30")}
            val duration=minutes.toIntOrNull()?.takeIf{it in 1..10080}
            AlertDialog(onDismissRequest={pauseTarget=null},title={Text(L10n.t("admin.pause"))},text={Column{Text(name);OutlinedTextField(minutes,{minutes=it.filter(Char::isDigit).take(5)},label={Text(L10n.t("admin.minutes"))},singleLine=true)}},
                confirmButton={TextButton(enabled=duration!=null,onClick={pauseTarget=null;ask(L10n.t("admin.pause.confirm","name" to name),"pause",JSONObject().put(field,id).put("seconds",duration!!*60))}){Text(L10n.t("admin.pause"))}},
                dismissButton={Row{TextButton(onClick={pauseTarget=null;ask(L10n.t("admin.pause.indefinite.confirm","name" to name),"pause",JSONObject().put(field,id).put("seconds",JSONObject.NULL))}){Text(L10n.t("admin.indefinite"))};TextButton(onClick={pauseTarget=null}){Text(L10n.t("ui.cancel"))}}})
        }
        subscriptionTarget?.let{target->
            val id=target.getString("id");val name=target.getString("name")
            var selected by remember(id){mutableStateOf(Api.strings(target.getJSONArray("types")).toSet())}
            AlertDialog(onDismissRequest={subscriptionTarget=null},title={Text(L10n.t("admin.subscriptions"))},text={Column{Text(name);Text(L10n.t("admin.subscriptions.help"))
                listOf("notification","confirmation","choice","text").forEach{kind->Row{Checkbox(kind in selected,{selected=if(it)selected+kind else selected-kind});Text(L10n.t("event."+kind),Modifier.padding(top=12.dp))}}}},
                confirmButton={TextButton(onClick={subscriptionTarget=null;ask(L10n.t("admin.subscriptions.confirm","name" to name),"device_subscriptions",JSONObject().put("device_id",id).put("types",JSONArray(selected.toList())))}){Text(L10n.t("ui.save"))}},
                dismissButton={TextButton(onClick={subscriptionTarget=null}){Text(L10n.t("ui.cancel"))}})
        }
        renameTarget?.let{(id,old)->
            var name by remember(id){mutableStateOf(old)}
            AlertDialog(onDismissRequest={renameTarget=null},title={Text(L10n.t("admin.rename"))},text={OutlinedTextField(name,{name=it.take(100)},label={Text(L10n.t("name"))},singleLine=true)},
                confirmButton={TextButton(enabled=name.isNotBlank(),onClick={renameTarget=null;ask(L10n.t("admin.rename.confirm","name" to old,"new" to name.trim()),"rename",JSONObject().put("device_id",id).put("name",name.trim()))}){Text(L10n.t("ui.save"))}},
                dismissButton={TextButton(onClick={renameTarget=null}){Text(L10n.t("ui.cancel"))}})
        }
        confirm?.let{(message,op,args)->AlertDialog(onDismissRequest={confirm=null},title={Text(L10n.t("ui.confirm.change"))},text={Text(message)},confirmButton={TextButton(onClick={confirm=null;scope.launch{try{api.manage(op,args,true);refresh()}catch(_:Exception){error=L10n.t("ui.operation.denied.or.revision.changed.refresh.and.retry")}}}){Text(L10n.t("ui.confirm"))}},dismissButton={TextButton(onClick={confirm=null}){Text(L10n.t("ui.cancel"))}})}
    }
}
