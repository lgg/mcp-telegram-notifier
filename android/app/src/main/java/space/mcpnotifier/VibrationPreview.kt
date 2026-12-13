package space.mcpnotifier
import android.content.Context
import android.app.NotificationManager
import android.media.AudioManager
import android.os.Vibrator
import android.os.VibrationEffect
object VibrationPreview {
    fun play(context:Context,p:Preset):Boolean{
        val prefs=context.getSharedPreferences("notifier",Context.MODE_PRIVATE)
        val manager=context.getSystemService(NotificationManager::class.java)
        val audio=context.getSystemService(AudioManager::class.java)
        if(!prefs.getBoolean("vibrationEnabled",true)||!manager.areNotificationsEnabled()||manager.currentInterruptionFilter!=NotificationManager.INTERRUPTION_FILTER_ALL||audio.ringerMode==AudioManager.RINGER_MODE_SILENT||p.vibration=="off"||!p.valid())return false
        @Suppress("DEPRECATION")
        val vibrator=context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator?:return false
        if(!vibrator.hasVibrator())return false
        return runCatching{vibrator.vibrate(VibrationEffect.createWaveform(if(p.vibration=="custom")p.pattern.toLongArray()else longArrayOf(0,200,100,200),-1));true}.getOrDefault(false)
    }
}
