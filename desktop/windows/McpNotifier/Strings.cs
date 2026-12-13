using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Windows.Markup;

namespace McpNotifier;
public static class Strings {
    static readonly IReadOnlyDictionary<string,string> English=Load("en")??throw new InvalidDataException("English locale missing.");
    static readonly IReadOnlyDictionary<string,string> Active=Load(CultureInfo.CurrentUICulture.TwoLetterISOLanguageName)??English;
    static IReadOnlyDictionary<string,string>? Load(string language){
        using var stream=Assembly.GetExecutingAssembly().GetManifestResourceStream("McpNotifier.Resources."+language+".json");
        if(stream==null)return null;
        return JsonSerializer.Deserialize<Dictionary<string,string>>(stream);
    }
    public static string Get(string key)=>Active.TryGetValue(key,out var v)?v:English.TryGetValue(key,out v)?v:key;
    public static string Format(string key,IReadOnlyDictionary<string,string> values)=>Interpolate(Get(key),values);
    public static string Interpolate(string template,IReadOnlyDictionary<string,string> values)=>Regex.Replace(template,@"\{([a-zA-Z0-9_]+)\}",m=>values.TryGetValue(m.Groups[1].Value,out var v)?v:m.Value);
    public static string Plural(string key,long count)=>Format(key+(count==1?".one":".other"),new Dictionary<string,string>{{"count",count.ToString(CultureInfo.CurrentCulture)}});
    public static string ConnectionStatus(string value)=>value switch{"Connected"=>Get("online"),"Disconnected"=>Get("offline"),"Pairing revoked or expired"=>Get("connection.revoked"),"Disconnected · reconnecting"=>Get("connection.reconnecting"),_=>value};
}
[MarkupExtensionReturnType(typeof(string))]
public sealed class LocExtension:MarkupExtension{
    readonly string key;
    public LocExtension(string key){this.key=key;}
    public override object ProvideValue(IServiceProvider serviceProvider)=>Strings.Get(key);
}
