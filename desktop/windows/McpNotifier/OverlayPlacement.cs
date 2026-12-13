using System;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Interop;
using Forms=System.Windows.Forms;

namespace McpNotifier;
internal static class OverlayPlacement {
    const int GWL_EXSTYLE=-20,WS_EX_TRANSPARENT=0x20,WS_EX_NOACTIVATE=0x08000000;
    const uint SWP_NOZORDER=4,SWP_NOACTIVATE=0x10;
    [StructLayout(LayoutKind.Sequential)] struct RECT {public int Left,Top,Right,Bottom;}
    [DllImport("user32.dll")]static extern bool GetWindowRect(IntPtr h,out RECT r);
    [DllImport("user32.dll")]static extern bool SetWindowPos(IntPtr h,IntPtr after,int x,int y,int cx,int cy,uint flags);
    [DllImport("user32.dll",EntryPoint="GetWindowLongPtrW")]static extern IntPtr GetWindowLongPtr(IntPtr h,int index);
    [DllImport("user32.dll",EntryPoint="SetWindowLongPtrW")]static extern IntPtr SetWindowLongPtr(IntPtr h,int index,IntPtr value);
    [DllImport("user32.dll")]static extern uint GetDpiForWindow(IntPtr h);
    public static void Place(Window w,Preferences p,bool interactive){
        var h=new WindowInteropHelper(w).Handle;
        var screens=Forms.Screen.AllScreens;
        var screen=Array.Find(screens,s=>s.DeviceName==p.Monitor)??(p.Left.HasValue&&p.Top.HasValue?Forms.Screen.FromPoint(new System.Drawing.Point((int)p.Left.Value,(int)p.Top.Value)):Forms.Screen.FromPoint(Forms.Cursor.Position));
        var area=screen.WorkingArea;
        var dpi=Math.Max(96u,GetDpiForWindow(h));
        if(!GetWindowRect(h,out var r))return;
        var width=Math.Clamp((int)(w.Width*dpi/96),1,area.Width);
        var height=Math.Clamp(r.Bottom-r.Top,1,area.Height);
        var x=Math.Clamp((int)(p.Left??(area.Right-width-16)),area.Left,Math.Max(area.Left,area.Right-width));
        var y=Math.Clamp((int)(p.Top??(area.Top+16)),area.Top,Math.Max(area.Top,area.Bottom-height));
        SetWindowPos(h,IntPtr.Zero,x,y,width,height,SWP_NOZORDER|SWP_NOACTIVATE);
        if(!interactive){
            var style=GetWindowLongPtr(h,GWL_EXSTYLE).ToInt64()|WS_EX_NOACTIVATE;
            if(p.ClickThrough)style|=WS_EX_TRANSPARENT;
            SetWindowLongPtr(h,GWL_EXSTYLE,new IntPtr(style));
        }
    }
    public static Preferences Capture(Window w,Preferences p){
        var h=new WindowInteropHelper(w).Handle;
        if(!GetWindowRect(h,out var r))return p;
        return p with{Left=r.Left,Top=r.Top,Monitor=Forms.Screen.FromHandle(h).DeviceName};
    }
}
