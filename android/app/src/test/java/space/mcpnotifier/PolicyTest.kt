package space.mcpnotifier
import org.junit.Assert.*
import org.junit.Test
class PolicyTest {
    @Test fun originAndLinks(){
        assertEquals("https://example.test",Policy.origin("https://example.test/"))
        assertNull(Policy.link("javascript:alert(1)"))
        assertThrows(IllegalArgumentException::class.java){Policy.origin("http://example.test")}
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
