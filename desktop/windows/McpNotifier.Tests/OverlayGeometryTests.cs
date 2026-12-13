using McpNotifier;
using Xunit;
public class OverlayGeometryTests {
 [Fact] public void PerMonitorDpiAndNegativeCoordinates(){
  var area=new PixelRect(-1920,40,1920,1040);
  Assert.Equal(new PixelRect(-564,64,540,900),OverlayGeometry.Fit(area,360,600,144));
  Assert.Equal(new PixelRect(-1920,40,540,900),OverlayGeometry.Fit(area,360,600,144,-9999,-9999));
  Assert.Equal(new PixelRect(-540,180,540,900),OverlayGeometry.Fit(area,360,600,144,9999,9999));
 }
 [Fact] public void OversizeAndInvalidSavedPositionsAreClamped(){
  Assert.Equal(new PixelRect(100,50,300,200),OverlayGeometry.Fit(new(100,50,300,200),360,600,192,double.NaN,double.PositiveInfinity));
  Assert.Equal(new PixelRect(624,16,360,100),OverlayGeometry.Fit(new(0,0,1000,800),360,100,0));
 }
}
