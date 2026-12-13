package space.mcpnotifier

import android.content.Context
import android.util.AtomicFile
import java.io.File
import org.json.JSONArray
import org.json.JSONObject

class HistoryStore(context:Context){
    private val vault=Vault(context)
    private val file=AtomicFile(File(context.filesDir,"history-v1.bin"))
    private data class Data(val clearedAt:Long,val events:List<Event>)
    private fun read():Data=try{
        require(file.baseFile.length()<=8*1024*1024)
        val j=JSONObject(vault.openHistory(file.readFully()).toString(Charsets.UTF_8));val a=j.getJSONArray("events")
        Data(j.getLong("clearedAt"),(0 until a.length()).map{Api.event(a.getJSONObject(it))})
    }catch(_:Exception){Data(0,emptyList())}
    private fun write(data:Data){
        val a=JSONArray(data.events.map(Api::encodeEvent))
        val bytes=vault.sealHistory(JSONObject().put("clearedAt",data.clearedAt).put("events",a).toString().toByteArray(Charsets.UTF_8))
        require(bytes.size<=8*1024*1024)
        val out=file.startWrite()
        try{out.write(bytes);file.finishWrite(out)}catch(e:Exception){file.failWrite(out);throw e}
    }
    fun list():List<Event> = synchronized(lock){read().events}
    fun merge(events:List<Event>,days:Int,now:Long=System.currentTimeMillis()):List<Event> = synchronized(lock){
        val prior=read();val byId=prior.events.associateBy{it.id}.toMutableMap()
        events.forEach{e->if(e.createdAt>prior.clearedAt&&(byId[e.id]?.revision?:-1)<=e.revision)byId[e.id]=e}
        val cutoff=now-days.coerceIn(0,30)*86400000L
        val next=if(days<=0)emptyList()else byId.values.filter{it.createdAt>=cutoff&&it.createdAt>prior.clearedAt}.sortedByDescending{it.createdAt}.take(512)
        val result=Data(prior.clearedAt,next);if(result!=prior)write(result);next
    }
    fun clear(now:Long=System.currentTimeMillis())=synchronized(lock){write(Data(now,emptyList()))}
    fun reset()=synchronized(lock){file.delete()}
    companion object{private val lock=Any()}
}
