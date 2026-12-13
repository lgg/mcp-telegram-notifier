using System;
using System.IO;
using System.Media;
using System.Windows.Media;
using System.Windows.Threading;

namespace McpNotifier;
internal sealed class AudioPlayer:IDisposable {
    MediaPlayer? player;
    DispatcherTimer? timer;
    public void Stop(){
        timer?.Stop();timer=null;
        if(player!=null){player.Close();player=null;}
    }
    public void Play(Preset p,long deadline,Action<bool>? completed=null){
        Stop();
        long Remaining()=>deadline-DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        if(Remaining()<=0||p.Sound=="off"){completed?.Invoke(false);return;}
        if(p.Sound=="system"){SystemSounds.Asterisk.Play();return;}
        try{
            var path=Path.GetFullPath(p.AudioFile??"");
            if(!File.Exists(path)||path.StartsWith(@"\\")||new FileInfo(path).Length>50*1024*1024){completed?.Invoke(false);return;}
            var media=new MediaPlayer();player=media;
            void Finish(bool ok){if(player!=media)return;Stop();completed?.Invoke(ok);}
            void Schedule(double ms){timer?.Stop();timer=new DispatcherTimer{Interval=TimeSpan.FromMilliseconds(Math.Max(1,ms))};timer.Tick+=(_,_)=>Finish(false);timer.Start();}
            Schedule(Math.Min(10000,Remaining()));
            media.MediaOpened+=(_,_)=>{
                if(player!=media)return;
                if(Remaining()<=0||!media.NaturalDuration.HasTimeSpan||media.NaturalDuration.TimeSpan.TotalMilliseconds<=p.StartMs){Finish(false);return;}
                var length=Math.Min(Math.Min(p.DurationMs,media.NaturalDuration.TimeSpan.TotalMilliseconds-p.StartMs),Remaining());
                if(length<=0){Finish(false);return;}
                media.Volume=p.Volume/100d;media.Position=TimeSpan.FromMilliseconds(p.StartMs);media.Play();
                timer?.Stop();timer=new DispatcherTimer{Interval=TimeSpan.FromMilliseconds(length)};timer.Tick+=(_,_)=>Finish(true);timer.Start();
            };
            media.MediaEnded+=(_,_)=>Finish(true);media.MediaFailed+=(_,_)=>Finish(false);
            media.Open(new Uri(path));
        }catch{Stop();completed?.Invoke(false);}
    }
    public void Dispose()=>Stop();
}
