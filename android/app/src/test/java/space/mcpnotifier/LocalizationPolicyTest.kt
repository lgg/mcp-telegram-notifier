package space.mcpnotifier
import org.junit.Assert.*
import org.junit.Test
class LocalizationPolicyTest {
 @Test fun formatting(){
  assertEquals("en",LocalizationPolicy.language("en-US"));assertEquals("ru",LocalizationPolicy.language("ru_RU"))
  assertEquals("en",LocalizationPolicy.language("../bad"))
  assertEquals("3 items",LocalizationPolicy.format("{count} items",mapOf("count" to "3")))
  assertEquals("{missing}",LocalizationPolicy.format("{missing}",emptyMap()))
  assertEquals("one",LocalizationPolicy.englishPlural(1));assertEquals("other",LocalizationPolicy.englishPlural(0))
 }
}
