using System;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;

namespace McpNotifier;
public sealed class Connection:IDisposable {
    readonly HttpClient http=new(new HttpClientHandler{AllowAutoRedirect=false}){Timeout=TimeSpan.FromSeconds(20),MaxResponseContentBufferSize=8*1024*1024};
    Uri? origin;string? token;
    public void Configure(string url,string credential){origin=Protocol.Server(url);token=credential;}
    HttpRequestMessage Request(HttpMethod method,string path,object? body=null,bool auth=true){
        var req=new HttpRequestMessage(method,new Uri(origin??throw new InvalidOperationException("Not configured."),path));
        if(auth)req.Headers.Authorization=new AuthenticationHeaderValue("Bearer",token??throw new InvalidOperationException("Not paired."));
        if(body!=null)req.Content=JsonContent.Create(body,options:Protocol.Json);return req;
    }
    public async Task<PairResult> Pair(string url,string code,string name,bool interactive,CancellationToken ct){
        origin=Protocol.Server(url);using var req=Request(HttpMethod.Post,"/companion/v1/pair",new{code,name,platform="windows",protocol_version=1,types=new[]{"notification","confirmation","choice","text"},local_types=interactive?new[]{"notification","confirmation","choice","text"}:new[]{"notification"},reception_enabled=true},false);
        using var r=await http.SendAsync(req,ct);r.EnsureSuccessStatusCode();return await r.Content.ReadFromJsonAsync<PairResult>(Protocol.Json,ct)??throw new IOException("Empty response.");
    }
    public async Task<JsonElement> PostResult(string route,object body,CancellationToken ct){using var req=Request(HttpMethod.Post,"/companion/v1/"+route,body);using var r=await http.SendAsync(req,ct);r.EnsureSuccessStatusCode();return await r.Content.ReadFromJsonAsync<JsonElement>(Protocol.Json,ct);}
    public async Task Post(string route,object body,CancellationToken ct){await PostResult(route,body,ct);}
    public async Task<JsonElement> Manage(string op,object arguments,bool confirmed,CancellationToken ct)=>await PostResult("manage",new{operation=op,arguments,confirmed},ct);
    public async Task Run(Action<Snapshot> snapshot,Action<string> status,CancellationToken ct){
        int delay=1;
        while(!ct.IsCancellationRequested){
            try{
                using var req=Request(HttpMethod.Get,"/companion/v1/events");
                using var r=await http.SendAsync(req,HttpCompletionOption.ResponseHeadersRead,ct);
                if(r.StatusCode==HttpStatusCode.Unauthorized){status("Pairing revoked or expired");return;}
                r.EnsureSuccessStatusCode();status("Synchronizing");
                using var stream=await r.Content.ReadAsStreamAsync(ct);using var reader=new StreamReader(stream);var lines=new BoundedLineReader(reader,8*1024*1024);
                while(!ct.IsCancellationRequested){
                    using var deadline=CancellationTokenSource.CreateLinkedTokenSource(ct);deadline.CancelAfter(TimeSpan.FromSeconds(15));
                    var line=await lines.ReadLineAsync(deadline.Token);if(line==null)break;
                    if(!line.StartsWith("data: ",StringComparison.Ordinal))continue;
                    var data=JsonSerializer.Deserialize<Snapshot>(line[6..],Protocol.Json);if(data?.ProtocolVersion==1){delay=1;snapshot(data);}
                }
                if(!ct.IsCancellationRequested)status("Disconnected · reconnecting");
            }catch(OperationCanceledException) when(ct.IsCancellationRequested){break;}
            catch{status("Disconnected · reconnecting");}
            try{await Task.Delay(TimeSpan.FromMilliseconds(delay*1000+Random.Shared.Next(250)),ct);}catch(OperationCanceledException){break;}delay=Math.Min(delay*2,30);
        }
    }
    public void Dispose()=>http.Dispose();
}
