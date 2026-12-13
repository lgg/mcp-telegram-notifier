using System.Collections.Generic;
using System.Linq;
namespace McpNotifier;

// Transient drafts are never written to history or settings.
public sealed class ResponseDrafts {
    readonly Dictionary<string,string> drafts=new();
    readonly HashSet<string> sending=new(),submitted=new();
    public string Get(string id)=>drafts.TryGetValue(id,out var value)?value:"";
    public void Set(string id,string value){if(!submitted.Contains(id))drafts[id]=value.Length<=2000?value:value[..2000];}
    public bool IsBusy(string id)=>sending.Contains(id)||submitted.Contains(id);
    public bool TryBegin(string id)=>!submitted.Contains(id)&&sending.Add(id);
    public void Finish(string id,bool accepted){if(!sending.Remove(id))return;if(accepted){submitted.Add(id);drafts.Remove(id);}}
    public void Retain(IEnumerable<string> active){
        var ids=active.ToHashSet();
        foreach(var id in drafts.Keys.Where(id=>!ids.Contains(id)).ToArray())drafts.Remove(id);
        sending.RemoveWhere(id=>!ids.Contains(id));submitted.RemoveWhere(id=>!ids.Contains(id));
    }
    public void Clear(){drafts.Clear();sending.Clear();submitted.Clear();}
}
