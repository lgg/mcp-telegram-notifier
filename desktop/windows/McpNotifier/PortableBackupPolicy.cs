using System;
using System.IO;
using System.Text.RegularExpressions;

namespace McpNotifier;
public sealed record PortablePreferences(bool Mute,bool Dark,bool Quiet,int QuietStart,int QuietEnd,int HistoryDays,bool Overlay,bool ClickThrough,bool SuppressFullscreen,string PresetMode,string FixedPreset,string FallbackPreset,string Appearance="legacy"){
    public static PortablePreferences From(Preferences p)=>new(p.Mute,p.Dark,p.Quiet,p.QuietStart,p.QuietEnd,p.HistoryDays,p.Overlay,p.ClickThrough,p.SuppressFullscreen,p.PresetMode,p.FixedPreset,p.FallbackPreset,p.Appearance);
    public bool Valid()=>QuietStart is >=0 and <=23&&QuietEnd is >=0 and <=23&&HistoryDays is >=0 and <=30&&(PresetMode is "agent" or "status" or "fixed")&&FixedPreset!=null&&FixedPreset.Length<=128&&FallbackPreset!=null&&FallbackPreset.Length<=128&&(Appearance is "legacy" or "system" or "light" or "dark");
    public Preferences Apply(Preferences p)=>Valid()?p with{Mute=Mute,Dark=Dark,Quiet=Quiet,QuietStart=QuietStart,QuietEnd=QuietEnd,HistoryDays=HistoryDays,Overlay=Overlay,ClickThrough=ClickThrough,SuppressFullscreen=SuppressFullscreen,PresetMode=PresetMode,FixedPreset=FixedPreset,FallbackPreset=FallbackPreset,Appearance=Appearance}:throw new InvalidDataException("Invalid portable preferences.");
}
public static class PortableBackupPolicy {
    public const long MaxAudio=32L*1024*1024,MaxTotal=96L*1024*1024,MaxManifest=512L*1024;
    public const int MaxEntries=129;
    static readonly Regex AudioEntry=new(@"^audio/[a-f0-9]{32}\.(wav|mp3|m4a|wma|aac|flac)$",RegexOptions.CultureInvariant);
    public static bool ValidEntry(string name)=>name=="manifest.json"||AudioEntry.IsMatch(name);
    public static bool IsAudioEntry(string name)=>AudioEntry.IsMatch(name);
}
