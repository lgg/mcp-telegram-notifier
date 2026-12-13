using System;
using System.IO;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace McpNotifier;
public sealed class BoundedLineReader {
    readonly TextReader reader;
    readonly int limit;
    readonly char[] buffer;
    int start,end;
    public BoundedLineReader(TextReader reader,int limit,int bufferSize=8192){
        if(limit<=0||bufferSize<=0)throw new ArgumentOutOfRangeException();
        this.reader=reader;this.limit=limit;buffer=new char[bufferSize];
    }
    public async Task<string?> ReadLineAsync(CancellationToken ct){
        var line=new StringBuilder();
        while(true){
            if(start==end){end=await reader.ReadAsync(buffer.AsMemory(),ct);start=0;if(end==0)return line.Length==0?null:Finish(line);}
            int next=start;while(next<end&&buffer[next]!='\n')next++;
            var count=next-start;if(count>limit-line.Length)throw new IOException("Response size limit exceeded.");
            line.Append(buffer,start,count);start=next;
            if(start<end){start++;return Finish(line);}
        }
    }
    static string Finish(StringBuilder line){if(line.Length>0&&line[line.Length-1]=='\r')line.Length--;return line.ToString();}
}
