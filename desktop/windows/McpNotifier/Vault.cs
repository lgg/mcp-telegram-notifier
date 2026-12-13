using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;

namespace McpNotifier;
public static class Vault {
    public static readonly string Root=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"McpNotifier");
    static string FilePath(string name)=>Path.Combine(Root,name);
    [StructLayout(LayoutKind.Sequential)] struct Blob { public int Size; public IntPtr Data; }
    [DllImport("crypt32.dll",SetLastError=true,CharSet=CharSet.Unicode)] static extern bool CryptProtectData(ref Blob input,string? description,IntPtr entropy,IntPtr reserved,IntPtr prompt,int flags,out Blob output);
    [DllImport("crypt32.dll",SetLastError=true,CharSet=CharSet.Unicode)] static extern bool CryptUnprotectData(ref Blob input,IntPtr description,IntPtr entropy,IntPtr reserved,IntPtr prompt,int flags,out Blob output);
    [DllImport("kernel32.dll")] static extern IntPtr LocalFree(IntPtr p);
    static byte[] Transform(byte[] data,bool protect){
        var input=new Blob{Size=data.Length,Data=Marshal.AllocHGlobal(data.Length)};Blob output=default;
        try{Marshal.Copy(data,0,input.Data,data.Length);bool ok=protect?CryptProtectData(ref input,null,IntPtr.Zero,IntPtr.Zero,IntPtr.Zero,1,out output):CryptUnprotectData(ref input,IntPtr.Zero,IntPtr.Zero,IntPtr.Zero,IntPtr.Zero,1,out output);
            if(!ok)throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());var result=new byte[output.Size];Marshal.Copy(output.Data,result,0,result.Length);return result;
        }finally{Marshal.FreeHGlobal(input.Data);if(output.Data!=IntPtr.Zero)LocalFree(output.Data);Array.Clear(data);}
    }
    static void Atomic(string name,byte[] bytes){Directory.CreateDirectory(Root);var dest=FilePath(name);var tmp=dest+".tmp";File.WriteAllBytes(tmp,bytes);File.Move(tmp,dest,true);}
    public static void SaveToken(string token)=>Atomic("credential.bin",Transform(Encoding.UTF8.GetBytes(token),true));
    public static string? Token(){try{return Encoding.UTF8.GetString(Transform(File.ReadAllBytes(FilePath("credential.bin")),false));}catch{return null;}}
    public static void ClearToken(){File.Delete(FilePath("credential.bin"));}
    public static T ReadPrivate<T>(string name,T fallback) where T:class {try{return JsonSerializer.Deserialize<T>(Transform(File.ReadAllBytes(FilePath(name)),false),Protocol.Json)??fallback;}catch{return fallback;}}
    public static void WritePrivate<T>(string name,T value)=>Atomic(name,Transform(JsonSerializer.SerializeToUtf8Bytes(value,Protocol.Json),true));
    public static T Read<T>(string name,T fallback) where T:class {try{return JsonSerializer.Deserialize<T>(File.ReadAllBytes(FilePath(name)),Protocol.Json)??fallback;}catch{return fallback;}}
    public static void Write<T>(string name,T value)=>Atomic(name,JsonSerializer.SerializeToUtf8Bytes(value,Protocol.Json));
}
