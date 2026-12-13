package space.mcpnotifier

import java.util.UUID

data class Preset(val id:String,val name:String,val description:String="",val tags:List<String> = emptyList(),
    val sound:String="system",val audioUri:String?=null,val startMs:Int=0,val durationMs:Int=3000,val volume:Int=100,
    val vibration:String="default",val pattern:List<Long> = listOf(0,200,100,200),val importance:Int=3,
    val showBody:Boolean=true) {
    fun valid():Boolean = id.length in 1..128 && name.isNotBlank() && name.length<=100 && description.length<=300 &&
        tags.size<=12 && tags.all{it.length in 1..40} && sound in setOf("off","system","custom") &&
        (sound!="custom"||audioUri?.startsWith("content://")==true) && startMs in 0..600000 && durationMs in 100..30000 &&
        volume in 0..100 && vibration in setOf("off","default","custom") && pattern.size in 1..16 &&
        pattern.all{it in 0..5000} && pattern.sum()<=15000 && importance in 2..4
    fun duplicate()=copy(id=UUID.randomUUID().toString(),name=(name+" copy").take(100))
}
object PresetPolicy {
    val defaults=listOf(
        Preset("success","Success","Task completed successfully",listOf("ok","success")),
        Preset("warning","Warning","Needs attention",listOf("warning"),importance=4),
        Preset("error","Error","Failure or urgent problem",listOf("error"),importance=4),
        Preset("info","Info","General information",listOf("info")))
    fun choose(presets:List<Preset>,fixed:String?,remote:Boolean,requested:String?,status:String?,fallback:String?):Preset {
        val byId=presets.associateBy{it.id}
        return byId[fixed] ?: (if(remote)byId[requested] else null) ?:
            (if(remote)presets.firstOrNull{status!=null&&status in it.tags} else null) ?: byId[fallback] ?:
            presets.firstOrNull() ?: defaults.last()
    }
    fun quiet(hour:Int,start:Int,end:Int):Boolean {
        if(hour !in 0..23||start !in 0..23||end !in 0..23||start==end)return false
        return if(start<end)hour in start until end else hour>=start||hour<end
    }
    fun clip(start:Int,duration:Int,length:Int):Pair<Int,Int>?{
        if(start<0||duration<=0||length<=start)return null
        return start to minOf(duration,length-start)
    }
}
