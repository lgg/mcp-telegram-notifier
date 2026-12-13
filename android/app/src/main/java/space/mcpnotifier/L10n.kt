package space.mcpnotifier

import android.app.Application
import android.content.Context
import org.json.JSONObject
import java.util.Locale

class NotifierApplication:Application(){
    override fun onCreate(){super.onCreate();L10n.initialize(this)}
}
object L10n{
    @Volatile private var english:Map<String,String> = emptyMap()
    @Volatile private var active:Map<String,String> = emptyMap()
    @Volatile private var activeLanguage="en"
    @Synchronized fun initialize(context:Context){
        fun load(language:String):Map<String,String>{
            val json=context.assets.open("locales/"+language+".json").bufferedReader().use{JSONObject(it.readText())}
            return json.keys().asSequence().associateWith{json.getString(it)}
        }
        if(english.isEmpty())english=load("en")
        val preferred=LocalizationPolicy.language(Locale.getDefault().toLanguageTag())
        val translated=if(preferred=="en")english else runCatching{load(preferred)}.getOrDefault(emptyMap())
        activeLanguage=if(translated.isEmpty())"en" else preferred
        active=english+translated.filterKeys{it in english}
    }
    fun t(key:String,vararg values:Pair<String,String>)=LocalizationPolicy.format(active[key]?:english[key]?:key,values.toMap())
    fun plural(key:String,count:Long):String{
        val suffix=android.icu.text.PluralRules.forLocale(Locale.forLanguageTag(activeLanguage)).select(count.toDouble())
        val selected=key+"."+suffix
        return t(if(active.containsKey(selected))selected else key+"."+LocalizationPolicy.englishPlural(count),"count" to count.toString())
    }
    fun connectionStatus(value:String)=when(value){"Connected"->t("online");"Disconnected"->t("offline");"Pairing revoked"->t("connection.revoked");"Not paired"->t("connection.unpaired");"Network unavailable"->t("connection.network");"Disconnected · reconnecting"->t("connection.reconnecting");else->value}
}
