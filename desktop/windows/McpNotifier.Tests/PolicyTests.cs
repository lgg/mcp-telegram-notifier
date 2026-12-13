using McpNotifier;
using Xunit;
public class PolicyTests {
    [Fact] public void OriginAndLinks(){Assert.Equal("https://example.test/",Protocol.Server("https://example.test").AbsoluteUri);Assert.Throws<ArgumentException>(()=>Protocol.Server("http://example.test"));Assert.Null(Protocol.Link("javascript:alert(1)"));}
    [Fact] public void ExpiryPauseAndReceipt(){var e=new Event("id","confirmation","title","body",1,100,200,"pending",new Receipt("queued",100));var d=new Device("id","win","windows",new[]{"confirmation"},0);Assert.True(Protocol.CanAlert(e,d,150,false));Assert.False(Protocol.CanAlert(e,d,200,false));Assert.False(Protocol.CanAlert(e,d with{PausedUntil=-1},150,false));Assert.False(Protocol.CanAlert(e,d,150,true));}
}
