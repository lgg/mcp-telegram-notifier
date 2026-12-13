package space.mcpnotifier
import org.junit.Assert.*
import org.junit.Test
class LocalActionPolicyTest {
 @Test fun localDeadlineAndSnooze(){
   val e=Event("id","notification","t","b",1,1000,100000,"pending","queued")
   val p=Preset("id","name",ttlMode="fixed",ttlSeconds=15)
   assertEquals(16000L,PresetPolicy.deadline(e,p))
   assertEquals(100000L,PresetPolicy.deadline(e.copy(type="confirmation"),p))
   assertEquals(16000L,PresetPolicy.snooze(1000,17000,15))
   assertNull(PresetPolicy.snooze(1000,16000,15))
   assertNull(PresetPolicy.repeatDelay(1000,2000,1000))
   assertFalse(p.copy(repeatCount=6).valid())
 }
}
