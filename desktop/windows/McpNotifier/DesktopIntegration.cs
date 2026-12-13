using System;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Interop;

namespace McpNotifier;
internal sealed class DesktopIntegration:IDisposable {
    [StructLayout(LayoutKind.Sequential)] struct Rect {public int L,T,R,B;}
    [DllImport("user32.dll")]static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")]static extern IntPtr GetDesktopWindow();
    [DllImport("user32.dll")]static extern IntPtr GetShellWindow();
    [DllImport("user32.dll")]static extern bool GetWindowRect(IntPtr h,out Rect r);
    [DllImport("user32.dll")]static extern bool RegisterHotKey(IntPtr h,int id,uint modifiers,uint key);
    [DllImport("user32.dll")]static extern bool UnregisterHotKey(IntPtr h,int id);
    readonly IntPtr handle;readonly HwndSource source;readonly Action open,stop;
    public bool Registered{get;}
    public DesktopIntegration(Window w,Action open,Action stop){
        this.open=open;this.stop=stop;handle=new WindowInteropHelper(w).Handle;
        source=HwndSource.FromHwnd(handle);source.AddHook(Hook);
        var a=RegisterHotKey(handle,1,0x4003,0x4E);var b=RegisterHotKey(handle,2,0x4003,0x4D);Registered=a&&b;
    }
    IntPtr Hook(IntPtr h,int msg,IntPtr wp,IntPtr lp,ref bool handled){
        if(msg==0x0312){if(wp.ToInt32()==1){open();handled=true;}else if(wp.ToInt32()==2){stop();handled=true;}}
        return IntPtr.Zero;
    }
    public static bool Fullscreen(){
        var h=GetForegroundWindow();if(h==IntPtr.Zero||h==GetDesktopWindow()||h==GetShellWindow()||!GetWindowRect(h,out var r))return false;
        var b=System.Windows.Forms.Screen.FromHandle(h).Bounds;
        return r.L<=b.Left&&r.T<=b.Top&&r.R>=b.Right&&r.B>=b.Bottom;
    }
    public void Dispose(){UnregisterHotKey(handle,1);UnregisterHotKey(handle,2);source.RemoveHook(Hook);}
}
