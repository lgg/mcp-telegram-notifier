using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Text.Json;

namespace McpNotifier;
public sealed record LocalSettings(Preferences Preferences,List<Preset> Presets);
public sealed record PortableManifest(int Schema,PortablePreferences Preferences,Preset[] Presets);
public static class PortableBackup {
    static string AudioRoot=>Path.Combine(Vault.Root,"preset-audio");
    static string StageRoot=>Path.Combine(Vault.Root,"preset-import");
    static string Id()=>Guid.NewGuid().ToString("N");
    static long Copy(Stream input,Stream output,long limit){
        var b=new byte[65536];long total=0;int n;
        while((n=input.Read(b,0,b.Length))!=0){total+=n;if(total>limit)throw new InvalidDataException("Archive size limit exceeded.");output.Write(b,0,n);}
        return total;
    }
    static string LocalPath(string path){
        var full=Path.GetFullPath(path);
        if(full.StartsWith(@"\\",StringComparison.Ordinal)||!File.Exists(full))throw new InvalidDataException("Local audio file unavailable.");
        return full;
    }
    public static void Export(string destination,Preferences prefs,IReadOnlyList<Preset> presets){
        if(presets.Count>128||presets.Any(p=>!p.Valid()))throw new InvalidDataException("Invalid presets.");
        var refs=new Dictionary<string,string>(StringComparer.OrdinalIgnoreCase);
        var portable=presets.Select(p=>{
            if(p.Sound!="custom")return p with{AudioFile=null};
            var source=LocalPath(p.AudioFile!);if(!refs.TryGetValue(source,out var entry)){var extension=Path.GetExtension(source).ToLowerInvariant();entry="audio/"+Id()+extension;if(!PortableBackupPolicy.IsAudioEntry(entry))throw new InvalidDataException("Unsupported local audio format.");refs.Add(source,entry);}
            return p with{AudioFile=entry};
        }).ToArray();
        var manifest=JsonSerializer.SerializeToUtf8Bytes(new PortableManifest(1,PortablePreferences.From(prefs),portable),Protocol.Json);
        if(manifest.Length>PortableBackupPolicy.MaxManifest)throw new InvalidDataException("Manifest too large.");
        var tmp=destination+"."+Id()+".tmp";
        try{
            using(var output=File.Open(tmp,FileMode.CreateNew,FileAccess.Write,FileShare.None))
            using(var zip=new ZipArchive(output,ZipArchiveMode.Create)){
                using(var m=zip.CreateEntry("manifest.json").Open())m.Write(manifest);
                long total=manifest.Length;
                foreach(var (source,entry) in refs){using var input=File.OpenRead(source);using var stream=zip.CreateEntry(entry).Open();total+=Copy(input,stream,Math.Min(PortableBackupPolicy.MaxAudio,PortableBackupPolicy.MaxTotal-total));}
            }
            File.Move(tmp,destination,true);
        }finally{if(File.Exists(tmp))File.Delete(tmp);}
    }
    public sealed class Preview:IDisposable {
        public PortableManifest Manifest{get;}
        internal string Stage{get;}
        internal Dictionary<string,string> Audio{get;}
        internal Preview(PortableManifest m,string stage,Dictionary<string,string> audio){Manifest=m;Stage=stage;Audio=audio;}
        public void Dispose(){try{Directory.Delete(Stage,true);}catch{}}
    }
    public static Preview Inspect(string file){
        Directory.CreateDirectory(StageRoot);
        foreach(var old in Directory.EnumerateDirectories(StageRoot))try{if(Directory.GetLastWriteTimeUtc(old)<DateTime.UtcNow.AddDays(-1))Directory.Delete(old,true);}catch{}
        var stage=Path.Combine(StageRoot,Id());Directory.CreateDirectory(stage);
        try{
            var extracted=new Dictionary<string,string>(StringComparer.Ordinal);
            using(var input=File.OpenRead(file))
            using(var zip=new ZipArchive(input,ZipArchiveMode.Read)){
                if(zip.Entries.Count is <1 or >PortableBackupPolicy.MaxEntries)throw new InvalidDataException("Invalid entry count.");
                long total=0;
                foreach(var entry in zip.Entries){
                    if(!PortableBackupPolicy.ValidEntry(entry.FullName)||extracted.ContainsKey(entry.FullName))throw new InvalidDataException("Invalid archive entry.");
                    var target=Path.Combine(stage,Id());var cap=entry.FullName=="manifest.json"?PortableBackupPolicy.MaxManifest:PortableBackupPolicy.MaxAudio;
                    using var data=entry.Open();using var output=File.Open(target,FileMode.CreateNew);var size=Copy(data,output,Math.Min(cap,PortableBackupPolicy.MaxTotal-total));
                    if(size<1)throw new InvalidDataException("Empty archive entry.");total+=size;extracted.Add(entry.FullName,target);
                }
            }
            if(!extracted.Remove("manifest.json",out var manifestFile))throw new InvalidDataException("Missing manifest.");
            var m=JsonSerializer.Deserialize<PortableManifest>(File.ReadAllBytes(manifestFile),Protocol.Json)??throw new InvalidDataException("Invalid manifest.");
            if(m.Schema!=1||m.Preferences==null||!m.Preferences.Valid()||m.Presets==null||m.Presets.Length>128||m.Presets.Any(p=>p==null||!p.Valid())||m.Presets.Select(p=>p.Id).Distinct().Count()!=m.Presets.Length)throw new InvalidDataException("Invalid preset backup.");
            var refs=m.Presets.Where(p=>p.Sound=="custom").Select(p=>p.AudioFile!).ToHashSet(StringComparer.Ordinal);
            if(!refs.SetEquals(extracted.Keys)||refs.Any(x=>!PortableBackupPolicy.IsAudioEntry(x)))throw new InvalidDataException("Invalid audio references.");
            return new Preview(m,stage,extracted);
        }catch{try{Directory.Delete(stage,true);}catch{}throw;}
    }
    public static LocalSettings Apply(Preview preview,bool replace,Preferences current,IReadOnlyList<Preset> existing,Action<LocalSettings> commit){
        var byId=(replace?Array.Empty<Preset>():existing.ToArray()).ToDictionary(p=>p.Id,StringComparer.Ordinal);
        Directory.CreateDirectory(AudioRoot);
        var refs=preview.Audio.Keys.ToDictionary(k=>k,k=>Path.Combine(AudioRoot,Id()+Path.GetExtension(k)),StringComparer.Ordinal);
        foreach(var p in preview.Manifest.Presets)byId[p.Id]=p with{AudioFile=p.Sound=="custom"?refs[p.AudioFile!]:null};
        var items=byId.Values.ToList();if(items.Count>128||items.Any(p=>!p.Valid()))throw new InvalidDataException("Preset quota exceeded.");
        var used=items.Where(p=>p.Sound=="custom"&&p.AudioFile!=null&&Path.GetDirectoryName(p.AudioFile)==AudioRoot).Select(p=>p.AudioFile!).ToHashSet(StringComparer.OrdinalIgnoreCase);
        long total=0;
        foreach(var path in used){var source=refs.FirstOrDefault(x=>x.Value==path).Key;var length=new FileInfo(source==null?path:preview.Audio[source]).Length;if(length<1||length>PortableBackupPolicy.MaxAudio)throw new InvalidDataException("Local audio size invalid.");total+=length;}
        if(total>PortableBackupPolicy.MaxTotal)throw new InvalidDataException("Local audio quota exceeded.");
        var copied=new List<string>();
        var next=new LocalSettings(preview.Manifest.Preferences.Apply(current),items);
        try{
            foreach(var (key,path) in refs){copied.Add(path);File.Copy(preview.Audio[key],path,false);}
            commit(next);
        }catch{foreach(var path in copied)try{File.Delete(path);}catch{}throw;}
        try{foreach(var path in Directory.EnumerateFiles(AudioRoot))if(!used.Contains(path)&&PortableBackupPolicy.IsAudioEntry("audio/"+Path.GetFileName(path)))try{File.Delete(path);}catch{}}catch{}
        return next;
    }
}
