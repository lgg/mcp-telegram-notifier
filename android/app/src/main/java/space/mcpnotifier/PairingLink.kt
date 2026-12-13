package space.mcpnotifier

import java.net.URI
import java.net.URLDecoder

// Custom-scheme links are untrusted input. Parsing never performs network I/O.
data class PairingLink(val origin:String,val token:String){
    companion object {
        fun parse(raw:String?):PairingLink? = try{
            require(raw!=null&&raw.length<=4096)
            val u=URI(raw)
            require(u.scheme=="mcpnotifier"&&u.host=="pair"&&u.userInfo==null&&u.port==-1&&u.rawPath.isNullOrEmpty()&&u.rawFragment==null)
            val fields=mutableMapOf<String,String>()
            for(part in (u.rawQuery?:error("Missing query")).split("&")){
                val pair=part.split("=",limit=2);require(pair.size==2)
                val key=URLDecoder.decode(pair[0],"UTF-8")
                require(key in setOf("origin","token")&&!fields.containsKey(key))
                fields[key]=URLDecoder.decode(pair[1],"UTF-8")
            }
            val origin=Policy.origin(fields.getValue("origin"))
            val token=fields.getValue("token");require(Regex("npi_[a-f0-9]{64}").matches(token))
            PairingLink(origin,token)
        }catch(_:Exception){null}
    }
}
