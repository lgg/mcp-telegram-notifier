package space.mcpnotifier
import java.io.File
import org.junit.Assert.*
import org.junit.Test
class SharedDeliveryContractTest {
    @Test fun sharedDeliveryPolicy(){
        val file=File(requireNotNull(System.getProperty("notifier.protocol.fixture")))
        val rows=file.readLines().drop(1).filter{it.isNotBlank()}
        assertEquals(11,rows.size)
        rows.forEach{line->
            val v=line.split('\t');require(v.size==11)
            val e=Event(v[0],v[1],"Fixture","Body",1,100,v[8].toLong(),v[2],v[3])
            val types=if(v[4].toBooleanStrict())setOf(v[1])else emptySet()
            assertEquals(v[0],v[9].toBooleanStrict(),Policy.canAnswer(e,v[7].toLong(),types,v[5].toBooleanStrict()))
            assertEquals(v[0],v[10].toBooleanStrict(),Policy.canPresent(e,v[7].toLong(),types,v[6].toLong(),v[5].toBooleanStrict()))
        }
    }
}
