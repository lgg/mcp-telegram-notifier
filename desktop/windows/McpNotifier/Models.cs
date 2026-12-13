using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace McpNotifier;
public sealed record Choice(string Id,string Label);
public sealed record Receipt(string State,long At);
public sealed record Event(string Id,string Type,string Title,string Body,int Revision,long CreatedAt,long ExpiresAt,string State,Receipt Receipt,
    string? Source=null,string? Project=null,string? Task=null,string? Context=null,string? Action=null,string? Risk=null,string? ResourceUrl=null,string? ChatUrl=null,
    string? Status=null,string? PresetId=null,int? Progress=null,Choice[]? Choices=null,long? ReminderAt=null,long? ObservedAt=null,string? AppliedPresetName=null) {
    public bool Active(long now)=>State=="pending"&&ExpiresAt>now;
    public bool Interactive=>Type!="notification";
}
public sealed record Device(string Id,string Name,string Platform,string[] Types,long PausedUntil,bool Admin=false,bool ReceptionEnabled=true,string[]? LocalTypes=null,string[]? EffectiveTypes=null){
    public bool Accepts(string type)=>ReceptionEnabled&&(EffectiveTypes??Types).Contains(type);
}
public sealed record Snapshot(int ProtocolVersion,long ServerTime,Device Device,Event[] Events);
public sealed record PairResult(int ProtocolVersion,Device Device,string Token);
public sealed record Preferences(string Server="",string Name="Windows",bool Mute=false,bool Dark=true,bool Interactive=false,double? Left=null,double? Top=null,bool Overlay=true,bool ClickThrough=false,bool Quiet=false,int QuietStart=22,int QuietEnd=7,int HistoryDays=2,long SnoozeUntil=0,bool Autostart=false,string? Monitor=null,string PresetMode="agent",string FixedPreset="info",string FallbackPreset="info",bool SuppressFullscreen=true,bool Hotkeys=false,string Appearance="legacy");
public static class Protocol {
    public static readonly JsonSerializerOptions Json=new(){PropertyNamingPolicy=JsonNamingPolicy.SnakeCaseLower,PropertyNameCaseInsensitive=true};
    public static Uri Server(string s) {
        if(!Uri.TryCreate(s,UriKind.Absolute,out var u)||u.Scheme!="https"||!string.IsNullOrEmpty(u.UserInfo)||u.AbsolutePath!="/"||!string.IsNullOrEmpty(u.Query)||!string.IsNullOrEmpty(u.Fragment))throw new ArgumentException("Enter an HTTPS origin without a path.");
        return u;
    }
    public static Uri? Link(string? s)=>Uri.TryCreate(s,UriKind.Absolute,out var u)&&(u.Scheme is "http" or "https")&&string.IsNullOrEmpty(u.UserInfo)?u:null;
    public static bool QuietAt(int hour,int start,int end)=>start!=end&&(start<end?hour>=start&&hour<end:hour>=start||hour<end);
    public static bool CanAnswer(Event e,Device d,long now,bool interactive)=>e.Interactive&&e.Active(now)&&e.Receipt.State!="suppressed"&&d.Accepts(e.Type)&&interactive;
    public static bool CanPresent(Event e,Device d,long now,bool interactive)=>e.Active(now)&&e.Receipt.State!="suppressed"&&e.Receipt.State!="acknowledged"&&d.Accepts(e.Type)&&d.PausedUntil!=-1&&d.PausedUntil<=now&&(!e.Interactive||interactive);
    public static bool CanReminder(Event e,Device d,long now,bool seen)=>!seen&&e.Interactive&&e.ReminderAt is long at&&at<=now&&e.Active(now)&&e.Receipt.State!="suppressed"&&d.Accepts(e.Type)&&d.PausedUntil!=-1&&d.PausedUntil<=now;
    public static bool CanAlert(Event e,Device d,long now,bool seen)=>!seen&&e.Active(now)&&d.Accepts(e.Type)&&d.PausedUntil!=-1&&d.PausedUntil<=now&&e.Receipt.State=="queued";
}
