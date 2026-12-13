using System;
using System.Windows;
using System.Windows.Controls;

namespace McpNotifier;
internal sealed class AdminValueDialog:Window{
    public string Value{get;private set;}="";
    public bool Indefinite{get;private set;}
    public AdminValueDialog(Window owner,string title,string label,string initial,int maxLength,bool allowIndefinite,Func<string,bool> valid,string invalid){
        Owner=owner;SetResourceReference(Window.BackgroundProperty,"Surface");SetResourceReference(Window.ForegroundProperty,"Ink");Title=title;Width=420;SizeToContent=SizeToContent.Height;WindowStartupLocation=WindowStartupLocation.CenterOwner;ResizeMode=ResizeMode.NoResize;
        var panel=new StackPanel{Margin=new Thickness(20)};Content=panel;
        panel.Children.Add(new TextBlock{Text=label});
        var input=new TextBox{Text=initial,MaxLength=maxLength,Margin=new Thickness(0,8,0,12)};panel.Children.Add(input);
        var error=new TextBlock{TextWrapping=TextWrapping.Wrap};panel.Children.Add(error);
        var row=new WrapPanel{HorizontalAlignment=HorizontalAlignment.Right};panel.Children.Add(row);
        var apply=new Button{Content=Strings.Get("ui.confirm"),IsDefault=true};row.Children.Add(apply);
        apply.Click+=(_,_)=>{if(!valid(input.Text)){error.Text=invalid;return;}Value=input.Text.Trim();DialogResult=true;};
        if(allowIndefinite){var indefinitely=new Button{Content=Strings.Get("admin.indefinite")};indefinitely.Click+=(_,_)=>{Indefinite=true;DialogResult=true;};row.Children.Add(indefinitely);}
        row.Children.Add(new Button{Content=Strings.Get("ui.cancel"),IsCancel=true});
        Loaded+=(_,_)=>{input.Focus();input.SelectAll();};
    }
}
