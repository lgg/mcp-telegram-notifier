package space.mcpnotifier
object LocalizationPolicy {
    fun language(tag:String):String=tag.substringBefore('-').substringBefore('_').lowercase(java.util.Locale.ROOT).takeIf{Regex("[a-z]{2,3}").matches(it)}?:"en"
    fun format(template:String,values:Map<String,String>):String=Regex("\\{([a-zA-Z0-9_]+)\\}").replace(template){m->values[m.groupValues[1]]?:m.value}
    fun englishPlural(count:Long)=if(count==1L)"one" else "other"
}
