package space.mcpnotifier

import android.content.Context
import android.util.AtomicFile
import java.io.File
import org.json.JSONArray
import org.json.JSONObject

class HistoryStore(context:Context){
    private val vault=Vault(context)
    private val file=AtomicFile(File(context.filesDir,"history-v1.bin"))
    private fun read():HistoryData=try{
        require(file.baseFile.length()<=8*1024*1024)
        val j=JSONObject(vault.openHistory(file.readFully()).toString(Charsets.UTF_8));val a=j.getJSONArray("events")
        val deleted=j.optJSONObject("deleted")?:JSONObject()
        HistoryData(j.getLong("clearedAt"),(0 until a.length()).map{Api.historyEvent(a.getJSONObject(it))},deleted.keys().asSequence().take(512).associateWith{deleted.getLong(it)})
    }catch(_:Exception){HistoryData()}
    private fun write(data:HistoryData){
        val a=JSONArray(data.events.map(Api::encodeHistoryEvent))
        val bytes=vault.sealHistory(JSONObject().put("clearedAt",data.clearedAt).put("events",a).put("deleted",JSONObject(data.deleted)).toString().toByteArray(Charsets.UTF_8))
        require(bytes.size<=8*1024*1024)
        val out=file.startWrite()
        try{out.write(bytes);file.finishWrite(out)}catch(e:Exception){file.failWrite(out);throw e}
    }
    fun list():List<Event> = synchronized(lock){read().events}
    fun merge(events:List<Event>,days:Int,now:Long=System.currentTimeMillis()):List<Event> = synchronized(lock){
        val prior=read();val result=HistoryPolicy.merge(prior,events,days,now)
        if(result!=prior)write(result);result.events
    }
    fun markPresented(id:String,preset:String):List<Event> = synchronized(lock){val prior=read();val next=HistoryPolicy.markPresented(prior,id,preset);if(next!=prior)write(next);next.events}
    fun delete(id:String,now:Long=System.currentTimeMillis()):List<Event> = synchronized(lock){val prior=read();val next=HistoryPolicy.delete(prior,id,now);if(next!=prior)write(next);next.events}
    fun clear(now:Long=System.currentTimeMillis())=synchronized(lock){write(HistoryData(now))}
    fun reset()=synchronized(lock){file.delete()}
    companion object{private val lock=Any()}
}
