package space.mcpnotifier
import org.junit.Assert.*
import org.junit.Test
class PolicyTest {
    @Test fun originAndLinks(){
        assertEquals("https://example.test",Policy.origin("https://example.test/"))
        assertNull(Policy.link("javascript:alert(1)"))
        assertThrows(IllegalArgumentException::class.java){Policy.origin("http://example.test")}
    }
    @Test fun suppressedEventsCannotReappearOrBeAnswered(){
        val e=Event("id","confirmation","title","body",1,100,200,"pending","queued")
        val types=setOf("confirmation")
        assertTrue(Policy.canAnswer(e,150,types,true));assertTrue(Policy.canPresent(e,150,types,0,true))
        assertFalse(Policy.canAnswer(e.copy(receipt="suppressed"),150,types,true));assertFalse(Policy.canPresent(e.copy(receipt="suppressed"),150,types,0,true))
        assertFalse(Policy.canAnswer(e,200,types,true));assertFalse(Policy.canAnswer(e,150,types,false));assertFalse(Policy.canAnswer(e,150,emptySet(),true))
        assertFalse(Policy.canPresent(e,150,types,-1,true));assertFalse(Policy.canPresent(e.copy(receipt="acknowledged"),150,types,0,true))
    }
    @Test fun expiryPauseAndOptOut(){
        val event=Event("id","confirmation","title","body",1,100,200,"pending","queued")
        assertTrue(Policy.alert(event,150,false,setOf("confirmation"),0,true))
        assertFalse(Policy.alert(event,200,false,setOf("confirmation"),0,true))
        assertFalse(Policy.alert(event,150,false,setOf("confirmation"),-1,true))
        assertFalse(Policy.alert(event,150,true,setOf("confirmation"),0,true))
        assertFalse(Policy.alert(event,150,false,setOf("confirmation"),0,false))
    }
}
