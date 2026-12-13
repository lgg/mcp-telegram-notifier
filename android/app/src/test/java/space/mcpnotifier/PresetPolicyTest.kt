package space.mcpnotifier
import org.junit.Assert.*
import org.junit.Test
class PresetPolicyTest {
    @Test fun precedence(){
        val p=PresetPolicy.defaults
        assertEquals("warning",PresetPolicy.choose(p,"warning",true,"error","ok","info").id)
        assertEquals("error",PresetPolicy.choose(p,null,true,"error","ok","info").id)
        assertEquals("success",PresetPolicy.choose(p,null,true,"deleted","ok","info").id)
        assertEquals("info",PresetPolicy.choose(p,null,false,"error","ok","info").id)
    }
    @Test fun ranges(){
        assertTrue(PresetPolicy.quiet(23,22,7));assertTrue(PresetPolicy.quiet(6,22,7))
        assertFalse(PresetPolicy.quiet(7,22,7));assertFalse(PresetPolicy.quiet(12,22,7))
        assertEquals(3000 to 2000,PresetPolicy.clip(3000,3000,5000))
        assertNull(PresetPolicy.clip(5000,3000,5000))
        assertFalse(Preset("id","bad",sound="custom",audioUri="https://example.test/audio").valid())
        assertFalse(Preset("id","bad",pattern=listOf(5001)).valid())
    }
}
