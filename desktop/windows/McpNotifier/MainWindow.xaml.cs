using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.Linq;
using System.Media;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Threading;
using Forms=System.Windows.Forms;

namespace McpNotifier;
public partial class MainWindow:Window {
    readonly Connection connection=new();
    readonly Forms.NotifyIcon tray=new(){Icon=System.Drawing.SystemIcons.Information,Visible=true,Text="MCP Notifier"};
    readonly DispatcherTimer timer=new(){Interval=TimeSpan.FromSeconds(1)};
    readonly Dictionary<string,Event> events=new();
    HashSet<string> seen=Vault.Read("seen.json",new HashSet<string>());
    Preferences prefs=Vault.Read("settings.json",new Preferences());
    CancellationTokenSource? session; Device? device; bool initialized,quitting; Window? overlay;
    long now=>DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
    public MainWindow(){
        InitializeComponent();ServerUrl.Text=prefs.Server;DeviceName.Text=prefs.Name;Mute.IsChecked=prefs.Mute;Dark.IsChecked=prefs.Dark;Interactive.IsChecked=prefs.Interactive;ApplyTheme();
        var menu=new Forms.ContextMenuStrip();menu.Items.Add("Open inbox",null,(_,_)=>Dispatcher.Invoke(()=>{Show();Activate();}));menu.Items.Add("Quit",null,(_,_)=>Dispatcher.Invoke(Quit));tray.ContextMenuStrip=menu;tray.DoubleClick+=(_,_)=>Dispatcher.Invoke(()=>{Show();Activate();});
        timer.Tick+=(_,_)=>{if(events.Values.Any(e=>e.State=="pending"&&e.ExpiresAt<=now))Render();};timer.Start();initialized=true;
        var token=Vault.Token();if(token!=null&&!string.IsNullOrEmpty(prefs.Server))Start(token);Render();
    }
    void Start(string token){session?.Cancel();session?.Dispose();session=new();connection.Configure(prefs.Server,token);var ct=session.Token;_=connection.Run(s=>Dispatcher.InvokeAsync(()=>Accept(s)),s=>Dispatcher.InvokeAsync(()=>Status.Text=s),ct);}
    async void PairClick(object sender,RoutedEventArgs e){
        if(!System.Text.RegularExpressions.Regex.IsMatch(PairCode.Password,@"^\d{8}$")){Status.Text="Enter the 8-digit invitation.";return;}
        try{session?.Cancel();var pair=await connection.Pair(ServerUrl.Text,PairCode.Password,DeviceName.Text,Interactive.IsChecked==true,CancellationToken.None);Vault.SaveToken(pair.Token);prefs=prefs with{Server=Protocol.Server(ServerUrl.Text).AbsoluteUri,Name=DeviceName.Text};Save();PairCode.Clear();seen.Clear();events.Clear();Start(pair.Token);}
        catch{Status.Text="Pairing failed. Verify URL, invitation and server configuration.";}
    }
    async void UnpairClick(object sender,RoutedEventArgs e){try{await connection.Post("unpair",new{},CancellationToken.None);}catch{Status.Text="Could not revoke remotely. Revoke via MCP.";return;}session?.Cancel();Vault.ClearToken();events.Clear();seen.Clear();Vault.Write("seen.json",seen);Status.Text="Disconnected";Render();}
    void Accept(Snapshot s){
        device=s.Device;var ids=s.Events.Select(x=>x.Id).ToHashSet();foreach(var id in events.Keys.Where(k=>!ids.Contains(k)).ToArray())events.Remove(id);
        foreach(var e in s.Events){events[e.Id]=e;if(Protocol.CanAlert(e,s.Device,now,seen.Contains(e.Id))&&(!e.Interactive||prefs.Interactive)){seen.Add(e.Id);Vault.Write("seen.json",seen.TakeLast(2048).ToHashSet());_=Receipt(e,"received");ShowOverlay(e);_=Receipt(e,"displayed");if(!prefs.Mute)SystemSounds.Asterisk.Play();}}
        Render();
        if(overlay?.Tag is string oid&&(!events.TryGetValue(oid,out var current)||!current.Active(now))){overlay.Close();overlay=null;}
    }
    async Task Receipt(Event e,string state){try{await connection.Post("receipt",new{event_id=e.Id,state},session?.Token??CancellationToken.None);}catch{}}
    void Render(){if(!initialized)return;Inbox.Children.Clear();History.Children.Clear();
        foreach(var e in events.Values.Where(x=>x.Interactive&&x.Active(now)&&prefs.Interactive).OrderBy(x=>x.ExpiresAt))Inbox.Children.Add(Card(e,true));
        var filter=Filter.Text.Trim();foreach(var e in events.Values.Where(x=>filter==""||string.Join(" ",x.Title,x.Body,x.Project,x.Source,x.Task).Contains(filter,StringComparison.OrdinalIgnoreCase)).OrderByDescending(x=>x.CreatedAt))History.Children.Add(Card(e,false));
        if(Inbox.Children.Count==0)Inbox.Children.Add(new TextBlock{Text="No pending requests."});if(History.Children.Count==0)History.Children.Add(new TextBlock{Text="No notifications yet."});
    }
    Border Card(Event e,bool actions){
        var p=new StackPanel();p.Children.Add(new TextBlock{Text=e.Title,FontSize=17,FontWeight=FontWeights.SemiBold});
        foreach(var line in new[]{e.Project,e.Source,e.Body,e.Action,e.Risk,e.Context}.Where(x=>!string.IsNullOrWhiteSpace(x)))p.Children.Add(new TextBlock{Text=line,Margin=new Thickness(0,5,0,0)});
        p.Children.Add(new TextBlock{Text=e.Active(now)?$"{e.State} · expires {DateTimeOffset.FromUnixTimeMilliseconds(e.ExpiresAt).ToLocalTime():HH:mm:ss}":e.State,Foreground=(Brush)FindResource("Muted"),Margin=new Thickness(0,6,0,0)});
        if(e.Progress is int n)p.Children.Add(new ProgressBar{Minimum=0,Maximum=100,Value=n,Height=5,Margin=new Thickness(0,6,0,0)});
        foreach(var u in new[]{Protocol.Link(e.ResourceUrl),Protocol.Link(e.ChatUrl)}.Where(x=>x!=null)){var b=new Button{Content="Open link",HorizontalAlignment=HorizontalAlignment.Left};b.Click+=(_,_)=>{if(u!=null)Process.Start(new ProcessStartInfo(u.AbsoluteUri){UseShellExecute=true});};p.Children.Add(b);}
        if(actions&&e.Active(now)){
            var row=new WrapPanel();
            void Action(string label,string kind,string? value=null){var b=new Button{Content=label};b.Click+=async(_,_)=>{b.IsEnabled=false;await Answer(e,kind,value);};row.Children.Add(b);}
            if(e.Type=="confirmation"){Action("Approve","approve");Action("Reject","reject");Action("Clarify","clarify");}
            else if(e.Type=="choice")foreach(var c in e.Choices??Array.Empty<Choice>())Action(c.Label,"choice",c.Id);
            else if(e.Type=="text"){var input=new TextBox{MinWidth=220,MaxLength=2000,Margin=new Thickness(0,8,0,0)};p.Children.Add(input);var send=new Button{Content="Submit"};send.Click+=async(_,_)=>{send.IsEnabled=false;await Answer(e,"text",input.Text);};row.Children.Add(send);}
            p.Children.Add(row);
        }
        return new Border{Child=p,Background=(Brush)FindResource("Surface"),Padding=new Thickness(14),CornerRadius=new CornerRadius(10),Margin=new Thickness(0,0,0,10)};
    }
    async Task Answer(Event e,string kind,string? value){if(!e.Active(now))return;try{await connection.Post("answer",new{event_id=e.Id,kind,value},session?.Token??CancellationToken.None);Status.Text="Response sent";}catch{Status.Text="Response not confirmed. Wait for synchronization.";}}
    void ShowOverlay(Event e){
        overlay?.Close();var area=SystemParameters.WorkArea;var w=new Window{Title="MCP Notifier",Width=360,SizeToContent=SizeToContent.Height,MaxHeight=area.Height,Topmost=true,ShowInTaskbar=false,ShowActivated=e.Interactive,WindowStyle=WindowStyle.ToolWindow,ResizeMode=ResizeMode.NoResize,Background=(Brush)FindResource("Panel"),Foreground=(Brush)FindResource("Ink"),Tag=e.Id};
        w.Content=new ScrollViewer{Content=Card(e,e.Interactive),VerticalScrollBarVisibility=ScrollBarVisibility.Auto};w.Left=prefs.Left is null?area.Right-380:Math.Clamp(prefs.Left.Value,area.Left,Math.Max(area.Left,area.Right-360));w.Top=prefs.Top is null?area.Top+20:Math.Clamp(prefs.Top.Value,area.Top,Math.Max(area.Top,area.Bottom-120));
        w.LocationChanged+=(_,_)=>{prefs=prefs with{Left=w.Left,Top=w.Top};};w.Closed+=(_,_)=>{Save();if(overlay==w)overlay=null;};overlay=w;w.Show();
    }
    void ApplyTheme(){var dark=Dark.IsChecked==true;Application.Current.Resources["Surface"]=new SolidColorBrush((Color)ColorConverter.ConvertFromString(dark?"#202124":"#F5F5F5"));Application.Current.Resources["Panel"]=new SolidColorBrush((Color)ColorConverter.ConvertFromString(dark?"#2C2D30":"#E5E5E5"));Application.Current.Resources["Ink"]=new SolidColorBrush((Color)ColorConverter.ConvertFromString(dark?"#F5F5F5":"#151515"));Application.Current.Resources["Muted"]=new SolidColorBrush((Color)ColorConverter.ConvertFromString(dark?"#B7B8BB":"#555555"));}
    void Save()=>Vault.Write("settings.json",prefs);
    async void SettingsChanged(object sender,RoutedEventArgs e){if(!initialized)return;prefs=prefs with{Mute=Mute.IsChecked==true,Dark=Dark.IsChecked==true,Interactive=Interactive.IsChecked==true};Save();ApplyTheme();Render();if(device!=null)try{await connection.Post("subscriptions",new{types=prefs.Interactive?new[]{"notification","confirmation","choice","text"}:new[]{"notification"}},session?.Token??CancellationToken.None);}catch{Status.Text="Subscription update pending; local preference applied.";}}
    void FilterChanged(object sender,TextChangedEventArgs e)=>Render();
    void ClearClick(object sender,RoutedEventArgs e){events.Clear();Render();}
    void TestClick(object sender,RoutedEventArgs e)=>ShowOverlay(new Event("local","notification","Test notification","This is a local preview.",1,now,now+300000,"pending",new Receipt("queued",now)));
    protected override void OnClosing(CancelEventArgs e){if(!quitting){e.Cancel=true;Hide();}base.OnClosing(e);}
    void Quit(){quitting=true;timer.Stop();session?.Cancel();overlay?.Close();tray.Visible=false;tray.Dispose();connection.Dispose();Application.Current.Shutdown();}
}
