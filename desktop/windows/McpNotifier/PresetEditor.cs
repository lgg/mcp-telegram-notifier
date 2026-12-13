using System;
using System.Linq;
using System.Windows;
using System.Windows.Controls;
using Microsoft.Win32;

namespace McpNotifier;
internal sealed class PresetEditor:Window {
    public Preset? Result{get;private set;}
    public PresetEditor(Preset p,Window owner){
        Owner=owner;SetResourceReference(Window.BackgroundProperty,"Surface");SetResourceReference(Window.ForegroundProperty,"Ink");Title=Strings.Get("ui.edit.preset");Width=480;Height=620;WindowStartupLocation=WindowStartupLocation.CenterOwner;
        var panel=new StackPanel{Margin=new Thickness(20)};Content=new ScrollViewer{Content=panel,VerticalScrollBarVisibility=ScrollBarVisibility.Auto};
        TextBox Field(string label,string value){panel.Children.Add(new TextBlock{Text=label,Margin=new Thickness(0,8,0,3)});var t=new TextBox{Text=value};panel.Children.Add(t);return t;}
        var name=Field(Strings.Get("ui.name"),p.Name);var desc=Field(Strings.Get("ui.ai.description"),p.Description);var tags=Field(Strings.Get("ui.semantic.tags"),string.Join(",",p.Tags));
        var sound=new ComboBox{ItemsSource=new[]{"off","system","custom"},SelectedItem=p.Sound,Margin=new Thickness(0,8,0,4)};panel.Children.Add(sound);
        var path=Field(Strings.Get("ui.local.audio.file"),p.AudioFile??"");path.IsReadOnly=true;
        var pick=new Button{Content=Strings.Get("ui.choose.local.audio")};pick.Click+=(_,_)=>{var d=new OpenFileDialog{Filter="Audio|*.wav;*.mp3;*.m4a;*.wma;*.aac;*.flac"};if(d.ShowDialog()==true)path.Text=d.FileName;};panel.Children.Add(pick);
        var start=Field(Strings.Get("ui.start.ms"),p.StartMs.ToString());var duration=Field(Strings.Get("ui.duration.ms"),p.DurationMs.ToString());var volume=Field(Strings.Get("ui.volume.range"),p.Volume.ToString());
        var ttlMode=new ComboBox{ItemsSource=new[]{"inherit","fixed","agent"},SelectedItem=p.TtlMode,Margin=new Thickness(0,8,0,4)};panel.Children.Add(new TextBlock{Text=Strings.Get("ui.ttl.policy")});panel.Children.Add(ttlMode);
        var ttl=Field(Strings.Get("ui.fixed.ttl.seconds"),p.TtlSeconds.ToString());var body=new CheckBox{Content=Strings.Get("ui.show.body.in.informational.overlay"),IsChecked=p.ShowBody,Margin=new Thickness(0,8,0,4)};panel.Children.Add(body);
        var error=new TextBlock();panel.Children.Add(error);var save=new Button{Content=Strings.Get("ui.save"),IsDefault=true};panel.Children.Add(save);
        save.Click+=(_,_)=>{
            if(!int.TryParse(start.Text,out var s)||!int.TryParse(duration.Text,out var n)||!int.TryParse(volume.Text,out var v)||!int.TryParse(ttl.Text,out var seconds)){error.Text=Strings.Get("ui.enter.valid.numbers");return;}
            var candidate=p with{Name=name.Text.Trim(),Description=desc.Text,Tags=tags.Text.Split(',').Select(t=>t.Trim()).Where(t=>t.Length>0).ToArray(),Sound=(string)sound.SelectedItem,AudioFile=path.Text,StartMs=s,DurationMs=n,Volume=v,ShowBody=body.IsChecked==true,TtlMode=(string)ttlMode.SelectedItem,TtlSeconds=seconds};
            if(!candidate.Valid()){error.Text=Strings.Get("ui.invalid.preset.settings");return;}Result=candidate;DialogResult=true;
        };
    }
}
