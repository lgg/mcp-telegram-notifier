package space.mcpnotifier

import android.app.NotificationManager
import android.content.Context
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.MediaPlayer
import android.net.Uri
import android.os.Handler
import android.os.Looper

object AlertPlayer {
    private val main=Handler(Looper.getMainLooper())
    private var player:MediaPlayer?=null
    private var timer:Runnable?=null
    private var watchdog:Runnable?=null
    private var generation=0L
    private var completion:((Boolean)->Unit)?=null
    fun stop(){if(Looper.myLooper()==Looper.getMainLooper())finish(false)else main.post{finish(false)}}
    private fun release(){
        timer?.let(main::removeCallbacks);timer=null
        watchdog?.let(main::removeCallbacks);watchdog=null
        val p=player;player=null;runCatching{p?.release()}
    }
    private fun finish(ok:Boolean){
        generation++;release();val cb=completion;completion=null;cb?.invoke(ok)
    }
    private fun allowed(context:Context,preset:Preset,respectPreferences:Boolean):Boolean{
        val manager=context.getSystemService(NotificationManager::class.java)
        val audio=context.getSystemService(AudioManager::class.java)
        if(respectPreferences){val prefs=context.getSharedPreferences("notifier",Context.MODE_PRIVATE);if(!prefs.getBoolean("notifications",true))return false
            val quiet=prefs.getBoolean("quiet",false)&&PresetPolicy.quiet(java.util.Calendar.getInstance().get(java.util.Calendar.HOUR_OF_DAY),prefs.getInt("quietStart",22),prefs.getInt("quietEnd",7))
            if(!PresetPolicy.presentation(preset,quiet,prefs.getBoolean("mute",false),false,false).sound)return false}
        return manager.areNotificationsEnabled()&&manager.currentInterruptionFilter==NotificationManager.INTERRUPTION_FILTER_ALL&&
            audio.ringerMode==AudioManager.RINGER_MODE_NORMAL&&audio.getStreamVolume(AudioManager.STREAM_NOTIFICATION)>0
    }
    fun play(context:Context,preset:Preset,deadline:Long=System.currentTimeMillis()+30000,respectPreferences:Boolean=false,done:(Boolean)->Unit={}){
        main.post{
            finish(false)
            if(!allowed(context,preset,respectPreferences)||preset.sound!="custom"||preset.audioUri==null||deadline<=System.currentTimeMillis()){done(false);return@post}
            completion=done;val token=generation
            val end=minOf(deadline,System.currentTimeMillis()+preset.maxPlaybackSeconds*1000L)
            fun schedule(delay:Long,action:()->Unit){timer?.let(main::removeCallbacks);timer=Runnable{if(token==generation)action()}.also{main.postDelayed(it,delay.coerceAtLeast(1))}}
            fun clip(number:Int){
                if(token!=generation)return
                if(!allowed(context,preset,respectPreferences)||end<=System.currentTimeMillis()){finish(false);return}
                release()
                try{
                    val media=MediaPlayer();player=media
                    fun completed(){
                        if(player!==media||token!=generation)return
                        release()
                        val delay=PresetPolicy.repeatDelay(System.currentTimeMillis(),end,preset.repeatPauseMs)
                        if((preset.repeatMode=="count"&&number>=preset.repeatCount)||delay==null)finish(true)else schedule(delay){clip(number+1)}
                    }
                    media.setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
                    if(BackupPolicy.validPrivateRef(preset.audioUri))media.setDataSource(java.io.File(java.io.File(context.filesDir,"preset-audio"),BackupPolicy.localFileName(preset.audioUri)).absolutePath)
                    else media.setDataSource(context,Uri.parse(preset.audioUri))
                    media.setOnErrorListener{m,_,_->if(player===m)finish(false);true}
                    media.setOnCompletionListener{completed()}
                    schedule(minOf(10000L,end-System.currentTimeMillis())){finish(false)}
                    media.setOnPreparedListener{m->
                        if(player!==m||token!=generation)return@setOnPreparedListener
                        val range=PresetPolicy.clip(preset.startMs,preset.durationMs,m.duration)
                        if(range==null){finish(false);return@setOnPreparedListener}
                        val v=preset.volume/100f;m.setVolume(v,v)
                        fun start(){
                            if(player!==m||token!=generation)return
                            val duration=minOf(range.second.toLong(),end-System.currentTimeMillis())
                            if(duration<=0||!allowed(context,preset,respectPreferences)){finish(false);return}
                            try{m.start();schedule(duration){completed()};watchdog=object:Runnable{override fun run(){if(player!==m||token!=generation)return;if(!allowed(context,preset,respectPreferences)){finish(false);return};main.postDelayed(this,500)}}.also{main.postDelayed(it,500)}}catch(_:Exception){finish(false)}
                        }
                        if(range.first==0)start()
                        else{
                            m.setOnSeekCompleteListener{start()}
                            schedule(minOf(5000L,end-System.currentTimeMillis())){finish(false)}
                            m.seekTo(range.first.toLong(),MediaPlayer.SEEK_CLOSEST)
                        }
                    }
                    media.prepareAsync()
                }catch(_:Exception){finish(false)}
            }
            clip(1)
        }
    }
}
