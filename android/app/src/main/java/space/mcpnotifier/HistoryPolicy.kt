package space.mcpnotifier

data class HistoryData(val clearedAt:Long=0,val events:List<Event> = emptyList(),val deleted:Map<String,Long> = emptyMap())
object HistoryPolicy {
    private const val DAY=86400000L
    fun merge(prior:HistoryData,incoming:List<Event>,days:Int,now:Long):HistoryData{
        val deleted=prior.deleted.filterValues{it>now}
        val byId=prior.events.associateBy{it.id}.toMutableMap()
        for(e in incoming){
            if(e.createdAt<=prior.clearedAt||e.id in deleted)continue
            val old=byId[e.id]
            if(old==null||old.revision<=e.revision)byId[e.id]=e.copy(observedAt=old?.observedAt?:now,appliedPresetName=old?.appliedPresetName)
        }
        val cutoff=now-days.coerceIn(0,30)*DAY
        val next=if(days<=0)emptyList()else byId.values.filter{(it.observedAt?:it.createdAt)>=cutoff&&it.createdAt>prior.clearedAt&&it.id !in deleted}.sortedByDescending{it.observedAt?:it.createdAt}.take(512)
        return HistoryData(prior.clearedAt,next,deleted)
    }
    fun markPresented(prior:HistoryData,id:String,preset:String):HistoryData =
        prior.copy(events=prior.events.map{if(it.id==id&&it.appliedPresetName==null)it.copy(appliedPresetName=preset.take(100))else it})
    fun delete(prior:HistoryData,id:String,now:Long):HistoryData{
        val e=prior.events.firstOrNull{it.id==id}?:return prior
        val deleted=prior.deleted.filterValues{it>now}.toMutableMap()
        require(deleted.size<512||id in deleted){"Deletion limit reached; clear history instead."}
        deleted[id]=maxOf(now,e.expiresAt+2*DAY)
        return prior.copy(events=prior.events.filterNot{it.id==id},deleted=deleted)
    }
    fun matches(e:Event,query:String)=query.isBlank()||listOf(e.title,e.body,e.source,e.project,e.task,e.appliedPresetName).any{it?.contains(query.trim(),true)==true}
    fun group(e:Event,mode:String):String?=when(mode){"project"->e.project;"task"->e.task;"source"->e.source;else->null}?.takeIf{it.isNotBlank()}
}
