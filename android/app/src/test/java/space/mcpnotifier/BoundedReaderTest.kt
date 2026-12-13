package space.mcpnotifier
import java.io.StringReader
import java.io.IOException
import org.junit.Assert.*
import org.junit.Test
class BoundedReaderTest{
 @Test fun linesAndBodyAreBounded(){
  val r=BoundedReader(StringReader("ab\r\n\ncd\nef"),4,2)
  assertEquals("ab",r.line());assertEquals("",r.line());assertEquals("cd",r.line());assertEquals("ef",r.line());assertNull(r.line())
  assertEquals("abcd",BoundedReader(StringReader("abcd\n"),4,2).line())
  assertTrue(runCatching{BoundedReader(StringReader("abcde\n"),4,2).line()}.exceptionOrNull() is IOException)
  assertEquals("a\nb",BoundedReader(StringReader("a\nb"),3,1).all())
  assertTrue(runCatching{BoundedReader(StringReader("abcd"),3,1).all()}.exceptionOrNull() is IOException)
  assertEquals("",BoundedReader(StringReader(""),3,1).all())
 }
}
