package space.mcpnotifier

object BackupPolicy {
    const val maxAudioBytes=32L*1024*1024
    const val maxTotalBytes=96L*1024*1024
    const val maxManifestBytes=512L*1024
    const val maxEntries=129
    private val audio=Regex("audio/[a-f0-9]{32}\\.bin")
    private val privateRef=Regex("private:[a-f0-9]{32}\\.bin")
    fun validEntry(name:String)=name=="manifest.json"||audio.matches(name)
    fun validPrivateRef(value:String?)=value!=null&&privateRef.matches(value)
    fun localFileName(ref:String):String{require(validPrivateRef(ref));return ref.substringAfter(':')}
    fun validAudioSource(value:String?)=value?.startsWith("content://")==true||validPrivateRef(value)
}
