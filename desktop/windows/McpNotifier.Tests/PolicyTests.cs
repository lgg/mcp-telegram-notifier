using McpNotifier;
using Xunit;
public class PolicyTests {
    [Fact] public void LocalReceptionAndExplicitFallback(){
        var d=new Device("id","win","windows",new[]{"confirmation","notification"},0,LocalTypes:new[]{"notification"},EffectiveTypes:new[]{"notification"});
        Assert.False(d.Accepts("confirmation"));Assert.True(d.Accepts("notification"));Assert.False((d with{ReceptionEnabled=false}).Accepts("notification"));
        var p=Preset.Defaults();Assert.Equal("info",PresetPolicy.Choose(p,null,"agent","deleted","ok","info").Id);Assert.Equal("success",PresetPolicy.Choose(p,null,"status","error","ok","info").Id);
    }
    [Fact] public void SuppressedEventsCannotReappearOrBeAnswered(){
        var e=new Event("id","confirmation","title","body",1,100,200,"pending",new Receipt("queued",100));var d=new Device("id","win","windows",new[]{"confirmation"},0);
        Assert.True(Protocol.CanAnswer(e,d,150,true));Assert.True(Protocol.CanPresent(e,d,150,true));
        var suppressed=e with{Receipt=new Receipt("suppressed",110)};
        Assert.False(Protocol.CanAnswer(suppressed,d,150,true));Assert.False(Protocol.CanPresent(suppressed,d,150,true));
        Assert.False(Protocol.CanAnswer(e,d,200,true));Assert.False(Protocol.CanAnswer(e,d,150,false));Assert.False(Protocol.CanAnswer(e,d with{ReceptionEnabled=false},150,true));
        Assert.False(Protocol.CanPresent(e,d with{PausedUntil=-1},150,true));
    }
    [Fact] public void OriginAndLinks(){Assert.Equal("https://example.test/",Protocol.Server("https://example.test").AbsoluteUri);Assert.Throws<ArgumentException>(()=>Protocol.Server("http://example.test"));Assert.Null(Protocol.Link("javascript:alert(1)"));}
    [Fact] public void ExpiryPauseAndReceipt(){var e=new Event("id","confirmation","title","body",1,100,200,"pending",new Receipt("queued",100));var d=new Device("id","win","windows",new[]{"confirmation"},0);Assert.True(Protocol.CanAlert(e,d,150,false));Assert.False(Protocol.CanAlert(e,d,200,false));Assert.False(Protocol.CanAlert(e,d with{PausedUntil=-1},150,false));Assert.False(Protocol.CanAlert(e,d,150,true));}
}
