package space.mcpnotifier
import org.junit.Assert.*
import org.junit.Test
class BackupPolicyTest {
 @Test fun archiveNames(){
  val id="a".repeat(32)
  assertTrue(BackupPolicy.validEntry("manifest.json"))
  assertTrue(BackupPolicy.validEntry("audio/"+id+".bin"))
  listOf("../manifest.json","audio/../x","/manifest.json","audio/"+id+".bin/","audio\\x","audio/not-a-uuid.bin").forEach{assertFalse(BackupPolicy.validEntry(it))}
  assertTrue(BackupPolicy.validAudioSource("private:"+id+".bin"))
  assertFalse(BackupPolicy.validAudioSource("private:../file.bin"))
  assertFalse(BackupPolicy.validAudioSource("https://example.test/a.mp3"))
  assertEquals(id+".bin",BackupPolicy.localFileName("private:"+id+".bin"))
 }
}
