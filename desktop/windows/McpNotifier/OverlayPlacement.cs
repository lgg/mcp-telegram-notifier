using System;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Interop;
using Forms=System.Windows.Forms;

namespace McpNotifier;
internal static class OverlayPlacement {
    const int GWL_EXSTYLE=-20,WS_EX_TRANSPARENT=0x20,WS_EX_NOACTIVATE=0x08000000;
    const uint SWP_NOSIZE=1,SWP_NOZORDER=4,SWP_NOACTIVATE=0x10;
    [StructLayout(LayoutKind.Sequential)] struct RECT {public int Left,Top,Right,Bottom;}
    [DllImport("user32.dll")]static extern bool GetWindowRect(IntPtr h,out RECT r);
    [DllImport("user32.dll")]static extern bool SetWindowPos(IntPtr h,IntPtr after,int x,int y,int cx,int cy,uint flags);
    [DllImport("user32.dll",EntryPoint="GetWindowLongPtrW")]static extern IntPtr GetWindowLongPtr(IntPtr h,int index);
    [DllImport("user32.dll",EntryPoint="SetWindowLongPtrW")]static extern IntPtr SetWindowLongPtr(IntPtr h,int index,IntPtr value);
    [DllImport("user32.dll")]static extern uint GetDpiForWindow(IntPtr h);
    static Forms.Screen Target(Preferences p){
        var screens=Forms.Screen.AllScreens;
        var saved=Array.Find(screens,s=>s.DeviceName==p.Monitor);
        if(saved!=null)return saved;
        if(p.Left is double x&&p.Top is double y&&double.IsFinite(x)&&double.IsFinite(y)&&x>=int.MinValue&&x<=int.MaxValue&&y>=int.MinValue&&y<=int.MaxValue)
            return Forms.Screen.FromPoint(new System.Drawing.Point((int)x,(int)y));
        return Forms.Screen.FromPoint(Forms.Cursor.Position);
    }
    // Move the HWND onto the target before asking Windows for its per-monitor
    // DPI. This avoids measuring a window on the old monitor's scale.
    public static void Prepare(Window w,Preferences p,bool interactive){
        var h=new WindowInteropHelper(w).Handle;
        var area=Target(p).WorkingArea;
        SetWindowPos(h,IntPtr.Zero,area.Left,area.Top,0,0,SWP_NOSIZE|SWP_NOZORDER|SWP_NOACTIVATE);
        if(!interactive){
            var style=GetWindowLongPtr(h,GWL_EXSTYLE).ToInt64()|WS_EX_NOACTIVATE;
            if(p.ClickThrough)style|=WS_EX_TRANSPARENT;
            SetWindowLongPtr(h,GWL_EXSTYLE,new IntPtr(style));
        }
    }
    public static void Place(Window w,Preferences p){
        var h=new WindowInteropHelper(w).Handle;
        var area=Target(p).WorkingArea;
        var dpi=GetDpiForWindow(h);
        var scale=OverlayGeometry.Scale(dpi);
        w.MaxWidth=area.Width/scale;w.MaxHeight=area.Height/scale;
        w.UpdateLayout();
        var fit=OverlayGeometry.Fit(new(area.Left,area.Top,area.Width,area.Height),w.Width,w.ActualHeight,dpi,p.Left,p.Top);
        SetWindowPos(h,IntPtr.Zero,fit.X,fit.Y,fit.Width,fit.Height,SWP_NOZORDER|SWP_NOACTIVATE);
    }
    public static Preferences Capture(Window w,Preferences p){
        var h=new WindowInteropHelper(w).Handle;
        if(!GetWindowRect(h,out var r))return p;
        var screen=Forms.Screen.FromHandle(h);var scale=OverlayGeometry.Scale(GetDpiForWindow(h));
        w.MaxWidth=screen.WorkingArea.Width/scale;w.MaxHeight=screen.WorkingArea.Height/scale;
        return p with{Left=r.Left,Top=r.Top,Monitor=screen.DeviceName};
    }
}
