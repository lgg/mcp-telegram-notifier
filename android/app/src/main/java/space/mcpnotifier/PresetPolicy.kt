package space.mcpnotifier

import java.util.UUID

data class Preset(val id:String,val name:String,val description:String="",val tags:List<String> = emptyList(),
    val sound:String="system",val audioUri:String?=null,val startMs:Int=0,val durationMs:Int=3000,val volume:Int=100,
    val vibration:String="default",val pattern:List<Long> = listOf(0,200,100,200),val importance:Int=3,
    val showBody:Boolean=true,val ttlMode:String="inherit",val ttlSeconds:Int=300,val repeatCount:Int=1,val repeatPauseMs:Int=1000,val repeatMode:String="count",val maxPlaybackSeconds:Int=30,val titleOverride:String="",val icon:String="info",val accent:String="#8A8A8A",val quietSoundException:Boolean=false,val quietVibrationException:Boolean=false) {
    fun valid():Boolean = id.length in 1..128 && name.isNotBlank() && name.length<=100 && description.length<=300 &&
        tags.size<=12 && tags.all{it.length in 1..40} && sound in setOf("off","system","custom") &&
        (sound!="custom"||BackupPolicy.validAudioSource(audioUri)) && startMs in 0..600000 && durationMs in 100..30000 &&
        volume in 0..100 && vibration in setOf("off","default","custom") && pattern.size in 1..16 &&
        pattern.all{it in 0..5000} && pattern.sum()<=15000 && importance in 2..4 && ttlMode in setOf("inherit","fixed","agent") && ttlSeconds in 15..86400 && repeatCount in 1..5 && repeatPauseMs in 250..5000 && repeatMode in setOf("count","until_ack") && maxPlaybackSeconds in 5..120 && titleOverride.length<=100 && icon in setOf("info","success","warning","error") && Regex("#[a-fA-F0-9]{6}").matches(accent)
    fun duplicate()=copy(id=UUID.randomUUID().toString(),name=(name+" copy").take(100))
}
object PresetPolicy {
    val defaults=listOf(
        Preset("success","Success","Task completed successfully",listOf("ok","success")),
        Preset("warning","Warning","Needs attention",listOf("warning"),importance=4),
        Preset("error","Error","Failure or urgent problem",listOf("error"),importance=4),
        Preset("info","Info","General information",listOf("info")))
    val statuses=listOf("ok","warning","error","info")
    fun migrateMode(mode:String?,fixed:String?,remote:Boolean):String =
        mode?.takeIf{it in setOf("fixed","status","agent")} ?: if(!fixed.isNullOrBlank()) "fixed" else if(remote) "agent" else "status"
    fun defaultMapping(status:String):String=if(status=="ok") "success" else status
    fun choose(presets:List<Preset>,mode:String,fixed:String?,requested:String?,status:String?,fallback:String?,mapping:Map<String,String>):Preset {
        val byId=presets.filter{it.valid()}.associateBy{it.id}
        val selected=when(mode){
            "fixed"->fixed
            "status"->status?.let{mapping[it]}
            "agent"->if(!requested.isNullOrBlank())requested else status?.let{mapping[it]}
            else->null
        }
        return byId[selected] ?: byId[fallback] ?: defaults.last()
    }
    data class Presentation(val sound:Boolean,val vibration:Boolean)
    fun presentation(p:Preset,quiet:Boolean,mute:Boolean,vibrationEnabled:Boolean,update:Boolean):Presentation =
        Presentation(!update&&!mute&&p.sound!="off"&&(!quiet||p.quietSoundException),
            !update&&vibrationEnabled&&p.vibration!="off"&&(!quiet||p.quietVibrationException))
    fun deadline(e:Event,p:Preset,defaultTtl:Int=300):Long = if(e.interactive)e.expiresAt else minOf(e.expiresAt,e.createdAt+1000L*when(p.ttlMode){"fixed"->p.ttlSeconds;"agent"->86400;else->defaultTtl.coerceIn(15,86400)})
    fun snooze(now:Long,deadline:Long,seconds:Int):Long? = (now+seconds.coerceIn(15,3600)*1000L).takeIf{it<deadline}
    fun repeatDelay(now:Long,deadline:Long,pause:Int):Long? = pause.toLong().takeIf{now+it<deadline}
    fun quiet(hour:Int,start:Int,end:Int):Boolean {
        if(hour !in 0..23||start !in 0..23||end !in 0..23||start==end)return false
        return if(start<end)hour in start until end else hour>=start||hour<end
    }
    fun clip(start:Int,duration:Int,length:Int):Pair<Int,Int>?{
        if(start<0||duration<=0||length<=start)return null
        return start to minOf(duration,length-start)
    }
}
