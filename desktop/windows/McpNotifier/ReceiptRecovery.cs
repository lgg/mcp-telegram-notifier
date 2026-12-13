namespace McpNotifier;
public static class ReceiptRecovery {
    public static string? Next(bool active,string receipt,bool received,bool presented){
        if(!active)return null;
        return receipt switch{
            "queued"=>presented?"displayed":received?"received":null,
            "received"=>presented?"displayed":null,
            _=>null
        };
    }
}
