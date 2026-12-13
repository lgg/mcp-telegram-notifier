using McpNotifier;
using Xunit;
using System.IO;
public class BoundedLineReaderTests{
 [Fact] public async Task LimitsBeforeAllocation(){
  var r=new BoundedLineReader(new StringReader("ab\r\n\ncd\nef"),4,2);
  Assert.Equal("ab",await r.ReadLineAsync(default));Assert.Equal("",await r.ReadLineAsync(default));Assert.Equal("cd",await r.ReadLineAsync(default));Assert.Equal("ef",await r.ReadLineAsync(default));Assert.Null(await r.ReadLineAsync(default));
  Assert.Equal("abcd",await new BoundedLineReader(new StringReader("abcd\n"),4,2).ReadLineAsync(default));
  await Assert.ThrowsAsync<IOException>(()=>new BoundedLineReader(new StringReader("abcde\n"),4,2).ReadLineAsync(default));
 }
}
