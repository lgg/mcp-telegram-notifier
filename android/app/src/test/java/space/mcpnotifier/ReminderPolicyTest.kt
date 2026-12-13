package space.mcpnotifier
import org.junit.Assert.*
import org.junit.Test
class ReminderPolicyTest {
 @Test fun reminderMustBeActiveAndLocallyAllowed(){
  val e=Event("id","confirmation","t","b",2,1000,100000,"pending","displayed",reminderAt=2000)
  val types=setOf("confirmation")
  assertTrue(Policy.reminder(e,3000,false,types,0,true))
  assertFalse(Policy.reminder(e,3000,true,types,0,true))
  assertFalse(Policy.reminder(e,100000,false,types,0,true))
  assertFalse(Policy.reminder(e,3000,false,types,-1,true))
  assertFalse(Policy.reminder(e,3000,false,types,0,false))
  assertFalse(Policy.reminder(e.copy(receipt="suppressed"),3000,false,types,0,true))
 }
}
