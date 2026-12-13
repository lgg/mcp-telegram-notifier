package space.mcpnotifier

object ReceiptRecovery {
    fun next(active:Boolean,receipt:String,received:Boolean,presented:Boolean):String? {
        if(!active)return null
        return when(receipt){
            "queued"->if(presented)"displayed" else if(received)"received" else null
            "received"->if(presented)"displayed" else null
            else->null
        }
    }
}
