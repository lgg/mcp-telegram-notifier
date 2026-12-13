package space.mcpnotifier

import android.app.NotificationManager
import android.content.Context
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.MediaPlayer
import android.net.Uri
import android.os.Handler
import android.os.Looper

// Custom local clips deliberately respect the current OS interruption/ringer policy.
object AlertPlayer {
    private val main=Handler(Looper.getMainLooper())
    private var player:MediaPlayer?=null
    private var stopAction:Runnable?=null
    private var completion:((Boolean)->Unit)?=null
    fun stop(){main.post{finish(false)}}
    private fun finish(ok:Boolean){
        stopAction?.let(main::removeCallbacks);stopAction=null
        val p=player;player=null;runCatching{p?.release()}
        val cb=completion;completion=null;cb?.invoke(ok)
    }
    fun play(context:Context,preset:Preset,done:(Boolean)->Unit={}){
        main.post{
            finish(false)
            val manager=context.getSystemService(NotificationManager::class.java)
            val audio=context.getSystemService(AudioManager::class.java)
            if(!manager.areNotificationsEnabled()||manager.currentInterruptionFilter!=NotificationManager.INTERRUPTION_FILTER_ALL||
                audio.ringerMode!=AudioManager.RINGER_MODE_NORMAL||audio.getStreamVolume(AudioManager.STREAM_NOTIFICATION)==0||
                preset.sound!="custom"||preset.audioUri==null){done(false);return@post}
            try{
                val p=MediaPlayer();player=p;completion=done
                p.setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
                p.setDataSource(context,Uri.parse(preset.audioUri))
                p.setOnErrorListener{m,_,_->if(player===m)finish(false);true}
                p.setOnCompletionListener{m->if(player===m)finish(true)}
                stopAction=Runnable{finish(false)}.also{main.postDelayed(it,10000)}
                p.setOnPreparedListener{m->
                    if(player!==m)return@setOnPreparedListener
                    val clip=PresetPolicy.clip(preset.startMs,preset.durationMs,m.duration)
                    if(clip==null){finish(false);return@setOnPreparedListener}
                    stopAction?.let(main::removeCallbacks)
                    val v=preset.volume/100f;m.setVolume(v,v)
                    m.setOnSeekCompleteListener{q->if(player===q){try{stopAction?.let(main::removeCallbacks);q.start();stopAction=Runnable{finish(true)}.also{main.postDelayed(it,clip.second.toLong())}}catch(_:Exception){finish(false)}}}
                    stopAction=Runnable{finish(false)}.also{main.postDelayed(it,5000)}
                    m.seekTo(clip.first.toLong(),MediaPlayer.SEEK_CLOSEST)
                }
                p.prepareAsync()
            }catch(_:Exception){finish(false)}
        }
    }
}
