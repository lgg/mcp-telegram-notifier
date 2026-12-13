using McpNotifier;
using Xunit;
public class ReceiptRecoveryTests {
 [Fact] public void MissingReceiptsDoNotRequireReplay(){
  Assert.Equal("received",ReceiptRecovery.Next(true,"queued",true,false));
  Assert.Equal("displayed",ReceiptRecovery.Next(true,"queued",true,true));
  Assert.Equal("displayed",ReceiptRecovery.Next(true,"received",true,true));
  Assert.Null(ReceiptRecovery.Next(true,"queued",false,false));
  Assert.Null(ReceiptRecovery.Next(true,"received",true,false));
  foreach(var state in new[]{"displayed","acknowledged","suppressed","playback_completed","playback_failed","expired"})Assert.Null(ReceiptRecovery.Next(true,state,true,true));
  Assert.Null(ReceiptRecovery.Next(false,"queued",true,true));
 }
}
