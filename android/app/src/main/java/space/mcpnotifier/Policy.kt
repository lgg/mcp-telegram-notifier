package space.mcpnotifier

import java.net.URI
data class Event(val id:String,val type:String,val title:String,val body:String,val revision:Int,val createdAt:Long,val expiresAt:Long,val state:String,val receipt:String,
    val project:String?=null,val source:String?=null,val context:String?=null,val action:String?=null,val risk:String?=null,val resourceUrl:String?=null,val chatUrl:String?=null,val progress:Int?=null,val choices:List<Pair<String,String>> = emptyList(),val status:String?=null,val presetId:String?=null,val task:String?=null,val reminderAt:Long?=null,val observedAt:Long?=null,val appliedPresetName:String?=null) {
    fun active(now:Long)=state=="pending"&&expiresAt>now
    val interactive get()=type!="notification"
}
object Policy {
    fun origin(s:String):String {
        val u=URI(s.trim())
        require(u.scheme=="https"&&u.host!=null&&u.userInfo==null&&(u.path.isNullOrEmpty()||u.path=="/")&&u.query==null&&u.fragment==null) {"Enter an HTTPS origin without a path."}
        return u.toString().trimEnd('/')
    }
    fun link(s:String?):String?=try{s?.let{val u=URI(it);if(u.scheme in listOf("https","http")&&u.host!=null&&u.userInfo==null)u.toString() else null}}catch(_:Exception){null}
    fun canAnswer(e:Event,now:Long,types:Set<String>,interactive:Boolean)=e.interactive&&e.active(now)&&e.receipt!="suppressed"&&e.type in types&&interactive
    fun canPresent(e:Event,now:Long,types:Set<String>,pause:Long,interactive:Boolean)=e.active(now)&&e.receipt!="suppressed"&&e.receipt!="acknowledged"&&e.type in types&&pause!=-1L&&pause<=now&&(!e.interactive||interactive)
    fun reminder(e:Event,now:Long,seen:Boolean,types:Set<String>,pause:Long,interactive:Boolean)=
        !seen&&e.interactive&&e.reminderAt!=null&&e.reminderAt<=now&&e.active(now)&&e.receipt!="suppressed"&&e.type in types&&pause!=-1L&&pause<=now&&interactive
    fun alert(e:Event,now:Long,seen:Boolean,types:Set<String>,pause:Long,interactive:Boolean)=
        !seen&&e.active(now)&&e.receipt=="queued"&&e.type in types&&pause!=-1L&&pause<=now&&(!e.interactive||interactive)
}
