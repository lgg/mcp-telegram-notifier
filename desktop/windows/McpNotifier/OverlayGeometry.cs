using System;

namespace McpNotifier;
public readonly record struct PixelRect(int X,int Y,int Width,int Height);
public static class OverlayGeometry {
    public static double Scale(uint dpi)=>dpi is >=48 and <=768?dpi/96d:1d;
    public static PixelRect Fit(PixelRect area,double widthDip,double heightDip,uint dpi,double? savedX=null,double? savedY=null){
        if(area.Width<=0||area.Height<=0)throw new ArgumentOutOfRangeException(nameof(area));
        var scale=Scale(dpi);
        int Dimension(double dip,int available)=>(int)Math.Clamp(Math.Round((double.IsFinite(dip)&&dip>0?dip:1)*scale),1,available);
        var width=Dimension(widthDip,area.Width);var height=Dimension(heightDip,area.Height);
        var margin=Math.Round(16*scale);
        double Position(double? saved,double fallback,double low,double high)=>Math.Clamp(saved is double n&&double.IsFinite(n)?n:fallback,low,high);
        var right=(double)area.X+area.Width-width;var bottom=(double)area.Y+area.Height-height;
        var x=Position(savedX,right-margin,area.X,right);
        var y=Position(savedY,area.Y+margin,area.Y,bottom);
        return new((int)x,(int)y,width,height);
    }
}
