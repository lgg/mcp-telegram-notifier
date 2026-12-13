package space.mcpnotifier

import org.json.JSONObject
import org.json.JSONArray
import java.net.URL
import javax.net.ssl.HttpsURLConnection
import java.io.BufferedReader
import java.io.InputStreamReader
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.isActive

data class Snapshot(val events:List<Event>,val types:Set<String>,val pause:Long)
class Api(private val origin:String,private val token:String?=null){
    private fun connection(route:String,method:String):HttpsURLConnection =
        (URL(Policy.origin(origin)+"/companion/v1/"+route).openConnection() as HttpsURLConnection).apply {
            requestMethod=method;instanceFollowRedirects=false;connectTimeout=10000;readTimeout=15000
            token?.let{setRequestProperty("Authorization","Bearer "+it)}
        }
    suspend fun post(route:String,body:JSONObject):JSONObject=withContext(Dispatchers.IO){
        val c=connection(route,"POST")
        try{
            c.doOutput=true;c.setRequestProperty("Content-Type","application/json")
            c.outputStream.use{it.write(body.toString().toByteArray(Charsets.UTF_8))}
            check(c.responseCode in 200..299){"HTTP "+c.responseCode}
            JSONObject(c.inputStream.bufferedReader().use{it.readText()})
        }finally{c.disconnect()}
    }
    suspend fun stream(onSnapshot:suspend(Snapshot)->Unit,onConnected:()->Unit)=withContext(Dispatchers.IO){
        val c=connection("events","GET")
        try{
            check(c.responseCode==200){"HTTP "+c.responseCode};onConnected()
            BufferedReader(InputStreamReader(c.inputStream,Charsets.UTF_8)).use{r->
                while(kotlinx.coroutines.currentCoroutineContext().isActive){
                    val line=r.readLine()?:break
                    if(line.startsWith("data: ")){
                        check(line.length<=8*1024*1024)
                        val json=JSONObject(line.substring(6));if(json.optInt("protocol_version")!=1)continue
                        val d=json.getJSONObject("device");val events=json.getJSONArray("events")
                        onSnapshot(Snapshot((0 until events.length()).map{event(events.getJSONObject(it))},strings(d.getJSONArray("types")).toSet(),d.getLong("paused_until")))
                    }
                }
            }
        }finally{c.disconnect()}
    }
    companion object{
        fun strings(a:JSONArray)=(0 until a.length()).map{a.getString(it)}
        fun subscriptions(interactive:Boolean)=JSONArray(if(interactive)listOf("notification","confirmation","choice","text")else listOf("notification"))
        fun event(j:JSONObject):Event {
            fun optional(k:String)=if(j.has(k)&&!j.isNull(k))j.getString(k) else null
            val choices=j.optJSONArray("choices")
            return Event(j.getString("id"),j.getString("type"),j.getString("title"),j.getString("body"),j.getInt("revision"),j.getLong("created_at"),j.getLong("expires_at"),j.getString("state"),j.getJSONObject("receipt").getString("state"),optional("project"),optional("source"),optional("context"),optional("action"),optional("risk"),optional("resource_url"),optional("chat_url"),if(j.has("progress"))j.getInt("progress")else null,
                if(choices==null)emptyList()else(0 until choices.length()).map{choices.getJSONObject(it).let{c->c.getString("id") to c.getString("label")}},optional("status"),optional("preset_id"),optional("task"))
        }
    }
}
