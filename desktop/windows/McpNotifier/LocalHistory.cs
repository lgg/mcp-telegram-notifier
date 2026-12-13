using System;
using System.Collections.Generic;
using System.Linq;

namespace McpNotifier;
public sealed class LocalHistory {
    public Dictionary<string,Event> Items {get;set;}=new();
    public Dictionary<string,long> Deleted {get;set;}=new();
    public long ClearedAt {get;set;}
    public void Merge(IEnumerable<Event> incoming,long now,int days){
        foreach(var id in Deleted.Where(x=>x.Value<=now).Select(x=>x.Key).ToArray())Deleted.Remove(id);
        foreach(var e in incoming){
            if(e.CreatedAt<=ClearedAt||days<=0||Deleted.ContainsKey(e.Id))continue;
            if(!Items.TryGetValue(e.Id,out var prior)||e.Revision>=prior.Revision)
                Items[e.Id]=e with{ObservedAt=prior is null?now:prior.ObservedAt,AppliedPresetName=prior?.AppliedPresetName};
        }
        var cutoff=now-(long)Math.Clamp(days,0,30)*86400000;
        Items=Items.Values.Where(e=>days>0&&e.CreatedAt>=cutoff&&e.CreatedAt>ClearedAt&&!Deleted.ContainsKey(e.Id)).OrderByDescending(e=>e.ObservedAt??e.CreatedAt).Take(512).ToDictionary(e=>e.Id);
    }
    public void MarkPresented(string id,string name){if(Items.TryGetValue(id,out var e)&&e.AppliedPresetName==null)Items[id]=e with{AppliedPresetName=name[..Math.Min(name.Length,100)]};}
    public bool Delete(string id,long now){
        if(!Items.TryGetValue(id,out var e))return true;
        foreach(var key in Deleted.Where(x=>x.Value<=now).Select(x=>x.Key).ToArray())Deleted.Remove(key);
        if(Deleted.Count>=512&&!Deleted.ContainsKey(id))return false;
        Deleted[id]=Math.Max(now,e.ExpiresAt+2*86400000L);Items.Remove(id);return true;
    }
    public void Clear(long now){Items.Clear();Deleted.Clear();ClearedAt=now;}
    public static bool Matches(Event e,string query)=>string.IsNullOrWhiteSpace(query)||new[]{e.Title,e.Body,e.Project,e.Source,e.Task,e.AppliedPresetName}.Any(x=>x?.Contains(query.Trim(),StringComparison.OrdinalIgnoreCase)==true);
    public static string? Group(Event e,string mode){
        var value=mode switch{"project"=>e.Project,"task"=>e.Task,"source"=>e.Source,_=>null};
        return string.IsNullOrWhiteSpace(value)?null:value;
    }
}
