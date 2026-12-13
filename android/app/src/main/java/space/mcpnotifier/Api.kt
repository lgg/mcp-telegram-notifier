package space.mcpnotifier

import org.json.JSONObject
import org.json.JSONArray
import java.net.URL
import javax.net.ssl.HttpsURLConnection
import java.io.InputStreamReader
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.isActive

data class Snapshot(val events:List<Event>,val types:Set<String>,val pause:Long,val admin:Boolean=false,val localTypes:Set<String>?=null,val receptionEnabled:Boolean=true)
class HttpFailure(val status:Int):Exception("HTTP "+status)
class Api(private val origin:String,private val token:String?=null){
    @Volatile private var activeStream:HttpsURLConnection?=null
    fun disconnectStream(){activeStream?.disconnect()}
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
            if(c.responseCode !in 200..299)throw HttpFailure(c.responseCode)
            JSONObject(InputStreamReader(c.inputStream,Charsets.UTF_8).use{BoundedReader(it,8*1024*1024).all()})
        }finally{c.disconnect()}
    }
    suspend fun stream(onSnapshot:suspend(Snapshot)->Unit,onConnected:()->Unit)=withContext(Dispatchers.IO){
        val c=connection("events","GET");activeStream=c
        try{
            if(c.responseCode!=200)throw HttpFailure(c.responseCode);onConnected()
            InputStreamReader(c.inputStream,Charsets.UTF_8).use{input->
                val r=BoundedReader(input,8*1024*1024)
                while(kotlinx.coroutines.currentCoroutineContext().isActive){
                    val line=r.line()?:break
                    if(line.startsWith("data: ")){
                        val json=JSONObject(line.substring(6));if(json.optInt("protocol_version")!=1)continue
                        val d=json.getJSONObject("device");val events=json.getJSONArray("events")
                        onSnapshot(Snapshot((0 until events.length()).map{event(events.getJSONObject(it))},strings(d.optJSONArray("effective_types")?:d.getJSONArray("types")).toSet(),d.getLong("paused_until"),d.optBoolean("admin"),d.optJSONArray("local_types")?.let{strings(it).toSet()},d.optBoolean("reception_enabled",true)))
                    }
                }
            }
        }finally{activeStream=null;c.disconnect()}
    }
    suspend fun manage(operation:String,args:JSONObject=JSONObject(),confirmed:Boolean=false)=post("manage",JSONObject().put("operation",operation).put("arguments",args).put("confirmed",confirmed))
    companion object{
        fun strings(a:JSONArray)=(0 until a.length()).map{a.getString(it)}
        fun subscriptions(interactive:Boolean)=JSONArray(if(interactive)listOf("notification","confirmation","choice","text")else listOf("notification"))
        fun encodeHistoryEvent(e:Event)=encodeEvent(e).put("local_observed_at",e.observedAt).put("local_applied_preset",e.appliedPresetName)
        fun historyEvent(j:JSONObject)=event(j).copy(observedAt=if(j.has("local_observed_at")&&!j.isNull("local_observed_at"))j.getLong("local_observed_at") else null,appliedPresetName=if(j.has("local_applied_preset")&&!j.isNull("local_applied_preset"))j.getString("local_applied_preset") else null)
        fun encodeEvent(e:Event)=JSONObject().put("id",e.id).put("type",e.type).put("title",e.title).put("body",e.body).put("revision",e.revision)
            .put("created_at",e.createdAt).put("expires_at",e.expiresAt).put("state",e.state).put("receipt",JSONObject().put("state",e.receipt))
            .put("project",e.project).put("source",e.source).put("context",e.context).put("action",e.action).put("risk",e.risk)
            .put("resource_url",e.resourceUrl).put("chat_url",e.chatUrl).put("progress",e.progress).put("status",e.status).put("preset_id",e.presetId).put("task",e.task)
            .put("choices",JSONArray(e.choices.map{JSONObject().put("id",it.first).put("label",it.second)})).put("reminder_at",e.reminderAt)
        fun event(j:JSONObject):Event {
            fun optional(k:String)=if(j.has(k)&&!j.isNull(k))j.getString(k) else null
            val choices=j.optJSONArray("choices")
            return Event(j.getString("id"),j.getString("type"),j.getString("title"),j.getString("body"),j.getInt("revision"),j.getLong("created_at"),j.getLong("expires_at"),j.getString("state"),j.getJSONObject("receipt").getString("state"),optional("project"),optional("source"),optional("context"),optional("action"),optional("risk"),optional("resource_url"),optional("chat_url"),if(j.has("progress"))j.getInt("progress")else null,
                if(choices==null)emptyList()else(0 until choices.length()).map{choices.getJSONObject(it).let{c->c.getString("id") to c.getString("label")}},optional("status"),optional("preset_id"),optional("task"),if(j.has("reminder_at")&&!j.isNull("reminder_at"))j.getLong("reminder_at")else null)
        }
    }
}
