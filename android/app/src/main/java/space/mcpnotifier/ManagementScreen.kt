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
    var confirm by remember{mutableStateOf<Triple<String,String,JSONObject>?>(null)}
    var backup by remember{mutableStateOf<JSONObject?>(null)}
    var editor by remember{mutableStateOf<Pair<String,JSONObject>?>(null)}
    var exportData by remember{mutableStateOf<JSONObject?>(null)}
    suspend fun refresh(){try{config=api.manage("config");error=""}catch(_:Exception){error=L10n.t("ui.could.not.read.configuration.check.your.admin.grant.and.connection")}}
    val exportPicker=rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/json")){uri->
        if(uri!=null)scope.launch{try{val data=exportData?:return@launch;withContext(Dispatchers.IO){context.contentResolver.openOutputStream(uri)?.use{it.write(data.toString(2).toByteArray())}?:error("No output")};exportData=null}catch(_:Exception){error=L10n.t("ui.backup.export.failed")}}
    }
    val importPicker=rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()){uri->
        if(uri!=null)scope.launch{try{
            val data=withContext(Dispatchers.IO){context.contentResolver.openInputStream(uri)?.use{stream->val out=java.io.ByteArrayOutputStream();val buf=ByteArray(4096);while(true){val n=stream.read(buf);if(n<0)break;require(out.size()+n<=65536);out.write(buf,0,n)};JSONObject(out.toString("UTF-8"))}?:error("No input")}
            val rev=config?.getLong("revision")?:return@launch
            val preview=api.manage("import",JSONObject().put("backup",data).put("mode","merge").put("preview",true).put("revision",rev),true)
            val unresolved=preview.getJSONArray("unresolved")
            confirm=Triple("Merge backup? Unresolved devices: "+(if(unresolved.length()==0)"none" else unresolved.toString()),"import",JSONObject().put("backup",data).put("mode","merge").put("preview",false).put("revision",rev))
        }catch(_:Exception){error=L10n.t("ui.backup.validation.failed")}}
    }
    LaunchedEffect(Unit){refresh()}
    fun ask(label:String,op:String,args:JSONObject){args.put("revision",config?.getLong("revision")?:-1);confirm=Triple(label,op,args)}
    Column(verticalArrangement=Arrangement.spacedBy(12.dp)){
        Text(L10n.t("ui.central.routing"),style=MaterialTheme.typography.headlineSmall)
        Text(L10n.t("ui.only.explicitly.granted.administrators.can.edit.shared.configuration.local.settings.still.take.prece"))
        if(error.isNotBlank())Text(error,color=MaterialTheme.colorScheme.error)
        OutlinedButton(onClick={scope.launch{refresh()}}){Text(L10n.t("ui.refresh"))}
        val current=config
        if(current!=null){
            Text(L10n.t("ui.presence.profiles"),style=MaterialTheme.typography.titleLarge)
            val active=current.getString("active_profile");val profiles=current.getJSONArray("profiles")
            for(i in 0 until profiles.length()){
                val item=profiles.getJSONObject(i);val id=item.getString("id");val name=item.getString("name")
                Card(Modifier.fillMaxWidth()){Column(Modifier.padding(12.dp)){
                    Text(name+if(id==active)" · active" else "")
                    Row{TextButton(enabled=id!=active,onClick={ask("Activate "+name+"?","activate",JSONObject().put("profile_id",id))}){Text(L10n.t("ui.activate"))};TextButton(onClick={editor="profile" to JSONObject(item.toString())}){Text(L10n.t("ui.edit"))};TextButton(enabled=id!=active,onClick={ask("Delete "+name+"?","profile",JSONObject().put("id",id).put("delete",true))}){Text(L10n.t("ui.delete"))}}
                }}
            }
            OutlinedButton(onClick={editor="profile" to JSONObject().put("name","").put("device_ids",JSONArray()).put("group_ids",JSONArray()).put("types",JSONArray(listOf("notification","confirmation","choice","text")))}){Text(L10n.t("ui.new.profile"))}
            Text(L10n.t("ui.groups"),style=MaterialTheme.typography.titleLarge)
            val groups=current.getJSONArray("groups")
            for(i in 0 until groups.length()){
                val g=groups.getJSONObject(i);val id=g.getString("id");val name=g.getString("name")
                Card(Modifier.fillMaxWidth()){Column(Modifier.padding(12.dp)){
                    Text(name)
                    Row{TextButton(onClick={editor="group" to JSONObject(g.toString())}){Text(L10n.t("ui.edit"))};TextButton(onClick={ask("Delete "+name+"?","group",JSONObject().put("id",id).put("delete",true))}){Text(L10n.t("ui.delete"))}}
                    Row{TextButton(onClick={ask("Pause "+name+"?","pause",JSONObject().put("group_id",id).put("seconds",1800))}){Text(L10n.t("ui.pause.30.min"))};TextButton(onClick={ask("Restore "+name+"?","pause",JSONObject().put("group_id",id).put("seconds",0))}){Text(L10n.t("ui.restore"))}}
                }}
            }
            OutlinedButton(onClick={editor="group" to JSONObject().put("name","").put("device_ids",JSONArray())}){Text(L10n.t("ui.new.group"))}
            Text(L10n.t("devices"),style=MaterialTheme.typography.titleLarge)
            val devices=current.getJSONArray("devices")
            for(i in 0 until devices.length()){
                val d=devices.getJSONObject(i);val id=d.getString("id");val name=d.getString("name");val until=d.getLong("paused_until")
                Card(Modifier.fillMaxWidth()){Column(Modifier.padding(12.dp)){
                    Text(name+" · "+d.getString("platform")+if(until==-1L||until>System.currentTimeMillis())" · paused" else "")
                    Row{TextButton(onClick={ask("Pause "+name+"?","pause",JSONObject().put("device_id",id).put("seconds",1800))}){Text(L10n.t("ui.pause.30.min"))};TextButton(onClick={ask("Restore "+name+"?","pause",JSONObject().put("device_id",id).put("seconds",0))}){Text(L10n.t("ui.restore"))}}
                }}
            }
            editor?.let{(op,item)->
                var name by remember(item){mutableStateOf(item.optString("name"))}
                var ids by remember(item){mutableStateOf(Api.strings(item.optJSONArray("device_ids")?:JSONArray()).toSet())}
                var groupIds by remember(item){mutableStateOf(Api.strings(item.optJSONArray("group_ids")?:JSONArray()).toSet())}
                var types by remember(item){mutableStateOf(Api.strings(item.optJSONArray("types")?:JSONArray()).toSet())}
                Text(L10n.t("ui.edit.1")+op,style=MaterialTheme.typography.titleLarge)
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
                    listOf("notification","confirmation","choice","text").forEach{t->Row{Checkbox(t in types,{types=if(it)types+t else types-t});Text(t,Modifier.padding(top=12.dp))}}
                }
                Row{Button(enabled=name.isNotBlank(),onClick={val args=JSONObject().put("name",name).put("device_ids",JSONArray(ids.toList()));if(item.has("id"))args.put("id",item.getString("id"));if(op=="profile")args.put("group_ids",JSONArray(groupIds.toList())).put("types",JSONArray(types.toList()));ask("Save "+op+"? ",op,args);editor=null}){Text(L10n.t("ui.save"))};TextButton(onClick={editor=null}){Text(L10n.t("ui.cancel"))}}
            }
            Text(L10n.t("ui.configuration.backup"),style=MaterialTheme.typography.titleLarge)
            OutlinedButton(onClick={scope.launch{try{exportData=api.manage("export");exportPicker.launch("notifier-config.json")}catch(_:Exception){error=L10n.t("ui.backup.export.failed")}}}){Text(L10n.t("ui.export"))}
            OutlinedButton(onClick={importPicker.launch(arrayOf("application/json","text/plain"))}){Text(L10n.t("ui.preview.and.merge.backup"))}
        }
        confirm?.let{(message,op,args)->AlertDialog(onDismissRequest={confirm=null},title={Text(L10n.t("ui.confirm.change"))},text={Text(message)},confirmButton={TextButton(onClick={confirm=null;scope.launch{try{api.manage(op,args,true);refresh()}catch(_:Exception){error=L10n.t("ui.operation.denied.or.revision.changed.refresh.and.retry")}}}){Text(L10n.t("ui.confirm"))}},dismissButton={TextButton(onClick={confirm=null}){Text(L10n.t("ui.cancel"))}})}
    }
}
