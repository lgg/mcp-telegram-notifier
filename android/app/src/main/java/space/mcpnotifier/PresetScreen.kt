package space.mcpnotifier

import android.content.Intent
import android.content.Context
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import java.util.UUID
import kotlinx.coroutines.launch
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.CancellationException

@OptIn(ExperimentalMaterial3Api::class)
@Composable fun PresetScreen(context:Context,store:PresetStore,onChanged:(List<Preset>)->Unit){
    var items by remember{mutableStateOf(store.list())}
    var edit by remember{mutableStateOf<Preset?>(null)}
    var error by remember{mutableStateOf("")}
    var busy by remember{mutableStateOf(false)}
    var preview by remember{mutableStateOf<LocalBackup.Preview?>(null)}
    val backup=remember{LocalBackup(context)};val scope=rememberCoroutineScope()
    DisposableEffect(Unit){onDispose{preview?.discard()}}
    val exportPicker=rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/zip")){uri->if(uri!=null)scope.launch{busy=true;try{withContext(Dispatchers.IO){backup.export(uri)};error=L10n.t("ui.backup.exported")}catch(_:Exception){error=L10n.t("ui.backup.export.failed.partial.output.may.need.deletion")}finally{busy=false}}}
    val importPicker=rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()){uri->if(uri!=null)scope.launch{busy=true;try{preview?.discard();preview=withContext(Dispatchers.IO){backup.preview(uri)};error=""}catch(e:CancellationException){throw e}catch(_:Exception){error=L10n.t("ui.backup.invalid.or.too.large")}finally{busy=false}}}
    fun applyBackup(replace:Boolean){val plan=preview?:return;preview=null;scope.launch{busy=true;try{items=withContext(Dispatchers.IO){backup.apply(plan,replace)};onChanged(items);error=L10n.t("ui.backup.imported.reopen.settings.to.review.restored.preferences")}catch(_:Exception){error=L10n.t("ui.backup.import.failed")}finally{busy=false}}}
    fun save(next:List<Preset>){try{store.save(next);items=next;onChanged(next);error=""}catch(_:Exception){error=L10n.t("ui.invalid.preset.or.storage.limit")}}
    val picker=rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()){uri->
        if(uri!=null)try{
            context.contentResolver.takePersistableUriPermission(uri,Intent.FLAG_GRANT_READ_URI_PERMISSION)
            edit=edit?.copy(audioUri=uri.toString(),sound="custom")
        }catch(_:Exception){error=L10n.t("ui.could.not.retain.audio.access")}
    }
    Column(verticalArrangement=Arrangement.spacedBy(12.dp)){
        Text(L10n.t("presets"),style=MaterialTheme.typography.headlineSmall)
        Text(L10n.t("ui.local.sound.and.vibration.settings.never.leave.this.device"),style=MaterialTheme.typography.bodySmall)
        if(error.isNotBlank())Text(error,color=MaterialTheme.colorScheme.error)
        Row{OutlinedButton(enabled=!busy,onClick={exportPicker.launch("notifier-presets.zip")}){Text(L10n.t("ui.export.zip"))};OutlinedButton(enabled=!busy,onClick={importPicker.launch(arrayOf("application/zip","application/octet-stream"))}){Text(L10n.t("ui.import.zip"))}}
        preview?.let{plan->AlertDialog(onDismissRequest={plan.discard();preview=null},title={Text(L10n.t("ui.import.preview"))},text={Text(L10n.t("ui.presets")+plan.presets.size+". Local audio and portable settings only. Pairing, credentials and history are excluded. Merge replaces matching preset IDs.")},confirmButton={TextButton(onClick={applyBackup(false)}){Text(L10n.t("ui.merge"))}},dismissButton={Row{TextButton(onClick={applyBackup(true)}){Text(L10n.t("ui.replace"))};TextButton(onClick={plan.discard();preview=null}){Text(L10n.t("ui.cancel"))}}})}
        Button(enabled=items.size<128&&!busy,onClick={edit=Preset(UUID.randomUUID().toString(),"New preset")}){Text(L10n.t("ui.new.preset"))}
        items.forEachIndexed{index,preset->
            Card(Modifier.fillMaxWidth()){Column(Modifier.padding(12.dp)){
                Text(preset.name,style=MaterialTheme.typography.titleMedium)
                if(preset.description.isNotBlank())Text(preset.description)
                Row{TextButton(onClick={edit=preset}){Text(L10n.t("ui.edit"))};TextButton(enabled=items.size<128,onClick={save(items+preset.duplicate())}){Text(L10n.t("ui.duplicate"))};TextButton(onClick={save(items.filter{it.id!=preset.id})}){Text(L10n.t("ui.delete"))}}
                Row{TextButton(enabled=index>0,onClick={save(items.toMutableList().apply{add(index-1,removeAt(index))})}){Text(L10n.t("ui.up"))};TextButton(enabled=index<items.lastIndex,onClick={save(items.toMutableList().apply{add(index+1,removeAt(index))})}){Text(L10n.t("ui.down"))}}
            }}
        }
        edit?.let{p->
            HorizontalDivider()
            Text(L10n.t("ui.edit.preset"),style=MaterialTheme.typography.titleLarge)
            OutlinedTextField(p.name,{edit=p.copy(name=it.take(100))},label={Text(L10n.t("ui.name"))})
            OutlinedTextField(p.description,{edit=p.copy(description=it.take(300))},label={Text(L10n.t("ui.ai.description"))})
            OutlinedTextField(p.tags.joinToString(","),{edit=p.copy(tags=it.split(",").map(String::trim).filter(String::isNotEmpty).take(12).map{t->t.take(40)})},label={Text(L10n.t("ui.semantic.tags"))})
            Text(L10n.t("ui.sound"))
            Row{listOf("off","system","custom").forEach{mode->FilterChip(selected=p.sound==mode,onClick={edit=p.copy(sound=mode)},label={Text(mode)})}}
            if(p.sound=="custom"){
                OutlinedButton(onClick={picker.launch(arrayOf("audio/*"))}){Text(if(p.audioUri==null)"Choose local audio" else "Change local audio")}
                Text(L10n.t("ui.clip.start")+p.startMs/1000f+" s")
                Slider(p.startMs.toFloat(),{edit=p.copy(startMs=it.toInt())},valueRange=0f..60000f)
                Text(L10n.t("ui.duration")+p.durationMs/1000f+" s")
                Slider(p.durationMs.toFloat(),{edit=p.copy(durationMs=it.toInt())},valueRange=100f..30000f)
                Text(L10n.t("ui.volume.limit")+p.volume+"%")
                Slider(p.volume.toFloat(),{edit=p.copy(volume=it.toInt())},valueRange=0f..100f)
                Row{OutlinedButton(enabled=p.valid(),onClick={RuntimeState.stopPlayback?.invoke();AlertPlayer.play(context,p)}){Text(L10n.t("ui.preview"))};TextButton(onClick={AlertPlayer.stop()}){Text(L10n.t("ui.stop"))}}
            }
            Text(L10n.t("ui.vibration"))
            Row{listOf("off","default","custom").forEach{mode->FilterChip(selected=p.vibration==mode,onClick={edit=p.copy(vibration=mode)},label={Text(mode)})}}
            if(p.vibration=="custom")OutlinedTextField(p.pattern.joinToString(","),{v->val parsed=v.split(",").mapNotNull{it.trim().toLongOrNull()};edit=p.copy(pattern=parsed)},label={Text(L10n.t("ui.pattern.in.milliseconds"))})
            Row{Text(L10n.t("preset.quiet.sound.exception"),Modifier.weight(1f));Switch(p.quietSoundException,{edit=p.copy(quietSoundException=it)})}
            Row{Text(L10n.t("preset.quiet.vibration.exception"),Modifier.weight(1f));Switch(p.quietVibrationException,{edit=p.copy(quietVibrationException=it)})}
            Text(L10n.t("ui.notification.lifetime"))
            Row{listOf("inherit","fixed","agent").forEach{mode->FilterChip(selected=p.ttlMode==mode,onClick={edit=p.copy(ttlMode=mode)},label={Text(mode)})}}
            if(p.ttlMode=="fixed"){Text(L10n.t("ui.fixed.lifetime")+p.ttlSeconds+" seconds");Slider(p.ttlSeconds.toFloat(),{edit=p.copy(ttlSeconds=it.toInt())},valueRange=15f..3600f)}
            if(p.sound=="custom"){
                Row{listOf("count","until_ack").forEach{mode->FilterChip(selected=p.repeatMode==mode,onClick={edit=p.copy(repeatMode=mode)},label={Text(if(mode=="count")"Count" else "Until acknowledged")})}}
                Text(L10n.t("ui.maximum.playback")+p.maxPlaybackSeconds+" s");Slider(p.maxPlaybackSeconds.toFloat(),{edit=p.copy(maxPlaybackSeconds=it.toInt())},valueRange=5f..120f)
                Text(L10n.t("ui.clip.repetitions")+p.repeatCount)
                Slider(p.repeatCount.toFloat(),{edit=p.copy(repeatCount=it.toInt())},valueRange=1f..5f,steps=3)
                Text(L10n.t("ui.pause")+p.repeatPauseMs+" ms")
                Slider(p.repeatPauseMs.toFloat(),{edit=p.copy(repeatPauseMs=it.toInt())},valueRange=250f..5000f)
            }
            OutlinedTextField(p.titleOverride,{edit=p.copy(titleOverride=it.take(100))},label={Text(L10n.t("ui.informational.title.override.optional"))})
            OutlinedTextField(p.accent,{edit=p.copy(accent=it.take(7))},label={Text(L10n.t("ui.accent.rrggbb"))})
            Row{listOf("info","success","warning","error").forEach{kind->FilterChip(selected=p.icon==kind,onClick={edit=p.copy(icon=kind)},label={Text(kind)})}}
            OutlinedButton(enabled=p.valid()&&p.vibration!="off",onClick={if(!VibrationPreview.play(context,p))error=L10n.t("ui.vibration.unavailable.under.current.settings")}){Text(L10n.t("ui.preview.vibration"))}
            Text(L10n.t("ui.notification.importance"))
            Row{listOf(2,3,4).forEach{n->FilterChip(selected=p.importance==n,onClick={edit=p.copy(importance=n)},label={Text(listOf("Low","Normal","High")[n-2])})}}
            Row{Text(L10n.t("ui.show.body"),Modifier.weight(1f));Switch(p.showBody,{edit=p.copy(showBody=it)})}
            Row{Button(enabled=p.valid(),onClick={val next=if(items.any{it.id==p.id})items.map{if(it.id==p.id)p else it}else items+p;save(next);edit=null}){Text(L10n.t("ui.save"))};TextButton(onClick={edit=null;AlertPlayer.stop()}){Text(L10n.t("ui.cancel"))}}
        }
    }
}
