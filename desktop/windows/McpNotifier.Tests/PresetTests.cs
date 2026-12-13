using McpNotifier;
using Xunit;
public class PresetTests {
 [Fact] public void Routing(){var p=Preset.Defaults();Assert.Equal("warning",PresetPolicy.Choose(p,"warning","fixed","error","ok","info").Id);Assert.Equal("error",PresetPolicy.Choose(p,null,"agent","error","ok","info").Id);Assert.Equal("success",PresetPolicy.Choose(p,null,"status","error","ok","info").Id);Assert.Equal("info",PresetPolicy.Choose(p,null,"agent","deleted",null,"info").Id);}
 [Fact] public void LocalDeadline(){var e=new Event("id","notification","t","b",1,1000,100000,"pending",new Receipt("queued",1000));var p=Preset.Defaults()[0] with{TtlMode="fixed",TtlSeconds=15};Assert.Equal(16000L,PresetPolicy.Deadline(e,p));Assert.Equal(100000L,PresetPolicy.Deadline(e,p with{TtlSeconds=300}));}
 [Fact] public void HistoryClearWatermark(){var h=new LocalHistory();var e=new Event("id","notification","t","b",1,1000,100000,"pending",new Receipt("queued",1000));h.Merge(new[]{e},2000,1);Assert.Single(h.Items);h.Clear(3000);h.Merge(new[]{e},4000,1);Assert.Empty(h.Items);}
}
