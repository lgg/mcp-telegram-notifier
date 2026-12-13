using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.Linq;
using System.IO;
using System.Text.Json;
using Microsoft.Win32;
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
    readonly AudioPlayer audio=new();
    DesktopIntegration? integration;
    List<Preset> presets;
    string? playingId;long playingDeadline;
    LocalActionState localActions=Vault.ReadPrivate("local-actions.bin",new LocalActionState());
    readonly HashSet<string> acknowledgementsInFlight=new();
    readonly HashSet<string> deliveryInFlight=new();
    bool connected,pairing,receptionSyncInFlight;long nextReceiptRetry,nextReceptionSync;
    bool catalogSynced;
    readonly Forms.NotifyIcon tray=new(){Icon=System.Drawing.SystemIcons.Information,Visible=true,Text=Strings.Get("app")};
    readonly DispatcherTimer timer=new(){Interval=TimeSpan.FromSeconds(1)};
    readonly DispatcherTimer positionSave=new(){Interval=TimeSpan.FromMilliseconds(350)};
    readonly Dictionary<string,Event> events=new();
    readonly ResponseDrafts responseDrafts=new();
    readonly Dictionary<string,TextBox> inboxInputs=new();
    HashSet<string> seen=Vault.Read("seen.json",new HashSet<string>());
    LocalHistory localHistory=Vault.ReadPrivate("history.bin",new LocalHistory());
    readonly HashSet<string> expiredRendered=new();
    Preferences prefs;
    CancellationTokenSource? session; Device? device; bool initialized,quitting; Window? overlay; int overlayRevision; long configRevision; long lastSoundAt;
    long now=>DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
    public MainWindow(){
        var saved=Vault.Read("local-settings-v1.json",new LocalSettings(Vault.Read("settings.json",new Preferences()),Vault.Read("presets.json",Preset.Defaults().ToList())));
        prefs=saved.Preferences??new Preferences();presets=(saved.Presets??Preset.Defaults().ToList()).Where(p=>p!=null&&p.Valid()).Take(128).ToList();
        InitializeComponent();ServerUrl.Text=prefs.Server;DeviceName.Text=prefs.Name;Mute.IsChecked=prefs.Mute;Appearance.SelectedIndex=AppearanceIndex();Interactive.IsChecked=prefs.Interactive;OverlayEnabled.IsChecked=prefs.Overlay;ClickThrough.IsChecked=prefs.ClickThrough;Quiet.IsChecked=prefs.Quiet;QuietStart.Text=prefs.QuietStart.ToString();QuietEnd.Text=prefs.QuietEnd.ToString();HistoryDays.Text=prefs.HistoryDays.ToString();Autostart.IsChecked=prefs.Autostart;SuppressFullscreen.IsChecked=prefs.SuppressFullscreen;Hotkeys.IsChecked=prefs.Hotkeys;ApplyTheme();RenderPresets();
        SourceInitialized+=(_,_)=>ApplyHotkeys();SystemEvents.UserPreferenceChanged+=SystemThemeChanged;
        var menu=new Forms.ContextMenuStrip();menu.Items.Add(Strings.Get("ui.open.inbox"),null,(_,_)=>Dispatcher.Invoke(()=>{Show();Activate();}));menu.Items.Add(Strings.Get("ui.quit"),null,(_,_)=>Dispatcher.Invoke(Quit));tray.ContextMenuStrip=menu;tray.DoubleClick+=(_,_)=>Dispatcher.Invoke(()=>{Show();Activate();});
        timer.Tick+=(_,_)=>Tick();timer.Start();positionSave.Tick+=(_,_)=>FlushPosition();initialized=true;
        var token=Vault.Token();if(token!=null&&!string.IsNullOrEmpty(prefs.Server))Start(token);Render();
    }
    void Start(string token){
        catalogSynced=false;connected=false;session?.Cancel();session?.Dispose();session=new();
        connection.Configure(prefs.Server,token);var ct=session.Token;
        _=connection.Run(s=>Dispatcher.InvokeAsync(()=>{if(!ct.IsCancellationRequested){connected=true;Accept(s);}}),
            s=>Dispatcher.InvokeAsync(()=>{if(!ct.IsCancellationRequested)ConnectionStatus(s);}),ct);
    }
    void ConnectionStatus(string status){
        Status.Text=Strings.ConnectionStatus(status);
        if(status=="Connected")return; // Snapshot, not HTTP headers, enables actions.
        connected=false;catalogSynced=false;device=null;StopAudio();overlay?.Close();ManagementTab.Visibility=Visibility.Collapsed;Render();
    }
    void SaveActions(){try{Vault.WritePrivate("local-actions.bin",localActions);}catch{Status.Text=Strings.Get("ui.local.actions.save.failed");}}
    void ResetActions(){responseDrafts.Clear();localActions.Clear();acknowledgementsInFlight.Clear();SaveActions();}
    bool Eligible(Event e)=>connected&&device is Device target&&Protocol.CanPresent(e,target,now,prefs.Interactive);
    void Tick(){
        if(playingId!=null&&playingDeadline<=now)StopAudio();
        if(localActions.Prune(now))SaveActions();
        if(connected){
            if(nextReceptionSync<=now&&device!=null&&!ReceptionMatches(device))_=SyncReception();
            foreach(var e in events.Values.Where(e=>localActions.IsDue(e.Id,now)).ToArray()){
                if(!Eligible(e)||prefs.SnoozeUntil>now)continue;
                if(prefs.SuppressFullscreen&&DesktopIntegration.Fullscreen())continue;
                localActions.Remove(e.Id);SaveActions();
                if(prefs.Overlay)ShowOverlay(e);
                else tray.ShowBalloonTip(3000,e.Title,e.Interactive||Applied(e).ShowBody?e.Body:"",Forms.ToolTipIcon.Info);
                localHistory.MarkPresented(e.Id,Applied(e).Name);MarkPresented(e);Vault.WritePrivate("history.bin",localHistory);
            }
            if(nextReceiptRetry<=now){nextReceiptRetry=now+5000;foreach(var e in events.Values.Where(e=>e.Active(now)&&localActions.IsAcknowledged(e.Id)&&e.Receipt.State!="acknowledged"&&e.Receipt.State!="suppressed").Take(8))_=ReconcileAcknowledgement(e);foreach(var e in events.Values.Where(e=>!localActions.IsAcknowledged(e.Id)&&DeliveryState(e)!=null).Take(8))_=ReconcileDelivery(e);}
        }
        if(events.Values.Any(e=>e.State=="pending"&&e.ExpiresAt<=now&&expiredRendered.Add(e.Id)))Render();
        if(overlay?.Tag is string currentOverlayId&&events.TryGetValue(currentOverlayId,out var currentOverlayEvent)&&(!Eligible(currentOverlayEvent)||!currentOverlayEvent.Interactive&&PresetPolicy.Deadline(currentOverlayEvent,Applied(currentOverlayEvent))<=now))overlay.Close();
    }
    string? DeliveryState(Event e)=>ReceiptRecovery.Next(e.Active(now),e.Receipt.State,seen.Contains(e.Id),seen.Contains(e.Id+":presented"));
    async Task ReconcileDelivery(Event e){
        var state=DeliveryState(e);if(!connected||state==null||!deliveryInFlight.Add(e.Id))return;
        try{await connection.Post("receipt",new{event_id=e.Id,state},Token);}catch{}finally{deliveryInFlight.Remove(e.Id);}
    }
    bool SaveSeen(){try{Vault.Write("seen.json",seen);return true;}catch{Status.Text=Strings.Get("ui.local.actions.save.failed");return false;}}
    void MarkPresented(Event e){seen.Add(e.Id);seen.Add(e.Id+":presented");if(SaveSeen())_=ReconcileDelivery(e);}
    async Task ReconcileAcknowledgement(Event e){
        if(!connected||!e.Active(now)||e.Interactive||!localActions.IsAcknowledged(e.Id)||!acknowledgementsInFlight.Add(e.Id))return;
        var ct=session?.Token??CancellationToken.None;
        try{
            if(e.Receipt.State=="queued")await connection.Post("receipt",new{event_id=e.Id,state="received"},ct);
            await connection.Post("receipt",new{event_id=e.Id,state="acknowledged"},ct);
            // Do not remove the durable marker until a snapshot confirms the server state.
        }catch{}finally{acknowledgementsInFlight.Remove(e.Id);}
    }
    async void PairClick(object sender,RoutedEventArgs e){
        if(pairing)return;
        if(Vault.Token()!=null){Status.Text=Strings.Get("ui.disconnect.the.current.device.before.pairing.another.server");return;}
        if(!System.Text.RegularExpressions.Regex.IsMatch(PairCode.Password,@"^\d{8}$")){Status.Text=Strings.Get("ui.enter.the.8.digit.invitation");return;}
        pairing=true;
        try{session?.Cancel();var pair=await connection.Pair(ServerUrl.Text,PairCode.Password,DeviceName.Text,Interactive.IsChecked==true,CancellationToken.None);Vault.SaveToken(pair.Token);prefs=prefs with{Server=Protocol.Server(ServerUrl.Text).AbsoluteUri,Name=DeviceName.Text};Save();PairCode.Clear();seen.Clear();events.Clear();ResetActions();localHistory=new LocalHistory();Vault.WritePrivate("history.bin",localHistory);Vault.Write("seen.json",seen);Start(pair.Token);}
        catch{Status.Text=Strings.Get("ui.pairing.failed.verify.url.invitation.and.server.configuration");}finally{pairing=false;}
    }
    async void UnpairClick(object sender,RoutedEventArgs e){try{await connection.Post("unpair",new{},CancellationToken.None);}catch{Status.Text=Strings.Get("ui.could.not.revoke.remotely.revoke.via.mcp");return;}session?.Cancel();connected=false;device=null;StopAudio();overlay?.Close();Vault.ClearToken();events.Clear();seen.Clear();ResetActions();localHistory=new LocalHistory();Vault.WritePrivate("history.bin",localHistory);ManagementTab.Visibility=Visibility.Collapsed;Vault.Write("seen.json",seen);Status.Text=Strings.Get("offline");Render();}
    void Accept(Snapshot s){
        device=s.Device;Status.Text=Strings.Get("online");if(!ReceptionMatches(device))_=SyncReception();if(!catalogSynced){catalogSynced=true;_=SyncPresets();}ManagementTab.Visibility=device.Admin?Visibility.Visible:Visibility.Collapsed;
        var ids=s.Events.Select(x=>x.Id).ToHashSet();foreach(var id in events.Keys.Where(k=>!ids.Contains(k)).ToArray())events.Remove(id);
        seen.RemoveWhere(k=>!ids.Contains(k.Split(':')[0]));
        localHistory.Merge(s.Events,now,prefs.HistoryDays);
        foreach(var e in s.Events){
            events[e.Id]=e;
            if(e.Receipt.State=="acknowledged"){if(localActions.Remove(e.Id))SaveActions();if(overlay?.Tag is string acknowledgedOverlayId&&acknowledgedOverlayId==e.Id)overlay.Close();continue;}
            if(localActions.IsAcknowledged(e.Id)){_=ReconcileAcknowledgement(e);continue;}
            if(localActions.IsSnoozed(e.Id,now)||localActions.IsDue(e.Id,now))continue;
            var reminder=Protocol.CanReminder(e,s.Device,now,seen.Contains(e.Id+":reminder"));
            if((reminder||Protocol.CanAlert(e,s.Device,now,seen.Contains(e.Id)))&&(!e.Interactive||prefs.Interactive)){
                seen.Add(e.Id);if(reminder)seen.Add(e.Id+":reminder");if(!SaveSeen())continue;if(!reminder)_=ReconcileDelivery(e);
                var preset=Applied(e);var deadline=e.Interactive?e.ExpiresAt:PresetPolicy.Deadline(e,preset);
                if(prefs.SnoozeUntil<=now&&deadline>now){
                    if(prefs.Overlay&&!(prefs.SuppressFullscreen&&DesktopIntegration.Fullscreen())){ShowOverlay(e);localHistory.MarkPresented(e.Id,preset.Name);MarkPresented(e);}
                    else if(!prefs.SuppressFullscreen||!DesktopIntegration.Fullscreen()){tray.ShowBalloonTip(3000,e.Title,e.Interactive||preset.ShowBody?e.Body:"",Forms.ToolTipIcon.Info);localHistory.MarkPresented(e.Id,preset.Name);MarkPresented(e);}
                    if(!prefs.Mute&&!(prefs.Quiet&&Protocol.QuietAt(DateTime.Now.Hour,prefs.QuietStart,prefs.QuietEnd))&&now-lastSoundAt>=1000){
                        StopAudio();if(preset.Sound=="custom"){playingId=e.Id;playingDeadline=deadline;}audio.Play(preset,deadline,ok=>{if(playingId==e.Id){playingId=null;_=Receipt(e,ok?"playback_completed":"playback_failed");}});lastSoundAt=now;
                    }
                }
            }
        }
        if(playingId!=null&&(!events.TryGetValue(playingId,out var playing)||!Protocol.CanPresent(playing,s.Device,now,prefs.Interactive)))StopAudio();
        if(localActions.Prune(now))SaveActions();
        Vault.WritePrivate("history.bin",localHistory);
        Render();
        if(overlay?.Tag is string oid){
            if(!events.TryGetValue(oid,out var current)||!Eligible(current)||!current.Interactive&&PresetPolicy.Deadline(current,Applied(current))<=now)overlay.Close();
            else if(current.Revision>overlayRevision)RefreshOverlayCard(current);
        }
    }
    async Task Receipt(Event e,string state){try{await connection.Post("receipt",new{event_id=e.Id,state},session?.Token??CancellationToken.None);}catch{}}
    static string GroupMode(int index)=>index switch{1=>"project",2=>"task",3=>"source",_=>"none"};
    void Render(){if(!initialized)return;
        responseDrafts.Retain(events.Values.Where(e=>e.Interactive&&e.Active(now)).Select(e=>e.Id));
        var focused=System.Windows.Input.Keyboard.FocusedElement as TextBox;
        var focusedId=focused!=null&&focused.Tag is string id&&inboxInputs.TryGetValue(id,out var oldInput)&&ReferenceEquals(oldInput,focused)?id:null;
        var caret=focused?.CaretIndex??0;var selectionStart=focused?.SelectionStart??0;var selectionLength=focused?.SelectionLength??0;
        inboxInputs.Clear();Inbox.Children.Clear();History.Children.Clear();
        void Fill(StackPanel panel,IEnumerable<Event> records,string mode,bool inbox){
            foreach(var group in records.GroupBy(e=>LocalHistory.Group(e,mode))){
                if(mode!="none")panel.Children.Add(new TextBlock{Text=group.Key??Strings.Get("history.unassigned"),FontSize=17,FontWeight=FontWeights.SemiBold,Margin=new Thickness(0,8,0,8),TextWrapping=TextWrapping.Wrap});
                foreach(var e in group)panel.Children.Add(Card(e,inbox&&connected,false,!inbox));
            }
        }
        Fill(Inbox,events.Values.Where(x=>x.Interactive&&x.Active(now)&&x.Receipt.State!="suppressed"&&prefs.Interactive&&(device?.Accepts(x.Type)??!connected)&&LocalHistory.Matches(x,InboxFilter.Text)).OrderBy(x=>x.ExpiresAt),GroupMode(InboxGrouping.SelectedIndex),true);
        Fill(History,localHistory.Items.Values.Where(x=>LocalHistory.Matches(x,Filter.Text)).OrderByDescending(x=>x.ObservedAt??x.CreatedAt),GroupMode(HistoryGrouping.SelectedIndex),false);
        if(Inbox.Children.Count==0)Inbox.Children.Add(new TextBlock{Text=Strings.Get("ui.no.pending.requests")});if(History.Children.Count==0)History.Children.Add(new TextBlock{Text=Strings.Get("ui.no.notifications.yet")});
        if(focusedId!=null&&inboxInputs.TryGetValue(focusedId,out var input)&&input.Focus()){
            input.CaretIndex=Math.Min(caret,input.Text.Length);if(selectionLength>0)input.Select(Math.Min(selectionStart,input.Text.Length),Math.Min(selectionLength,Math.Max(0,input.Text.Length-selectionStart)));
        }
    }
    void GroupingChanged(object sender,SelectionChangedEventArgs e)=>Render();
    Border Card(Event e,bool actions,bool isOverlay=false,bool history=false){
        var p=new StackPanel();p.Children.Add(new TextBlock{Text=e.Title,FontSize=17,FontWeight=FontWeights.SemiBold});
        void Line(string? value,string? label=null,bool muted=false){
            if(string.IsNullOrWhiteSpace(value))return;
            var text=new TextBlock{Text=label==null?value:Strings.Get(label)+": "+value,Margin=new Thickness(0,5,0,0),TextWrapping=TextWrapping.Wrap};
            if(muted)text.SetResourceReference(TextBlock.ForegroundProperty,"Muted");p.Children.Add(text);
        }
        Line(string.Join(" · ",new[]{e.Project,e.Task,e.Source}.Where(x=>!string.IsNullOrWhiteSpace(x))),null,true);
        Line(e.Interactive||!isOverlay||Applied(e).ShowBody?e.Body:null);
        Line(e.Action,"event.action");Line(e.Risk,"event.risk");Line(e.Context,"event.context");
        Line(e.Active(now)?Strings.Format("event.expires",new Dictionary<string,string>{{"time",DateTimeOffset.FromUnixTimeMilliseconds(e.ExpiresAt).ToLocalTime().ToString("HH:mm:ss")}}):Strings.Get("state."+e.State),null,true);
        if(history){
            void Detail(string key,string token,string value)=>p.Children.Add(new TextBlock{Text=Strings.Format(key,new Dictionary<string,string>{{token,value}}),Foreground=(Brush)FindResource("Muted"),TextWrapping=TextWrapping.Wrap});
            if(e.ObservedAt is long observed)Detail("history.observed","time",DateTimeOffset.FromUnixTimeMilliseconds(observed).ToLocalTime().ToString("g"));
            if(e.AppliedPresetName is string applied)Detail("history.applied","preset",applied);
            Detail("history.receipt","state",e.Receipt.State);
            var remove=new Button{Content=Strings.Get("history.delete"),HorizontalAlignment=HorizontalAlignment.Left};
            remove.Click+=(_,_)=>{try{if(!localHistory.Delete(e.Id,now))throw new IOException();Vault.WritePrivate("history.bin",localHistory);Render();}catch{Status.Text=Strings.Get("history.delete.failed");}};p.Children.Add(remove);
        }
        if(e.Progress is int n)p.Children.Add(new ProgressBar{Minimum=0,Maximum=100,Value=n,Height=5,Margin=new Thickness(0,6,0,0)});
        foreach(var u in new[]{Protocol.Link(e.ResourceUrl),Protocol.Link(e.ChatUrl)}.Where(x=>x!=null)){var b=new Button{Content=Strings.Get("ui.open.link"),HorizontalAlignment=HorizontalAlignment.Left};b.Click+=(_,_)=>{if(u!=null)Process.Start(new ProcessStartInfo(u.AbsoluteUri){UseShellExecute=true});};p.Children.Add(b);}
        if(actions&&connected&&e.Active(now)&&!responseDrafts.IsBusy(e.Id)){
            var row=new WrapPanel();
            void Action(string label,string kind,string? value=null){var b=new Button{Content=label};b.Click+=async(_,_)=>{b.IsEnabled=false;if(!await Answer(e,kind,value))b.IsEnabled=true;};row.Children.Add(b);}
            if(e.Type=="confirmation"){Action(Strings.Get("approve"),"approve");Action(Strings.Get("reject"),"reject");Action(Strings.Get("clarify"),"clarify");}
            else if(e.Type=="choice")foreach(var c in e.Choices??Array.Empty<Choice>())Action(c.Label,"choice",c.Id);
            else if(e.Type=="text"){
                var input=new TextBox{MinWidth=120,MaxLength=2000,AcceptsReturn=true,TextWrapping=TextWrapping.Wrap,MinHeight=44,MaxHeight=160,VerticalScrollBarVisibility=ScrollBarVisibility.Auto,Text=responseDrafts.Get(e.Id),Tag=e.Id,Margin=new Thickness(0,8,0,0)};
                System.Windows.Automation.AutomationProperties.SetName(input,Strings.Get("ui.nonsecret.response"));p.Children.Add(input);
                if(!isOverlay)inboxInputs[e.Id]=input;
                var send=new Button{Content=Strings.Get("submit"),IsEnabled=!string.IsNullOrWhiteSpace(input.Text)};
                input.GotKeyboardFocus+=(_,_)=>{var draft=responseDrafts.Get(e.Id);if(input.Text!=draft){input.Text=draft;input.CaretIndex=draft.Length;}};
                input.TextChanged+=(_,_)=>{responseDrafts.Set(e.Id,input.Text);send.IsEnabled=!responseDrafts.IsBusy(e.Id)&&!string.IsNullOrWhiteSpace(input.Text);};
                send.Click+=async(_,_)=>{send.IsEnabled=false;if(!await Answer(e,"text",input.Text))send.IsEnabled=!string.IsNullOrWhiteSpace(input.Text);};row.Children.Add(send);
            }
            p.Children.Add(row);
        }
        if(actions&&e.Active(now)&&responseDrafts.IsBusy(e.Id))Line(Strings.Get("ui.response.syncing"),null,true);
        if(isOverlay&&e.Active(now)&&e.Id!="local"){
            var local=new WrapPanel();
            var stop=new Button{Content=Strings.Get("stop")};stop.Click+=(_,_)=>{if(playingId==e.Id){StopAudio();_=Receipt(e,"playback_stopped");}};local.Children.Add(stop);
            var snooze=new Button{Content=Strings.Get("ui.snooze.1.min")};snooze.Click+=(_,_)=>{var deadline=e.Interactive?e.ExpiresAt:PresetPolicy.Deadline(e,Applied(e));if(!localActions.Snooze(e,now,deadline,60)){Status.Text=Strings.Get("ui.too.little.time.left.to.snooze");return;}SaveActions();if(playingId==e.Id)StopAudio();overlay?.Close();};local.Children.Add(snooze);
            if(!e.Interactive){var ack=new Button{Content=Strings.Get("ui.acknowledge")};ack.Click+=(_,_)=>{if(!localActions.Acknowledge(e,now))return;SaveActions();if(playingId==e.Id)StopAudio();_=ReconcileAcknowledgement(e);overlay?.Close();};local.Children.Add(ack);}
            p.Children.Add(local);
        }
        var card=new Border{Child=p,Padding=new Thickness(14),CornerRadius=new CornerRadius(10),Margin=new Thickness(0,0,0,10)};card.SetResourceReference(Border.BackgroundProperty,"Surface");return card;
    }
    async Task<bool> Answer(Event e,string kind,string? value){if(!connected||device==null||!events.TryGetValue(e.Id,out var current)||!Protocol.CanAnswer(current,device,now,prefs.Interactive)||(kind=="text"&&string.IsNullOrWhiteSpace(value))||!responseDrafts.TryBegin(e.Id))return false;bool accepted=false;try{await connection.Post("answer",value is null?new Dictionary<string,object>{{"event_id",e.Id},{"kind",kind}}:new Dictionary<string,object>{{"event_id",e.Id},{"kind",kind},{"value",value}},session?.Token??CancellationToken.None);accepted=true;Status.Text=Strings.Get("ui.response.recorded");return true;}catch{Status.Text=Strings.Get("ui.response.not.confirmed.synchronize.before.retrying");return false;}finally{responseDrafts.Finish(e.Id,accepted);Render();if(overlay?.Tag is string overlayId&&overlayId==e.Id&&events.TryGetValue(e.Id,out var displayed)&&Eligible(displayed))RefreshOverlayCard(displayed);}}
    void FlushPosition(){if(!positionSave.IsEnabled)return;positionSave.Stop();try{Save();}catch{Status.Text=Strings.Get("ui.local.actions.save.failed");}}
    void RefreshOverlayCard(Event current){
        if(overlay==null)return;
        var focus=System.Windows.Input.Keyboard.FocusedElement as TextBox;
        var restore=focus?.Tag is string tag&&tag==current.Id&&overlay.IsActive;
        var caret=focus?.CaretIndex??0;
        var card=Card(current,current.Interactive,true);
        overlay.Content=new ScrollViewer{Content=card,VerticalScrollBarVisibility=ScrollBarVisibility.Auto};
        overlayRevision=current.Revision;
        if(restore&&card.Child is StackPanel panel&&panel.Children.OfType<TextBox>().FirstOrDefault() is TextBox next&&next.Focus())next.CaretIndex=Math.Min(caret,next.Text.Length);
    }
    void ShowOverlay(Event e){
        overlay?.Close();var w=new Window{Title=Strings.Get("app"),Width=360,SizeToContent=SizeToContent.Height,Topmost=true,ShowInTaskbar=false,ShowActivated=false,WindowStyle=WindowStyle.ToolWindow,ResizeMode=ResizeMode.NoResize,Background=(Brush)FindResource("Panel"),Foreground=(Brush)FindResource("Ink"),Tag=e.Id};
        w.SetResourceReference(Window.BackgroundProperty,"Panel");w.SetResourceReference(Window.ForegroundProperty,"Ink");
        bool placed=false;
        void Capture(){var next=OverlayPlacement.Capture(w,prefs);if(next==prefs)return;prefs=next;positionSave.Stop();positionSave.Start();}
        w.Content=new ScrollViewer{Content=Card(e,e.Interactive,true),VerticalScrollBarVisibility=ScrollBarVisibility.Auto};
        w.SourceInitialized+=(_,_)=>OverlayPlacement.Prepare(w,prefs,e.Interactive);
        w.Loaded+=(_,_)=>{OverlayPlacement.Place(w,prefs);placed=true;Capture();};
        w.Closed+=(_,_)=>{FlushPosition();if(overlay==w)overlay=null;};w.LocationChanged+=(_,_)=>{if(placed&&w.IsLoaded)Capture();};
        overlay=w;overlayRevision=e.Revision;w.Show();
    }
    int AppearanceIndex()=>prefs.Appearance=="system"?0:prefs.Appearance=="light"?1:prefs.Appearance=="dark"?2:prefs.Dark?2:1;
    bool SystemDark(){try{return (int?)Registry.GetValue(@"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize","AppsUseLightTheme",1)==0;}catch{return false;}}
    void AppearanceChanged(object sender,SelectionChangedEventArgs e){if(!initialized)return;SettingsChanged(sender,e);}
    void SystemThemeChanged(object? sender,UserPreferenceChangedEventArgs e){if(prefs.Appearance=="system")Dispatcher.InvokeAsync(ApplyTheme);}
    void ApplyTheme(){var dark=Appearance.SelectedIndex==2||(Appearance.SelectedIndex==0&&SystemDark());Application.Current.Resources["Surface"]=new SolidColorBrush((Color)ColorConverter.ConvertFromString(dark?"#202124":"#F5F5F5"));Application.Current.Resources["Panel"]=new SolidColorBrush((Color)ColorConverter.ConvertFromString(dark?"#2C2D30":"#E5E5E5"));Application.Current.Resources["Ink"]=new SolidColorBrush((Color)ColorConverter.ConvertFromString(dark?"#F5F5F5":"#151515"));Application.Current.Resources["Muted"]=new SolidColorBrush((Color)ColorConverter.ConvertFromString(dark?"#B7B8BB":"#555555"));}
    void Save()=>Vault.Write("local-settings-v1.json",new LocalSettings(prefs,presets));
    void SnoozeClick(object sender,RoutedEventArgs e){StopAudio();prefs=prefs with{SnoozeUntil=now+1800000};Save();overlay?.Close();Status.Text=Strings.Get("ui.alerts.snoozed.for.30.minutes");}
    void ResumeClick(object sender,RoutedEventArgs e){prefs=prefs with{SnoozeUntil=0};Save();Status.Text=Strings.Get("ui.alerts.resumed");}
    void ResetPositionClick(object sender,RoutedEventArgs e){positionSave.Stop();prefs=prefs with{Left=null,Top=null,Monitor=null};Save();}
    void SetAutostart(bool enabled){using var key=Registry.CurrentUser.CreateSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run");if(enabled)key.SetValue("McpNotifier","\""+Environment.ProcessPath+"\"");else key.DeleteValue("McpNotifier",false);}
    async void SettingsChanged(object sender,RoutedEventArgs e){if(!initialized)return;if(!int.TryParse(QuietStart.Text,out var start)||start<0||start>23||!int.TryParse(QuietEnd.Text,out var end)||end<0||end>23||!int.TryParse(HistoryDays.Text,out var days)||days<0||days>30){Status.Text=Strings.Get("ui.enter.valid.quiet.hours.and.history.retention");return;}
        var auto=Autostart.IsChecked==true;try{if(auto!=prefs.Autostart)SetAutostart(auto);}catch{Status.Text=Strings.Get("ui.could.not.update.autostart");auto=prefs.Autostart;Autostart.IsChecked=auto;}
        prefs=prefs with{Mute=Mute.IsChecked==true,Dark=Appearance.SelectedIndex==2,Appearance=Appearance.SelectedIndex==0?"system":Appearance.SelectedIndex==1?"light":"dark",Interactive=Interactive.IsChecked==true,Overlay=OverlayEnabled.IsChecked==true,ClickThrough=ClickThrough.IsChecked==true,Quiet=Quiet.IsChecked==true,QuietStart=start,QuietEnd=end,HistoryDays=days,Autostart=auto,SuppressFullscreen=SuppressFullscreen.IsChecked==true,Hotkeys=Hotkeys.IsChecked==true};Save();ApplyTheme();ApplyHotkeys();if(prefs.Mute||!prefs.Interactive&&playingId!=null&&events.TryGetValue(playingId,out var soundEvent)&&soundEvent.Interactive)StopAudio();localHistory.Merge(Array.Empty<Event>(),now,days);Vault.WritePrivate("history.bin",localHistory);Render();if(!prefs.Overlay)overlay?.Close();if(device!=null&&!ReceptionMatches(device)){nextReceptionSync=0;await SyncReception();}}
    void FilterChanged(object sender,TextChangedEventArgs e)=>Render();
    void ClearClick(object sender,RoutedEventArgs e){localHistory.Clear(now);Vault.WritePrivate("history.bin",localHistory);Render();}
    void TestClick(object sender,RoutedEventArgs e)=>ShowOverlay(new Event("local","notification","Test notification","This is a local preview.",1,now,now+300000,"pending",new Receipt("queued",now)));
    Preset Applied(Event e)=>PresetPolicy.Choose(presets,prefs.FixedPreset,prefs.PresetMode,e.PresetId,e.Status,prefs.FallbackPreset);
    void StopAudio(){audio.Stop();playingId=null;}
    void StopSoundClick(object sender,RoutedEventArgs e)=>StopAudio();
    void ApplyHotkeys(){integration?.Dispose();integration=null;if(prefs.Hotkeys&&new System.Windows.Interop.WindowInteropHelper(this).Handle!=IntPtr.Zero){integration=new DesktopIntegration(this,()=>{Show();Activate();},StopAudio);if(!integration.Registered)Status.Text=Strings.Get("ui.one.or.more.hotkeys.are.unavailable");}}
    void RenderPresets(){
        PresetList.Children.Clear();
        foreach(var p in presets.ToArray()){
            var row=new WrapPanel();row.Children.Add(new TextBlock{Text=p.Name,Width=150,VerticalAlignment=VerticalAlignment.Center});
            void Add(string name,Action action){var b=new Button{Content=name};b.Click+=(_,_)=>action();row.Children.Add(b);}
            Add("Edit",()=>EditPreset(p));Add("Copy",()=>{if(presets.Count<128){presets.Add(p.Duplicate());SavePresets();}});
            Add("Delete",()=>{if(MessageBox.Show("Delete "+p.Name+"?","MCP Notifier",MessageBoxButton.OKCancel)==MessageBoxResult.OK){presets.Remove(p);SavePresets();}});
            Add("Up",()=>{var i=presets.IndexOf(p);if(i>0){presets.RemoveAt(i);presets.Insert(i-1,p);SavePresets();}});
            Add("Down",()=>{var i=presets.IndexOf(p);if(i<presets.Count-1){presets.RemoveAt(i);presets.Insert(i+1,p);SavePresets();}});
            Add("Preview",()=>{if(!prefs.Mute){StopAudio();audio.Play(p,now+30000);}});
            PresetList.Children.Add(row);
        }
        FixedPreset.ItemsSource=presets.ToArray();FallbackPreset.ItemsSource=presets.ToArray();FixedPreset.SelectedValue=prefs.FixedPreset;FallbackPreset.SelectedValue=prefs.FallbackPreset;
        PresetMode.SelectedIndex=prefs.PresetMode=="fixed"?2:prefs.PresetMode=="status"?1:0;
    }
    void NewPresetClick(object sender,RoutedEventArgs e){if(presets.Count<128)EditPreset(new Preset(Guid.NewGuid().ToString(),"New preset","",Array.Empty<string>()));}
    void EditPreset(Preset p){var editor=new PresetEditor(p,this);if(editor.ShowDialog()==true&&editor.Result is Preset result){var i=presets.FindIndex(x=>x.Id==result.Id);if(i>=0)presets[i]=result;else presets.Add(result);SavePresets();}}
    void SavePresets(){Save();RenderPresets();_=SyncPresets();}
    string[] DesiredReception()=>prefs.Interactive?new[]{"notification","confirmation","choice","text"}:new[]{"notification"};
    bool ReceptionMatches(Device d)=>d.ReceptionEnabled&&d.LocalTypes!=null&&DesiredReception().ToHashSet().SetEquals(d.LocalTypes);
    async Task SyncReception(){
        if(!connected||device==null||receptionSyncInFlight||nextReceptionSync>now)return;
        receptionSyncInFlight=true;nextReceptionSync=now+5000;var ct=Token;
        try{await connection.Post("reception",new{enabled=true,types=DesiredReception()},ct);}
        catch{if(!ct.IsCancellationRequested)Status.Text=Strings.Get("ui.subscription.update.pending.local.preference.applied");}
        finally{receptionSyncInFlight=false;}
    }
    async Task SyncPresets(){if(Vault.Token()==null)return;try{await connection.Post("presets",new{presets=presets.Select(p=>new{id=p.Id,name=p.Name,description=p.Description,tags=p.Tags}).ToArray()},Token);}catch{catalogSynced=false;Status.Text=Strings.Get("ui.preset.catalog.sync.pending");}}
    void ApplyRoutingClick(object sender,RoutedEventArgs e){prefs=prefs with{PresetMode=PresetMode.SelectedIndex==2?"fixed":PresetMode.SelectedIndex==1?"status":"agent",FixedPreset=FixedPreset.SelectedValue as string??"info",FallbackPreset=FallbackPreset.SelectedValue as string??"info"};Save();}
    async void ExportLocalClick(object sender,RoutedEventArgs e){
        var dialog=new SaveFileDialog{FileName="notifier-presets.zip",Filter="ZIP archive|*.zip"};
        if(dialog.ShowDialog()!=true)return;
        try{var p=prefs;var copy=presets.ToArray();await Task.Run(()=>PortableBackup.Export(dialog.FileName,p,copy));Status.Text=Strings.Get("ui.local.preset.backup.exported");}
        catch{Status.Text=Strings.Get("ui.local.backup.export.failed");}
    }
    async void ImportLocalClick(object sender,RoutedEventArgs e){
        var dialog=new OpenFileDialog{Filter="ZIP archive|*.zip"};
        if(dialog.ShowDialog()!=true)return;
        try{
            using var preview=await Task.Run(()=>PortableBackup.Inspect(dialog.FileName));
            var choice=MessageBox.Show("Import "+preview.Manifest.Presets.Length+" presets and portable preferences? Yes: merge; No: replace; Cancel: no change. Credentials, server identity, history and interactive opt-in are excluded.","Local backup preview",MessageBoxButton.YesNoCancel,MessageBoxImage.Question);
            if(choice==MessageBoxResult.Cancel)return;
            StopAudio();
            // The one atomic local-settings record commits both the imported
            // preferences and preset references before any old audio is removed.
            var result=PortableBackup.Apply(preview,choice==MessageBoxResult.No,prefs,presets,s=>Vault.Write("local-settings-v1.json",s));
            prefs=result.Preferences;presets=result.Presets;
            initialized=false;
            try{Mute.IsChecked=prefs.Mute;Appearance.SelectedIndex=AppearanceIndex();Quiet.IsChecked=prefs.Quiet;QuietStart.Text=prefs.QuietStart.ToString();QuietEnd.Text=prefs.QuietEnd.ToString();HistoryDays.Text=prefs.HistoryDays.ToString();OverlayEnabled.IsChecked=prefs.Overlay;ClickThrough.IsChecked=prefs.ClickThrough;SuppressFullscreen.IsChecked=prefs.SuppressFullscreen;}finally{initialized=true;}
            ApplyTheme();RenderPresets();Render();_=SyncPresets();Status.Text=Strings.Get("ui.local.backup.imported");
        }catch{Status.Text=Strings.Get("ui.local.backup.invalid.or.import.failed");}
    }
    CancellationToken Token=>session?.Token??CancellationToken.None;
    async void RefreshManagementClick(object sender,RoutedEventArgs e)=>await RefreshManagement();
    async Task RefreshManagement(){
        if(device?.Admin!=true)return;
        try{
            var cfg=await connection.Manage("config",new{},false,Token);
            configRevision=cfg.GetProperty("revision").GetInt64();Management.Children.Clear();
            Management.Children.Add(new TextBlock{Text=Strings.Get("ui.presence.profiles"),FontSize=17,FontWeight=FontWeights.SemiBold});
            var active=cfg.GetProperty("active_profile").GetString();
            var names=cfg.GetProperty("devices").EnumerateArray().ToDictionary(d=>d.GetProperty("id").GetString()!,d=>d.GetProperty("name").GetString()!);
            foreach(var p in cfg.GetProperty("profiles").EnumerateArray()){
                var id=p.GetProperty("id").GetString();var name=p.GetProperty("name").GetString();
                var row=new WrapPanel();var button=new Button{Content=name+(id==active?" · "+Strings.Get("admin.active"):""),IsEnabled=id!=active};
                button.Click+=async(_,_)=>await ManageChange("activate",new{profile_id=id,revision=configRevision},Strings.Format("admin.activate.confirm",new Dictionary<string,string>{{"name",name!}}));row.Children.Add(button);
                var edit=new Button{Content=Strings.Get("ui.edit")};edit.Click+=async(_,_)=>await EditRouting("profile",cfg,p);row.Children.Add(edit);
                var del=new Button{Content=Strings.Get("ui.delete"),IsEnabled=id!=active};del.Click+=async(_,_)=>await ManageChange("profile",new{id,delete=true,revision=configRevision},Strings.Format("admin.delete.confirm",new Dictionary<string,string>{{"name",name!}}));row.Children.Add(del);Management.Children.Add(row);
                if(p.TryGetProperty("eligible_by_type",out var routes)){Management.Children.Add(new TextBlock{Text=Strings.Get("admin.routing.preview"),FontWeight=FontWeights.SemiBold});foreach(var route in routes.EnumerateObject()){var labels=route.Value.EnumerateArray().Select(x=>x.GetString()!).Where(names.ContainsKey).Select(key=>names[key]);var label=string.Join(", ",labels);Management.Children.Add(new TextBlock{Text=Strings.Get("event."+route.Name)+": "+(label.Length==0?Strings.Get("admin.none"):label),TextWrapping=TextWrapping.Wrap});}}
            }
            var addProfile=new Button{Content=Strings.Get("ui.new.profile")};addProfile.Click+=async(_,_)=>await EditRouting("profile",cfg,null);Management.Children.Add(addProfile);
            Management.Children.Add(new TextBlock{Text=Strings.Get("ui.groups"),FontSize=17,FontWeight=FontWeights.SemiBold,Margin=new Thickness(0,12,0,0)});
            foreach(var g in cfg.GetProperty("groups").EnumerateArray()){
                var id=g.GetProperty("id").GetString();var name=g.GetProperty("name").GetString();var row=new WrapPanel();var groupHeading=new StackPanel{Width=150};groupHeading.Children.Add(new TextBlock{Text=name,TextWrapping=TextWrapping.Wrap});if(g.TryGetProperty("paused_until",out var groupPause)){var groupUntil=groupPause.GetInt64();if(groupUntil==-1||groupUntil>now)groupHeading.Children.Add(new TextBlock{Text=Strings.Format("admin.paused",new Dictionary<string,string>{{"until",groupUntil==-1?Strings.Get("admin.indefinite"):DateTimeOffset.FromUnixTimeMilliseconds(groupUntil).ToLocalTime().ToString("g")}}),TextWrapping=TextWrapping.Wrap});}row.Children.Add(groupHeading);
                var edit=new Button{Content=Strings.Get("ui.edit")};edit.Click+=async(_,_)=>await EditRouting("group",cfg,g);row.Children.Add(edit);
                var del=new Button{Content=Strings.Get("ui.delete")};del.Click+=async(_,_)=>await ManageChange("group",new{id,delete=true,revision=configRevision},Strings.Format("admin.delete.confirm",new Dictionary<string,string>{{"name",name!}}));row.Children.Add(del);
                var pause=new Button{Content=Strings.Get("admin.pause")};pause.Click+=async(_,_)=>await PauseTarget("group_id",id!,name!);row.Children.Add(pause);
                var resume=new Button{Content=Strings.Get("ui.restore")};resume.Click+=async(_,_)=>await ManageChange("pause",new{group_id=id,seconds=0,revision=configRevision},Strings.Format("admin.restore.confirm",new Dictionary<string,string>{{"name",name!}}));row.Children.Add(resume);Management.Children.Add(row);
            }
            var addGroup=new Button{Content=Strings.Get("ui.new.group")};addGroup.Click+=async(_,_)=>await EditRouting("group",cfg,null);Management.Children.Add(addGroup);
            Management.Children.Add(new TextBlock{Text=Strings.Get("devices"),FontSize=17,FontWeight=FontWeights.SemiBold,Margin=new Thickness(0,12,0,0)});
            foreach(var d in cfg.GetProperty("devices").EnumerateArray()){
                var id=d.GetProperty("id").GetString();var name=d.GetProperty("name").GetString();var until=d.GetProperty("paused_until").GetInt64();
                var row=new WrapPanel();var heading=new StackPanel{Width=200};heading.Children.Add(new TextBlock{Text=name,TextWrapping=TextWrapping.Wrap});
                if(until==-1||until>now)heading.Children.Add(new TextBlock{Text=Strings.Format("admin.paused",new Dictionary<string,string>{{"until",until==-1?Strings.Get("admin.indefinite"):DateTimeOffset.FromUnixTimeMilliseconds(until).ToLocalTime().ToString("g")}}),TextWrapping=TextWrapping.Wrap});
                var enabled=!d.TryGetProperty("reception_enabled",out var localEnabled)||localEnabled.GetBoolean();
                heading.Children.Add(new TextBlock{Text=Strings.Format("admin.local.reception",new Dictionary<string,string>{{"state",Strings.Get(enabled?"admin.enabled":"admin.disabled")}}),TextWrapping=TextWrapping.Wrap});
                var types=d.GetProperty("types").EnumerateArray().Select(x=>x.GetString()!).ToArray();
                var effective=d.TryGetProperty("effective_types",out var effectiveTypes)?effectiveTypes.EnumerateArray().Select(x=>x.GetString()!).ToArray():types;
                heading.Children.Add(new TextBlock{Text=Strings.Format("admin.effective.types",new Dictionary<string,string>{{"types",effective.Length==0?Strings.Get("admin.none"):string.Join(", ",effective)}}),TextWrapping=TextWrapping.Wrap});row.Children.Add(heading);
                var subscriptions=new Button{Content=Strings.Get("admin.subscriptions")};subscriptions.Click+=async(_,_)=>{var editor=new CentralSubscriptionDialog(this,name!,types);if(editor.ShowDialog()==true)await ManageChange("device_subscriptions",new{device_id=id,types=editor.Types,revision=configRevision},Strings.Format("admin.subscriptions.confirm",new Dictionary<string,string>{{"name",name!}}));};row.Children.Add(subscriptions);
                var pause=new Button{Content=Strings.Get("admin.pause")};pause.Click+=async(_,_)=>await PauseTarget("device_id",id!,name!);row.Children.Add(pause);
                var rename=new Button{Content=Strings.Get("admin.rename")};rename.Click+=async(_,_)=>await RenameTarget(id!,name!);row.Children.Add(rename);
                var revoke=new Button{Content=Strings.Get("admin.revoke")};revoke.Click+=async(_,_)=>await ManageChange("revoke",new{device_id=id,revision=configRevision},Strings.Format("admin.revoke.confirm",new Dictionary<string,string>{{"name",name!}}));row.Children.Add(revoke);
                var resume=new Button{Content=Strings.Get("ui.restore")};resume.Click+=async(_,_)=>await ManageChange("pause",new{device_id=id,seconds=0,revision=configRevision},Strings.Format("admin.restore.confirm",new Dictionary<string,string>{{"name",name!}}));row.Children.Add(resume);
                Management.Children.Add(row);
            }
        }catch{Status.Text=Strings.Get("ui.could.not.load.central.configuration");}
    }
    async Task PauseTarget(string field,string id,string name){
        var dialog=new AdminValueDialog(this,Strings.Get("admin.pause"),Strings.Get("admin.minutes"),"30",5,true,x=>int.TryParse(x,out var n)&&n>=1&&n<=10080,Strings.Get("admin.duration.invalid"));
        if(dialog.ShowDialog()!=true)return;
        int? seconds=dialog.Indefinite?null:int.Parse(dialog.Value)*60;
        var args=new Dictionary<string,object?>{{field,id},{"seconds",seconds},{"revision",configRevision}};
        await ManageChange("pause",args,Strings.Format(dialog.Indefinite?"admin.pause.indefinite.confirm":"admin.pause.confirm",new Dictionary<string,string>{{"name",name}}));
    }
    async Task RenameTarget(string id,string name){
        var dialog=new AdminValueDialog(this,Strings.Get("admin.rename"),Strings.Get("name"),name,100,false,x=>!string.IsNullOrWhiteSpace(x)&&x.Trim().Length<=100,Strings.Get("admin.name.invalid"));
        if(dialog.ShowDialog()!=true)return;
        await ManageChange("rename",new{device_id=id,name=dialog.Value,revision=configRevision},Strings.Format("admin.rename.confirm",new Dictionary<string,string>{{"name",name},{"new",dialog.Value}}));
    }
    async Task EditRouting(string kind,JsonElement cfg,JsonElement? item){if(device?.Admin!=true)return;var editor=new RoutingEditor(this,kind,cfg,item);if(editor.ShowDialog()==true&&editor.Result!=null)await ManageChange(kind,editor.Result,Strings.Get(kind=="profile"?"admin.save.profile":"admin.save.group"));}
    async Task ManageChange(string op,object args,string prompt){
        if(MessageBox.Show(prompt,"MCP Notifier",MessageBoxButton.OKCancel,MessageBoxImage.Question)!=MessageBoxResult.OK)return;
        try{await connection.Manage(op,args,true,Token);await RefreshManagement();}catch{Status.Text=Strings.Get("ui.configuration.changed.or.operation.denied.refresh.and.retry");}
    }
    async void ExportClick(object sender,RoutedEventArgs e){
        if(device?.Admin!=true)return;
        try{var data=await connection.Manage("export",new{},false,Token);var dialog=new SaveFileDialog{FileName="notifier-config.json",Filter="JSON|*.json"};if(dialog.ShowDialog()==true)File.WriteAllText(dialog.FileName,JsonSerializer.Serialize(data,new JsonSerializerOptions{WriteIndented=true}));}
        catch{Status.Text=Strings.Get("ui.backup.export.failed");}
    }
    async void ImportClick(object sender,RoutedEventArgs e){
        if(device?.Admin!=true)return;
        try{var dialog=new OpenFileDialog{Filter="JSON|*.json"};if(dialog.ShowDialog()!=true)return;if(new FileInfo(dialog.FileName).Length>65536)throw new IOException();
            using var document=JsonDocument.Parse(File.ReadAllText(dialog.FileName));var backup=document.RootElement.Clone();
            var choice=MessageBox.Show(Strings.Get("admin.choose.mode"),Strings.Get("admin.preview.backup"),MessageBoxButton.YesNoCancel,MessageBoxImage.Question);
            if(choice==MessageBoxResult.Cancel)return;
            var mode=choice==MessageBoxResult.Yes?"merge":"replace";var rev=configRevision;
            var preview=await connection.Manage("import",new{backup,mode,preview=true,revision=rev},true,Token);
            var missing=string.Join(", ",preview.GetProperty("unresolved").EnumerateArray().Select(x=>x.GetString()));
            var prompt=Strings.Format("admin.import.preview",new Dictionary<string,string>{{"mode",mode},{"groups",preview.GetProperty("group_count").ToString()},{"profiles",preview.GetProperty("profile_count").ToString()},{"subscriptions",preview.GetProperty("subscription_count").ToString()},{"unresolved",missing.Length==0?Strings.Get("admin.none"):missing}});
            await ManageChange("import",new{backup,mode,preview=false,revision=rev},prompt);
        }catch{Status.Text=Strings.Get("ui.backup.validation.failed");}
    }
    protected override void OnClosing(CancelEventArgs e){if(!quitting){e.Cancel=true;Hide();}base.OnClosing(e);}
    void Quit(){quitting=true;SystemEvents.UserPreferenceChanged-=SystemThemeChanged;integration?.Dispose();audio.Dispose();timer.Stop();session?.Cancel();overlay?.Close();FlushPosition();tray.Visible=false;tray.Dispose();connection.Dispose();Application.Current.Shutdown();}
}
