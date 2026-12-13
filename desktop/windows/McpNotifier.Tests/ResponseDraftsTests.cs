using McpNotifier;
using Xunit;
public class ResponseDraftsTests {
    [Fact] public void SnapshotAndFailedSendPreserveDraft(){
        var state=new ResponseDrafts();state.Set("a","first");
        state.Retain(new[]{"a","b"});Assert.Equal("first",state.Get("a"));
        Assert.True(state.TryBegin("a"));Assert.False(state.TryBegin("a"));
        state.Finish("a",false);Assert.Equal("first",state.Get("a"));Assert.True(state.TryBegin("a"));
        state.Finish("a",true);Assert.Equal("",state.Get("a"));Assert.True(state.IsBusy("a"));Assert.False(state.TryBegin("a"));
        state.Set("a","late");Assert.Equal("",state.Get("a"));
    }
    [Fact] public void TerminalAndAccountResetDiscardTransientContent(){
        var state=new ResponseDrafts();state.Set("a",new string('x',2001));state.Set("b","next");
        Assert.Equal(2000,state.Get("a").Length);
        Assert.True(state.TryBegin("a"));state.Retain(new[]{"b"});state.Finish("a",true);Assert.False(state.IsBusy("a"));
        Assert.Equal("",state.Get("a"));Assert.Equal("next",state.Get("b"));
        state.Clear();Assert.Equal("",state.Get("b"));Assert.False(state.IsBusy("b"));
    }
}
