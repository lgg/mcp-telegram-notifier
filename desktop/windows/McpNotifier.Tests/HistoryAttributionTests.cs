using McpNotifier;
using Xunit;
using System.Text.Json;
public class HistoryAttributionTests{
 [Fact] public void LocalObservationAndPresentationAreNotInvented(){
  var e=new Event("id","notification","title","body",1,100,10000,"pending",new Receipt("queued",100),Project:"P",Task:"T",PresetId:"requested");
  var h=new LocalHistory();h.Merge(new[]{e with{ObservedAt=1,AppliedPresetName="remote"}},200,2);
  Assert.Equal(200L,h.Items[e.Id].ObservedAt);Assert.Null(h.Items[e.Id].AppliedPresetName);
  h.MarkPresented(e.Id,"Actual");h.Merge(new[]{e with{Revision=2,Body="updated"}},300,2);
  Assert.Equal("Actual",h.Items[e.Id].AppliedPresetName);Assert.Equal(200L,h.Items[e.Id].ObservedAt);
  Assert.Equal("updated",h.Items[e.Id].Body);Assert.True(LocalHistory.Matches(h.Items[e.Id],"actual"));Assert.Equal("T",LocalHistory.Group(e,"task"));Assert.Null(LocalHistory.Group(e,"source"));
  Assert.True(h.Delete(e.Id,400));
  h=JsonSerializer.Deserialize<LocalHistory>(JsonSerializer.Serialize(h,Protocol.Json),Protocol.Json)!;
  h.Merge(new[]{e with{Revision=3}},500,2);Assert.Empty(h.Items);
 }
}
