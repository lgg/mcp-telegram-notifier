using System;
using System.Linq;
using System.Collections.Generic;

namespace McpNotifier;
public sealed record Preset(string Id,string Name,string Description,string[] Tags,string Sound="system",string? AudioFile=null,int StartMs=0,int DurationMs=3000,int Volume=100,bool ShowBody=true,int TtlSeconds=300,string TtlMode="inherit"){
    public bool Valid()=>!string.IsNullOrWhiteSpace(Id)&&Id.Length<=128&&!string.IsNullOrWhiteSpace(Name)&&Name.Length<=100&&Description!=null&&Description.Length<=300&&Tags!=null&&Tags.Length<=12&&Tags.All(t=>t!=null&&t.Length is >0 and <=40)&&(Sound is "off" or "system" or "custom")&&(Sound!="custom"||!string.IsNullOrWhiteSpace(AudioFile))&&StartMs is >=0 and <=600000&&DurationMs is >=100 and <=30000&&Volume is >=0 and <=100&&TtlSeconds is >=15 and <=86400&&(TtlMode is "inherit" or "fixed" or "agent");
    public static Preset[] Defaults()=>new[]{
        new Preset("success","Success","Task completed successfully",new[]{"ok","success"}),
        new Preset("warning","Warning","Needs attention",new[]{"warning"}),
        new Preset("error","Error","Failure or urgent problem",new[]{"error"}),
        new Preset("info","Info","General information",new[]{"info"})};
    public Preset Duplicate()=>this with{Id=Guid.NewGuid().ToString(),Name=(Name+" copy")[..Math.Min(Name.Length+5,100)]};
}
public static class PresetPolicy {
    public static Preset Choose(IEnumerable<Preset> items,string? fixedId,string mode,string? requested,string? status,string fallback){
        var all=items.Where(p=>p.Valid()).ToArray();
        Preset? ById(string? id)=>all.FirstOrDefault(p=>p.Id==id);
        var mapped=all.FirstOrDefault(p=>status!=null&&p.Tags.Contains(status));
        var selected=mode switch{"fixed"=>ById(fixedId),"status"=>mapped,"agent"=>string.IsNullOrWhiteSpace(requested)?mapped:ById(requested),_=>null};
        return selected??ById(fallback)??Preset.Defaults()[3];
    }
    public static long Deadline(Event e,Preset p,int defaultTtl=300)=>e.Interactive?e.ExpiresAt:Math.Min(e.ExpiresAt,e.CreatedAt+(long)(p.TtlMode=="fixed"?p.TtlSeconds:p.TtlMode=="agent"?86400:defaultTtl)*1000);
}
