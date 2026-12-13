package space.mcpnotifier

import android.content.Context
import android.net.Uri
import java.io.File
import java.io.InputStream
import java.io.OutputStream
import java.util.UUID
import java.util.zip.ZipInputStream
import java.util.zip.ZipOutputStream
import java.util.zip.ZipEntry
import org.json.JSONArray
import org.json.JSONObject

class LocalBackup(private val context:Context){
    private val store=PresetStore(context)
    private val prefs=context.getSharedPreferences("notifier",Context.MODE_PRIVATE)
    private val audioDir=File(context.filesDir,"preset-audio")
    private val stagingRoot=File(context.cacheDir,"preset-import")
    class Preview internal constructor(val presets:List<Preset>,val preferenceValues:JSONObject,internal val stage:File,internal val audio:Map<String,File>){
        fun discard(){stage.deleteRecursively()}
    }
    companion object{
        fun openAudio(context:Context,ref:String):InputStream{
            if(BackupPolicy.validPrivateRef(ref))return File(File(context.filesDir,"preset-audio"),BackupPolicy.localFileName(ref)).inputStream()
            require(ref.startsWith("content://"))
            return context.contentResolver.openInputStream(Uri.parse(ref))?:error("Audio is unavailable.")
        }
        private fun id()=UUID.randomUUID().toString().replace("-","")
        private val boolKeys=listOf("mute","notifications","remotePreset","quiet","dark","vibrationEnabled")
        private val intRanges=mapOf("quietStart" to 0..23,"quietEnd" to 0..23,"historyDays" to 0..30,"snoozeSeconds" to 15..3600)
        private val textKeys=listOf("fixedPreset","fallbackPreset","appearance","presetMode")+PresetPolicy.statuses.map{"statusPreset_"+it}
    }
    private fun copy(input:InputStream,out:OutputStream,limit:Long):Long{
        var total=0L;val buffer=ByteArray(65536)
        while(true){val n=input.read(buffer);if(n<0)break;if(n==0)continue;total+=n;require(total<=limit){"Backup size limit exceeded."};out.write(buffer,0,n)}
        return total
    }
    private fun preferences():JSONObject{
        val j=JSONObject()
        for(k in boolKeys)if(prefs.contains(k))j.put(k,prefs.getBoolean(k,false))
        for((k,_) in intRanges)if(prefs.contains(k))j.put(k,prefs.getInt(k,0))
        for(k in textKeys)if(prefs.contains(k))j.put(k,prefs.getString(k,""))
        return j
    }
    private fun validatePreferences(j:JSONObject):JSONObject{
        val result=JSONObject()
        for(k in boolKeys)if(j.has(k)){require(j.get(k) is Boolean);result.put(k,j.getBoolean(k))}
        for((k,range) in intRanges)if(j.has(k)){val n=j.get(k);require(n is Number&&n.toDouble()==n.toInt().toDouble()&&n.toInt() in range);result.put(k,n.toInt())}
        for(k in textKeys)if(j.has(k)){val s=j.get(k);require(s is String&&s.length<=128&&(k!="appearance"||s in setOf("system","light","dark"))&&(k!="presetMode"||s in setOf("fixed","status","agent")));result.put(k,s)}
        return result
    }
    fun export(uri:Uri){
        val items=store.list();require(items.size<=128&&items.all{it.valid()})
        val refs=items.filter{it.sound=="custom"}.mapNotNull{it.audioUri}.distinct().associateWith{"audio/"+id()+".bin"}
        val manifest=JSONObject().put("schema",1).put("preferences",preferences()).put("presets",JSONArray(items.map{p->
            store.encode(p).apply{remove("audioUri");if(p.sound=="custom")put("audioEntry",refs.getValue(p.audioUri!!))}
        })).toString().toByteArray(Charsets.UTF_8)
        require(manifest.size<=BackupPolicy.maxManifestBytes)
        val out=context.contentResolver.openOutputStream(uri,"wt")?:error("Backup destination unavailable.")
        ZipOutputStream(out).use{zip->
            zip.putNextEntry(ZipEntry("manifest.json"));zip.write(manifest);zip.closeEntry()
            var total=manifest.size.toLong()
            refs.forEach{(source,name)->
                zip.putNextEntry(ZipEntry(name))
                total+=openAudio(context,source).use{copy(it,zip,minOf(BackupPolicy.maxAudioBytes,BackupPolicy.maxTotalBytes-total))}
                zip.closeEntry()
            }
        }
    }
    fun preview(uri:Uri):Preview{
        // Staging is private; never extract to paths from the archive.
        stagingRoot.listFiles()?.filter{it.isDirectory&&it.lastModified()<System.currentTimeMillis()-86400000L}?.forEach{it.deleteRecursively()}
        val stage=File(stagingRoot,id());require(stage.mkdirs())
        try{
            val entries=mutableMapOf<String,File>();var total=0L
            val input=context.contentResolver.openInputStream(uri)?:error("Backup unavailable.")
            ZipInputStream(input).use{zip->
                while(true){
                    val entry=zip.nextEntry?:break
                    val name=entry.name
                    require(!entry.isDirectory&&BackupPolicy.validEntry(name)&&!entries.containsKey(name)&&entries.size<BackupPolicy.maxEntries){"Invalid or duplicate backup entry."}
                    val file=File(stage,id())
                    val cap=if(name=="manifest.json")BackupPolicy.maxManifestBytes else BackupPolicy.maxAudioBytes
                    total+=file.outputStream().use{copy(zip,it,minOf(cap,BackupPolicy.maxTotalBytes-total))}
                    entries[name]=file;zip.closeEntry()
                }
            }
            val manifest=JSONObject(entries.remove("manifest.json")?.readText(Charsets.UTF_8)?:error("Missing manifest."))
            require(manifest.getInt("schema")==1)
            val a=manifest.getJSONArray("presets");require(a.length()<=128)
            val referenced=mutableSetOf<String>()
            val names=entries.keys.associateWith{id()+".bin"}
            val presets=(0 until a.length()).map{i->
                val j=a.getJSONObject(i);val copy=JSONObject(j.toString());copy.remove("audioUri")
                if(j.getString("sound")=="custom"){
                    val name=j.getString("audioEntry");require(entries.containsKey(name));referenced.add(name);copy.put("audioUri","private:"+names.getValue(name))
                }else copy.put("audioUri",JSONObject.NULL)
                store.decode(copy).also{require(it.valid())}
            }
            require(presets.map{it.id}.distinct().size==presets.size&&referenced==entries.keys)
            return Preview(presets,validatePreferences(manifest.getJSONObject("preferences")),stage,entries.mapKeys{names.getValue(it.key)})
        }catch(e:Exception){stage.deleteRecursively();throw e}
    }
    fun apply(plan:Preview,replace:Boolean):List<Preset>{
        val current=if(replace)emptyList()else store.list()
        val byId=current.associateBy{it.id}.toMutableMap()
        // Merge replaces matching stable preset IDs, not pairing credentials.
        plan.presets.forEach{byId[it.id]=it}
        val items=byId.values.toList();require(items.size<=128&&items.all{it.valid()})
        require(audioDir.isDirectory||audioDir.mkdirs())
        val referenced=items.mapNotNull{it.audioUri?.takeIf(BackupPolicy::validPrivateRef)?.let(BackupPolicy::localFileName)}.toSet()
        val projected=referenced.sumOf{name->val size=plan.audio[name]?.length()?:File(audioDir,name).length();require(size in 1..BackupPolicy.maxAudioBytes);size}
        require(projected<=BackupPolicy.maxTotalBytes){"Local audio storage quota exceeded."}
        val written=mutableListOf<File>()
        try{
            for((name,source) in plan.audio){
                require(BackupPolicy.validPrivateRef("private:"+name))
                val target=File(audioDir,name);require(!target.exists())
                written.add(target);source.copyTo(target,overwrite=false)
            }
            val edit=prefs.edit().putString("presets",JSONArray(items.map(store::encode)).toString())
            val j=plan.preferenceValues
            for(k in boolKeys)if(j.has(k))edit.putBoolean(k,j.getBoolean(k))
            for(k in intRanges.keys)if(j.has(k))edit.putInt(k,j.getInt(k))
            for(k in textKeys)if(j.has(k))edit.putString(k,j.getString(k))
            check(edit.commit()){"Backup preferences could not be saved."}
        }catch(e:Exception){written.forEach{it.delete()};throw e}
        finally{plan.discard()}
        // Remove only app-generated, unreferenced private assets after preferences commit.
        audioDir.listFiles()?.filter{BackupPolicy.validPrivateRef("private:"+it.name)&&it.name !in referenced}?.forEach{it.delete()}
        return items
    }
}
