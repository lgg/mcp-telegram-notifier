using McpNotifier;
using Xunit;
public class ReminderTests{
 [Fact] public void ReminderMustBeActiveAndAllowed(){
  var e=new Event("id","confirmation","t","b",2,1000,100000,"pending",new Receipt("displayed",1000),ReminderAt:2000);
  var d=new Device("id","Device","windows",new[]{"confirmation"},0);
  Assert.True(Protocol.CanReminder(e,d,3000,false));Assert.False(Protocol.CanReminder(e,d,3000,true));
  Assert.False(Protocol.CanReminder(e,d,100000,false));Assert.False(Protocol.CanReminder(e,d with{PausedUntil=-1},3000,false));
  Assert.False(Protocol.CanReminder(e with{Receipt=new Receipt("suppressed",1000)},d,3000,false));
 }
}
