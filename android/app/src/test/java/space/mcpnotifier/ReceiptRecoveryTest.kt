package space.mcpnotifier
import org.junit.Assert.*
import org.junit.Test
class ReceiptRecoveryTest {
 @Test fun missingReceiptsDoNotRequireReplay(){
  assertEquals("received",ReceiptRecovery.next(true,"queued",true,false))
  assertEquals("displayed",ReceiptRecovery.next(true,"queued",true,true))
  assertEquals("displayed",ReceiptRecovery.next(true,"received",true,true))
  assertNull(ReceiptRecovery.next(true,"queued",false,false))
  assertNull(ReceiptRecovery.next(true,"received",true,false))
  for(state in listOf("displayed","acknowledged","suppressed","playback_completed","playback_failed","expired"))assertNull(ReceiptRecovery.next(true,state,true,true))
  assertNull(ReceiptRecovery.next(false,"queued",true,true))
 }
}
