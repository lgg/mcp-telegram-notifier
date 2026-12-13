package space.mcpnotifier

data class AudioJob(val id:String,val preset:Preset,val deadline:Long){
    val priority:Int get()=preset.importance
}
// Stable FIFO within each priority. A higher-priority job can interrupt a
// playing job; interrupted clips are not resumed, avoiding stale sound replay.
class PlaybackQueue(private val maxWaiting:Int=32){
    private val pending=mutableListOf<AudioJob>()
    init{require(maxWaiting in 1..128)}
    fun offer(job:AudioJob,now:Long):Boolean{
        pending.removeAll{it.deadline<=now}
        if(job.deadline<=now||pending.any{it.id==job.id}||pending.size>=maxWaiting)return false
        pending.add(job);return true
    }
    fun take(now:Long):AudioJob?{
        pending.removeAll{it.deadline<=now}
        val priority=pending.maxOfOrNull{it.priority}?:return null
        return pending.removeAt(pending.indexOfFirst{it.priority==priority})
    }
    fun remove(id:String){pending.removeAll{it.id==id}}
    fun retain(ids:Set<String>){pending.removeAll{it.id !in ids}}
    fun clear(){pending.clear()}
    fun size()=pending.size
}
