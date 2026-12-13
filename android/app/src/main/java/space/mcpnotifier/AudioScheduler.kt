package space.mcpnotifier

import android.content.Context
import android.os.Handler
import android.os.Looper

class AudioScheduler(private val context:Context,private val report:(String,String)->Unit){
    private val main=Handler(Looper.getMainLooper())
    private val queue=PlaybackQueue()
    private var active:AudioJob?=null
    private var generation=0L
    private fun onMain(block:()->Unit){if(Looper.myLooper()==Looper.getMainLooper())block()else main.post{block()}}
    private fun next(){
        if(active!=null)return
        val job=queue.take(System.currentTimeMillis())?:return
        active=job;val token=++generation
        AlertPlayer.play(context,job.preset,job.deadline,respectPreferences=true){ok->
            if(token!=generation||active?.id!=job.id)return@play
            active=null;report(job.id,if(ok)"playback_completed" else "playback_failed");next()
        }
    }
    private fun interrupt(){
        val prior=active?:return
        active=null;generation++;AlertPlayer.stop();report(prior.id,"playback_stopped")
    }
    fun submit(job:AudioJob)=onMain{
        if(active?.id==job.id)return@onMain
        if(!queue.offer(job,System.currentTimeMillis()))return@onMain
        val current=active
        if(current!=null&&job.priority>current.priority)interrupt()
        next()
    }
    fun stop(id:String)=onMain{queue.remove(id);if(active?.id==id){interrupt();next()}}
    fun retain(ids:Set<String>)=onMain{queue.retain(ids);if(active?.id?.let{it !in ids}==true){interrupt();next()}}
    fun clear()=onMain{queue.clear();interrupt()}
}
