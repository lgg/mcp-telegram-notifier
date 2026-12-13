package space.mcpnotifier
import org.junit.Assert.*
import org.junit.Test
class PairingLinkTest {
 @Test fun strictParsing(){
   val token="npi_"+"a".repeat(64)
   val link="mcpnotifier://pair?origin=https%3A%2F%2Fexample.test&token="+token
   assertEquals(PairingLink("https://example.test",token),PairingLink.parse(link))
   assertNull(PairingLink.parse(link+"&origin=https%3A%2F%2Fevil.test"))
   assertNull(PairingLink.parse(link.replace("https%3A","http%3A")))
   assertNull(PairingLink.parse(link.replace("example.test","example.test%2Fpath")))
   assertNull(PairingLink.parse(link+"#fragment"))
   assertNull(PairingLink.parse(link.replace("mcpnotifier://pair","mcpnotifier://evil")))
   assertNull(PairingLink.parse(link.replace(token,"short")))
 }
}
