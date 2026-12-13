using System;
using System.Collections.Generic;
using System.Linq;

namespace McpNotifier;
public sealed class LocalHistory {
    public Dictionary<string,Event> Items {get;set;}=new();
    public long ClearedAt {get;set;}
    public void Merge(IEnumerable<Event> incoming,long now,int days){
        foreach(var e in incoming){
            if(e.CreatedAt<=ClearedAt||days<=0)continue;
            if(!Items.TryGetValue(e.Id,out var prior)||e.Revision>=prior.Revision)Items[e.Id]=e;
        }
        var cutoff=now-(long)Math.Clamp(days,0,30)*86400000;
        Items=Items.Values.Where(e=>days>0&&e.CreatedAt>=cutoff).OrderByDescending(e=>e.CreatedAt).Take(512).ToDictionary(e=>e.Id);
    }
    public void Clear(long now){Items.Clear();ClearedAt=now;}
}
