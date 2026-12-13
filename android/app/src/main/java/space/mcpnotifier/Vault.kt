package space.mcpnotifier

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

class Vault(context:Context) {
    val prefs=context.getSharedPreferences("notifier",Context.MODE_PRIVATE)
    private val alias="mcp-notifier-device-v1"
    private fun key():SecretKey {
        val ks=KeyStore.getInstance("AndroidKeyStore").apply{load(null)}
        (ks.getKey(alias,null) as? SecretKey)?.let{return it}
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES,"AndroidKeyStore").run{
            init(KeyGenParameterSpec.Builder(alias,KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());generateKey()
        }
    }
    fun save(server:String,token:String){
        val c=Cipher.getInstance("AES/GCM/NoPadding");c.init(Cipher.ENCRYPT_MODE,key())
        val encoded=Base64.encodeToString(c.iv+c.doFinal(token.toByteArray(Charsets.UTF_8)),Base64.NO_WRAP)
        check(prefs.edit().putString("server",server).putString("credential",encoded).remove("disablePending").commit())
    }
    fun token():String?=try{
        prefs.getString("credential",null)?.let{
            val b=Base64.decode(it,Base64.NO_WRAP);val c=Cipher.getInstance("AES/GCM/NoPadding")
            c.init(Cipher.DECRYPT_MODE,key(),GCMParameterSpec(128,b.copyOfRange(0,12)))
            c.doFinal(b.copyOfRange(12,b.size)).toString(Charsets.UTF_8)
        }
    }catch(_:Exception){null}
    fun sealHistory(bytes:ByteArray):ByteArray{
        val c=Cipher.getInstance("AES/GCM/NoPadding");c.init(Cipher.ENCRYPT_MODE,key());c.updateAAD("history-v1".toByteArray());return c.iv+c.doFinal(bytes)
    }
    fun openHistory(bytes:ByteArray):ByteArray{
        require(bytes.size>=28);val c=Cipher.getInstance("AES/GCM/NoPadding");c.init(Cipher.DECRYPT_MODE,key(),GCMParameterSpec(128,bytes.copyOfRange(0,12)));c.updateAAD("history-v1".toByteArray());return c.doFinal(bytes.copyOfRange(12,bytes.size))
    }
    fun clear(){prefs.edit().remove("credential").remove("server").remove("seen").remove("disablePending").apply()}
}
