using McpNotifier;
using Xunit;
using System.Text.Json;
public class LocalActionStateTests{
 [Fact] public void PersistenceAndOriginalDeadline(){
  var e=new Event("b638bb1a-95a0-4acd-8a27-d868d9b220b8","notification","t","b",1,1000,100000,"pending",new Receipt("displayed",1000));
  var a=new LocalActionState();
  Assert.True(a.Snooze(e,1000,90000,60));Assert.True(a.IsSnoozed(e.Id,2000));Assert.True(a.IsDue(e.Id,61000));
  var saved=JsonSerializer.Deserialize<LocalActionState>(JsonSerializer.Serialize(a,Protocol.Json),Protocol.Json)!;
  Assert.True(saved.IsDue(e.Id,61000));Assert.True(saved.Acknowledge(e,62000));Assert.True(saved.IsAcknowledged(e.Id));
  Assert.False(saved.Snooze(e,63000,100000,15));Assert.False(saved.Acknowledge(e with{Type="confirmation"},63000));
  Assert.True(saved.Prune(100000));Assert.False(saved.IsAcknowledged(e.Id));
 }
 [Fact] public void RejectsExpiredOrPreviewActions(){
  var e=new Event("local","notification","t","b",1,1000,100000,"pending",new Receipt("queued",1000));
  var a=new LocalActionState();Assert.False(a.Acknowledge(e,1000));Assert.False(a.Snooze(e,1000,100000,60));
  e=e with{Id="b638bb1a-95a0-4acd-8a27-d868d9b220b8"};
  Assert.False(a.Snooze(e,90000,100000,15));Assert.False(a.Acknowledge(e,100000));
 }
}
