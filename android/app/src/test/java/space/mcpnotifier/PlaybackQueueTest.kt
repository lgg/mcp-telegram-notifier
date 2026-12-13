package space.mcpnotifier
import org.junit.Assert.*
import org.junit.Test
class PlaybackQueueTest {
 @Test fun orderAndBounds(){
  val q=PlaybackQueue(3);fun job(id:String,priority:Int,deadline:Long=100)=AudioJob(id,Preset("id","Preset",importance=priority),deadline)
  assertTrue(q.offer(job("a",2),0));assertTrue(q.offer(job("b",4),0));assertTrue(q.offer(job("c",4),0))
  assertFalse(q.offer(job("d",3),0));assertFalse(q.offer(job("a",4),0))
  assertEquals("b",q.take(0)?.id);assertEquals("c",q.take(0)?.id);assertEquals("a",q.take(0)?.id)
  assertNull(q.take(0));assertFalse(q.offer(job("expired",4,10),10))
  assertTrue(q.offer(job("cancel",4),0));q.retain(emptySet());assertNull(q.take(0))
 }
}
