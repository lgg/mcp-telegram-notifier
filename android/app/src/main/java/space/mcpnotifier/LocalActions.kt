package space.mcpnotifier

import android.content.Context
import org.json.JSONObject

// This state is local-only, bounded and never grants a decision.
class LocalActions(context:Context){
    private val prefs=context.getSharedPreferences("notifier",Context.MODE_PRIVATE)
    data class Entry(val until:Long,val expires:Long)
    private fun read():MutableMap<String,Entry>{
        return try{
            val j=JSONObject(prefs.getString("localActions","{}")?:"{}")
            j.keys().asSequence().associateWith{k->val e=j.getJSONObject(k);Entry(e.getLong("until"),e.getLong("expires"))}.toMutableMap()
        }catch(_:Exception){mutableMapOf()}
    }
    private fun save(items:Map<String,Entry>){val j=JSONObject();items.forEach{(id,e)->j.put(id,JSONObject().put("until",e.until).put("expires",e.expires))};check(prefs.edit().putString("localActions",j.toString()).commit()){"Local actions could not be saved."}}
    fun set(id:String,until:Long,expires:Long)=synchronized(lock){
        val items=read();items.entries.removeAll{it.value.expires<=System.currentTimeMillis()};items[id]=Entry(until,expires)
        save(items.entries.sortedByDescending{it.value.expires}.take(512).associate{it.key to it.value})
    }
    fun get(id:String):Entry?=synchronized(lock){read()[id]?.takeIf{it.expires>System.currentTimeMillis()}}
    fun remove(id:String)=synchronized(lock){val items=read();items.remove(id);save(items)}
    fun clear()=synchronized(lock){check(prefs.edit().remove("localActions").commit()){"Local actions could not be cleared."}}
    companion object{private val lock=Any()}
}
