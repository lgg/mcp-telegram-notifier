using McpNotifier;
using Xunit;
public class PortableBackupTests{
 [Fact] public void SafeEntries(){
  Assert.True(PortableBackupPolicy.ValidEntry("manifest.json"));
  Assert.True(PortableBackupPolicy.IsAudioEntry("audio/"+new string('a',32)+".wav"));
  foreach(var name in new[]{"../manifest.json","audio/../x","/manifest.json","audio\\x","audio/not-a-uuid.bin"})Assert.False(PortableBackupPolicy.ValidEntry(name));
 }
 [Fact] public void PortablePreferencesNeverChangeCredentialsOrOptIn(){
  var original=new Preferences(Server:"https://example.test",Name:"Device",Interactive:false,Autostart:false);
  var imported=PortablePreferences.From(new Preferences(Mute:true,Interactive:true,Autostart:true,Server:"https://other.test"));
  var result=imported.Apply(original);
  Assert.Equal(original.Server,result.Server);Assert.Equal(original.Name,result.Name);Assert.False(result.Interactive);Assert.False(result.Autostart);Assert.True(result.Mute);
 }
}
