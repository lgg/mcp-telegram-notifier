using System;
using System.Collections.Generic;
using System.Linq;
using System.Windows;
using System.Windows.Controls;

namespace McpNotifier;
internal sealed class CentralSubscriptionDialog:Window{
    public string[] Types{get;private set;}=Array.Empty<string>();
    public CentralSubscriptionDialog(Window owner,string device,IEnumerable<string> types){
        Owner=owner;SetResourceReference(Window.BackgroundProperty,"Surface");SetResourceReference(Window.ForegroundProperty,"Ink");Title=Strings.Get("admin.subscriptions");Width=420;SizeToContent=SizeToContent.Height;WindowStartupLocation=WindowStartupLocation.CenterOwner;ResizeMode=ResizeMode.NoResize;
        var panel=new StackPanel{Margin=new Thickness(20)};Content=panel;
        panel.Children.Add(new TextBlock{Text=device,FontWeight=FontWeights.SemiBold});
        panel.Children.Add(new TextBlock{Text=Strings.Get("admin.subscriptions.help"),TextWrapping=TextWrapping.Wrap,Margin=new Thickness(0,8,0,8)});
        var choices=new Dictionary<string,CheckBox>();
        foreach(var type in new[]{"notification","confirmation","choice","text"}){
            var box=new CheckBox{Content=Strings.Get("event."+type),IsChecked=types.Contains(type),Margin=new Thickness(0,6,0,6)};
            choices[type]=box;panel.Children.Add(box);
        }
        var buttons=new WrapPanel{HorizontalAlignment=HorizontalAlignment.Right};
        var apply=new Button{Content=Strings.Get("ui.confirm"),IsDefault=true};apply.Click+=(_,_)=>{Types=choices.Where(x=>x.Value.IsChecked==true).Select(x=>x.Key).ToArray();DialogResult=true;};
        buttons.Children.Add(apply);buttons.Children.Add(new Button{Content=Strings.Get("ui.cancel"),IsCancel=true});panel.Children.Add(buttons);
    }
}
