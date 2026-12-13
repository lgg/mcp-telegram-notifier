using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Windows;
using System.Windows.Controls;

namespace McpNotifier;
internal sealed class RoutingEditor:Window {
    public Dictionary<string,object>? Result{get;private set;}
    public RoutingEditor(Window owner,string kind,JsonElement cfg,JsonElement? item){
        Owner=owner;SetResourceReference(Window.BackgroundProperty,"Surface");SetResourceReference(Window.ForegroundProperty,"Ink");Title=Strings.Get(kind=="profile"?"admin.edit.profile":"admin.edit.group");Width=480;Height=600;WindowStartupLocation=WindowStartupLocation.CenterOwner;
        var panel=new StackPanel{Margin=new Thickness(20)};Content=new ScrollViewer{Content=panel,VerticalScrollBarVisibility=ScrollBarVisibility.Auto};
        var profile=kind=="profile";
        string[] Existing(string key)=>item is JsonElement value&&value.TryGetProperty(key,out var arr)?arr.EnumerateArray().Select(x=>x.GetString()??"").ToArray():Array.Empty<string>();
        var title=new TextBox{Text=item is JsonElement e?e.GetProperty("name").GetString():"",MaxLength=100,Margin=new Thickness(0,4,0,12)};
        panel.Children.Add(new TextBlock{Text=Strings.Get("ui.name")});panel.Children.Add(title);
        List<(string,CheckBox)> Options(string heading,string field,IEnumerable<(string id,string name)> options){
            panel.Children.Add(new TextBlock{Text=heading,FontWeight=FontWeights.SemiBold,Margin=new Thickness(0,10,0,4)});
            var selected=Existing(field);var list=new List<(string,CheckBox)>();
            foreach(var (id,name) in options){var box=new CheckBox{Content=name,IsChecked=selected.Contains(id),Margin=new Thickness(0,4,0,4)};panel.Children.Add(box);list.Add((id,box));}
            return list;
        }
        var devices=Options(Strings.Get("devices"),"device_ids",cfg.GetProperty("devices").EnumerateArray().Select(x=>(x.GetProperty("id").GetString()!,x.GetProperty("name").GetString()!)));
        var groups=profile?Options(Strings.Get("ui.groups"),"group_ids",cfg.GetProperty("groups").EnumerateArray().Select(x=>(x.GetProperty("id").GetString()!,x.GetProperty("name").GetString()!))):new();
        var types=profile?Options(Strings.Get("admin.event.types"),"types",new[]{"notification","confirmation","choice","text"}.Select(x=>(x,Strings.Get("event."+x)))):new();
        if(profile&&item==null)foreach(var (_,box) in types)box.IsChecked=true;
        var save=new Button{Content=Strings.Get("ui.save"),IsDefault=true,Margin=new Thickness(0,16,0,0)};panel.Children.Add(save);
        var error=new TextBlock();panel.Children.Add(error);
        save.Click+=(_,_)=>{
            if(string.IsNullOrWhiteSpace(title.Text)){error.Text=Strings.Get("ui.a.name.is.required");return;}
            string[] Selected(List<(string,CheckBox)> list)=>list.Where(x=>x.Item2.IsChecked==true).Select(x=>x.Item1).ToArray();
            var result=new Dictionary<string,object>{{"name",title.Text.Trim()},{"device_ids",Selected(devices)},{"revision",cfg.GetProperty("revision").GetInt64()}};
            if(item is JsonElement prior)result["id"]=prior.GetProperty("id").GetString()!;
            if(profile){result["group_ids"]=Selected(groups);result["types"]=Selected(types);}
            Result=result;DialogResult=true;
        };
    }
}
