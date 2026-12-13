package space.mcpnotifier

import java.io.IOException
import java.io.Reader

// Enforce the limit before a line or response can be allocated in full.
class BoundedReader(private val reader:Reader,private val limit:Int,bufferSize:Int=8192){
    private val buffer=CharArray(bufferSize)
    private var start=0
    private var end=0
    init{require(limit>0&&bufferSize>0)}
    private fun fill():Boolean{
        while(start==end){val n=reader.read(buffer);if(n<0)return false;start=0;end=n}
        return true
    }
    private fun append(out:StringBuilder,count:Int){
        if(count>limit-out.length)throw IOException("Response size limit exceeded.")
        out.append(buffer,start,count);start+=count
    }
    fun line():String?{
        val out=StringBuilder()
        while(fill()){
            var next=start
            while(next<end&&buffer[next]!='\n')next++
            append(out,next-start)
            if(start<end){start++;return out.toString().removeSuffix("\r")}
        }
        return if(out.isEmpty())null else out.toString().removeSuffix("\r")
    }
    fun all():String{
        val out=StringBuilder()
        while(fill())append(out,end-start)
        return out.toString()
    }
}
