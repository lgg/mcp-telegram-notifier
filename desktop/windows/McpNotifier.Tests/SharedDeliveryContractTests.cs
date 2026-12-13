using McpNotifier;
using Xunit;
public class SharedDeliveryContractTests {
    [Fact] public void SharedDeliveryPolicy(){
        var rows=File.ReadAllLines(Path.Combine(AppContext.BaseDirectory,"v1-delivery.tsv")).Skip(1).Where(l=>!string.IsNullOrWhiteSpace(l)).ToArray();
        Assert.Equal(11,rows.Length);
        foreach(var line in rows){
            var v=line.Split('\t');Assert.Equal(11,v.Length);
            var e=new Event(v[0],v[1],"Fixture","Body",1,100,long.Parse(v[8]),v[2],new Receipt(v[3],100));
            var d=new Device("id","Fixture","windows",bool.Parse(v[4])?new[]{v[1]}:Array.Empty<string>(),long.Parse(v[6]));
            Assert.True(bool.Parse(v[9])==Protocol.CanAnswer(e,d,long.Parse(v[7]),bool.Parse(v[5])),v[0]+" answer");
            Assert.True(bool.Parse(v[10])==Protocol.CanPresent(e,d,long.Parse(v[7]),bool.Parse(v[5])),v[0]+" present");
        }
    }
}
