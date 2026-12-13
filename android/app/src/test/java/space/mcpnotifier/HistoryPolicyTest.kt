package space.mcpnotifier
import org.junit.Assert.*
import org.junit.Test
class HistoryPolicyTest{
 @Test fun localObservationAndPresentationAreNotInvented(){
  val e=Event("id","notification","title","body",1,100,10000,"pending","queued",project="P",task="T",presetId="requested")
  var h=HistoryPolicy.merge(HistoryData(),listOf(e.copy(observedAt=1,appliedPresetName="remote")),2,200)
  assertEquals(200L,h.events.single().observedAt);assertNull(h.events.single().appliedPresetName)
  h=HistoryPolicy.markPresented(h,"id","Actual")
  h=HistoryPolicy.merge(h,listOf(e.copy(revision=2,body="updated",receipt="displayed")),2,300)
  assertEquals("Actual",h.events.single().appliedPresetName);assertEquals(200L,h.events.single().observedAt)
  assertEquals("updated",h.events.single().body);assertTrue(HistoryPolicy.matches(h.events.single(),"actual"))
  assertEquals("T",HistoryPolicy.group(e,"task"));assertNull(HistoryPolicy.group(e,"source"))
  h=HistoryPolicy.delete(h,"id",400);assertTrue(h.events.isEmpty())
  assertTrue(HistoryPolicy.merge(h,listOf(e.copy(revision=3)),2,500).events.isEmpty())
 }
}
