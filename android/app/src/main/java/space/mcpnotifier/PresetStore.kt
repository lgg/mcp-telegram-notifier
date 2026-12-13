package space.mcpnotifier

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

class PresetStore(context:Context){
    private val prefs=context.getSharedPreferences("notifier",Context.MODE_PRIVATE)
    fun list():List<Preset> { return try{
        val raw=prefs.getString("presets",null) ?: return PresetPolicy.defaults
        val arr=JSONArray(raw)
        (0 until arr.length()).map{decode(arr.getJSONObject(it))}.filter{it.valid()}.take(128)
    }catch(_:Exception){PresetPolicy.defaults} }
    fun save(items:List<Preset>){
        require(items.size<=128&&items.all{it.valid()}&&items.map{it.id}.distinct().size==items.size)
        check(prefs.edit().putString("presets",JSONArray(items.map(::encode)).toString()).commit())
    }
    fun catalog(items:List<Preset> = list())=JSONArray(items.map{JSONObject().put("id",it.id).put("name",it.name).put("description",it.description).put("tags",JSONArray(it.tags))})
    fun encode(p:Preset)=JSONObject().put("id",p.id).put("name",p.name).put("description",p.description).put("tags",JSONArray(p.tags))
        .put("sound",p.sound).put("audioUri",p.audioUri?:JSONObject.NULL).put("startMs",p.startMs).put("durationMs",p.durationMs).put("volume",p.volume)
        .put("vibration",p.vibration).put("pattern",JSONArray(p.pattern)).put("importance",p.importance).put("showBody",p.showBody).put("ttlMode",p.ttlMode).put("ttlSeconds",p.ttlSeconds).put("repeatCount",p.repeatCount).put("repeatPauseMs",p.repeatPauseMs).put("repeatMode",p.repeatMode).put("maxPlaybackSeconds",p.maxPlaybackSeconds).put("titleOverride",p.titleOverride).put("icon",p.icon).put("accent",p.accent).put("quietSoundException",p.quietSoundException).put("quietVibrationException",p.quietVibrationException)
    fun decode(j:JSONObject):Preset{
        val tags=j.getJSONArray("tags");val pattern=j.getJSONArray("pattern")
        return Preset(j.getString("id"),j.getString("name"),j.getString("description"),(0 until tags.length()).map{tags.getString(it)},
            j.getString("sound"),if(j.isNull("audioUri"))null else j.getString("audioUri"),j.getInt("startMs"),j.getInt("durationMs"),j.getInt("volume"),
            j.getString("vibration"),(0 until pattern.length()).map{pattern.getLong(it)},j.getInt("importance"),j.getBoolean("showBody"),j.optString("ttlMode","inherit"),j.optInt("ttlSeconds",300),j.optInt("repeatCount",1),j.optInt("repeatPauseMs",1000),j.optString("repeatMode","count"),j.optInt("maxPlaybackSeconds",30),j.optString("titleOverride",""),j.optString("icon","info"),j.optString("accent","#8A8A8A"),j.optBoolean("quietSoundException",false),j.optBoolean("quietVibrationException",false))
    }
}
