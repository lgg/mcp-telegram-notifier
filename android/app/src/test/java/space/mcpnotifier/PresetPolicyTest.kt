package space.mcpnotifier
import org.junit.Assert.*
import org.junit.Test
class PresetPolicyTest {
    @Test fun precedence(){
        val p=PresetPolicy.defaults
        val mapping=mapOf("ok" to "success","error" to "error")
        assertEquals("warning",PresetPolicy.choose(p,"fixed","warning","error","ok","info",mapping).id)
        assertEquals("error",PresetPolicy.choose(p,"agent",null,"error","ok","info",mapping).id)
        assertEquals("info",PresetPolicy.choose(p,"agent",null,"deleted","ok","info",mapping).id)
        assertEquals("success",PresetPolicy.choose(p,"status",null,"error","ok","info",mapping).id)
        assertEquals("info",PresetPolicy.choose(p,"status",null,"error","warning","info",mapping).id)
        assertEquals("info",PresetPolicy.choose(p,"fixed","deleted","error","ok","info",mapping).id)
        assertEquals("fixed",PresetPolicy.migrateMode(null,"warning",true))
        assertEquals("status",PresetPolicy.migrateMode(null,null,false))
        assertEquals("agent",PresetPolicy.migrateMode(null,null,true))
    }
    @Test fun quietPolicy(){
        val p=PresetPolicy.defaults.last()
        assertEquals(PresetPolicy.Presentation(false,false),PresetPolicy.presentation(p,true,false,true,false))
        assertEquals(PresetPolicy.Presentation(true,false),PresetPolicy.presentation(p.copy(quietSoundException=true),true,false,true,false))
        assertEquals(PresetPolicy.Presentation(false,true),PresetPolicy.presentation(p.copy(quietSoundException=true,quietVibrationException=true),true,true,true,false))
        assertEquals(PresetPolicy.Presentation(false,false),PresetPolicy.presentation(p.copy(quietSoundException=true,quietVibrationException=true),true,true,false,false))
        assertEquals(PresetPolicy.Presentation(false,false),PresetPolicy.presentation(p,false,false,true,true))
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
