using System;
using System.Collections.Generic;
using System.Linq;

namespace McpNotifier;
public sealed record LocalActionEntry(long Until,long Expires);
public sealed class LocalActionState {
    public Dictionary<string,LocalActionEntry> Entries {get;set;}=new(StringComparer.Ordinal);
    public bool Prune(long now){
        var removed=false;
        foreach(var id in Entries.Where(x=>x.Value==null||x.Value.Expires<=now||x.Value.Until!=-1&&x.Value.Until>=x.Value.Expires).Select(x=>x.Key).ToArray()){Entries.Remove(id);removed=true;}
        return removed;
    }
    public bool Acknowledge(Event e,long now){
        if(e.Interactive||!e.Active(now)||!Guid.TryParse(e.Id,out _))return false;
        Prune(now);
        // Keep the marker until the server deadline even if a shorter local
        // presentation lifetime was selected.
        Entries[e.Id]=new(-1,e.ExpiresAt);Bound();return true;
    }
    public bool Snooze(Event e,long now,long deadline,int seconds){
        deadline=Math.Min(deadline,e.ExpiresAt);
        var until=now+1000L*Math.Clamp(seconds,15,3600);
        if(!e.Active(now)||until>=deadline||!Guid.TryParse(e.Id,out _)||IsAcknowledged(e.Id))return false;
        Prune(now);Entries[e.Id]=new(until,deadline);Bound();return true;
    }
    void Bound(){foreach(var id in Entries.OrderByDescending(x=>x.Value.Expires).ThenBy(x=>x.Key,StringComparer.Ordinal).Skip(512).Select(x=>x.Key).ToArray())Entries.Remove(id);}
    public bool IsAcknowledged(string id)=>Entries.TryGetValue(id,out var e)&&e.Until==-1;
    public bool IsSnoozed(string id,long now)=>Entries.TryGetValue(id,out var e)&&e.Until>now;
    public bool IsDue(string id,long now)=>Entries.TryGetValue(id,out var e)&&e.Until>0&&e.Until<=now&&e.Expires>now;
    public bool Remove(string id)=>Entries.Remove(id);
    public void Clear()=>Entries.Clear();
}
