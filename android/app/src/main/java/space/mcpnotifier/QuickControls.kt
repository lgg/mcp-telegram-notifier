package space.mcpnotifier

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService
import android.widget.RemoteViews

object QuickControls {
    fun state(context:Context):Pair<Boolean,String>{
        val vault=Vault(context)
        val enabled=vault.prefs.getBoolean("directEnabled",false)&&vault.token()!=null
        return enabled to if(enabled)RuntimeState.status.value else if(vault.prefs.getBoolean("disablePending",false))L10n.t("reception.pending.disabled") else L10n.t("reception.disabled")
    }
    fun disable(context:Context){
        val vault=Vault(context);vault.prefs.edit().putBoolean("directEnabled",false).putBoolean("disablePending",vault.token()!=null).commit()
        if(vault.token()!=null)runCatching{context.startForegroundService(Intent(context,DirectService::class.java).setAction("disable"))}.onFailure{context.stopService(Intent(context,DirectService::class.java))}
        else context.stopService(Intent(context,DirectService::class.java))
        refresh(context)
    }
    fun toggle(context:Context){
        val vault=Vault(context)
        if(vault.token()==null)return
        val intent=Intent(context,DirectService::class.java)
        if(vault.prefs.getBoolean("directEnabled",false)){
            disable(context)
        }else{
            // A widget or quick settings interaction is an explicit user action;
            // the OS may still refuse a foreground service start.
            runCatching{context.startForegroundService(intent.setAction("start"))}
                .onFailure{vault.prefs.edit().putBoolean("directEnabled",false).apply()}
        }
        refresh(context)
    }
    fun refresh(context:Context){
        val manager=AppWidgetManager.getInstance(context)
        val ids=manager.getAppWidgetIds(ComponentName(context,NotifierWidget::class.java))
        ids.forEach{NotifierWidget.render(context,manager,it)}
        runCatching{TileService.requestListeningState(context,ComponentName(context,NotifierTile::class.java))}
    }
}
class NotifierWidget:AppWidgetProvider(){
    override fun onUpdate(context:Context,manager:AppWidgetManager,ids:IntArray){ids.forEach{render(context,manager,it)}}
    override fun onReceive(context:Context,intent:Intent){
        super.onReceive(context,intent)
        if(intent.action=="space.mcpnotifier.TOGGLE_DIRECT")QuickControls.toggle(context)
    }
    companion object{
        fun render(context:Context,manager:AppWidgetManager,id:Int){
            val (enabled,status)=QuickControls.state(context)
            val views=RemoteViews(context.packageName,R.layout.notifier_widget)
            views.setTextViewText(R.id.widget_status,status)
            views.setTextViewText(R.id.widget_toggle,if(enabled)"On" else "Off")
            val toggle=PendingIntent.getBroadcast(context,id,Intent(context,NotifierWidget::class.java).setAction("space.mcpnotifier.TOGGLE_DIRECT"),PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
            views.setOnClickPendingIntent(R.id.widget_toggle,toggle)
            val open=PendingIntent.getActivity(context,id,Intent(context,MainActivity::class.java),PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
            views.setOnClickPendingIntent(R.id.widget_status,open)
            manager.updateAppWidget(id,views)
        }
    }
}
class NotifierTile:TileService(){
    override fun onStartListening(){super.onStartListening();update()}
    override fun onClick(){super.onClick();QuickControls.toggle(this);update()}
    private fun update(){
        val (enabled,status)=QuickControls.state(this)
        qsTile?.apply{state=if(enabled)Tile.STATE_ACTIVE else Tile.STATE_INACTIVE;label="MCP Notifier";if(android.os.Build.VERSION.SDK_INT>=29)subtitle=status;updateTile()}
    }
}
class BootReceiver:BroadcastReceiver(){
    override fun onReceive(context:Context,intent:Intent){
        if(intent.action!=Intent.ACTION_BOOT_COMPLETED)return
        val vault=Vault(context)
        if(vault.prefs.getBoolean("startAfterBoot",false)&&vault.prefs.getBoolean("directEnabled",false)&&vault.token()!=null){
            runCatching{context.startForegroundService(Intent(context,DirectService::class.java))}
                .onFailure{RuntimeState.status.value="Open app to reconnect"}
        }
        QuickControls.refresh(context)
    }
}
