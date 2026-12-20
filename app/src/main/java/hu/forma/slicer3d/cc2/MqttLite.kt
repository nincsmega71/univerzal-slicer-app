// MÁSOLAT: nincsmega71/CC2-Tavvezerlo – app/src/main/java/hu/tamas/cc2tavvezerlo/mag/MqttLite.kt
// Forrásállapot: v1.0.27 (27f6554); a Távvezérlő 3.2-ben (ac526ce) is változatlan.
// Ha a Távvezérlőben javítás készül ebben a fájlban, ide is át kell vinni. Itt csak a tartalék út használja
// (közvetlen küldés, ha a Távvezérlő nincs telepítve); a fő út a Távvezérlőnek adja át a fájlt.
package hu.forma.slicer3d.cc2

import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.EOFException
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.InetSocketAddress
import java.net.Socket
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

/**
 * Minimális MQTT 3.1.1 kliens (TCP), csak ami a nyomtatóhoz kell:
 * CONNECT, SUBSCRIBE, PUBLISH (QoS 0 küldés, QoS 0/1/2 fogadás), PING, DISCONNECT.
 */
class MqttLite(
    private val onMessage: (topic: String, payload: ByteArray) -> Unit,
    private val onClosed: (reason: String) -> Unit,
) {
    class ConnectException(msg: String, val returnCode: Int) : IOException(msg)

    private var socket: Socket? = null
    private var out: OutputStream? = null
    private val writeLock = Any()
    private val packetId = AtomicInteger(1)
    private val open = AtomicBoolean(false)
    private var pinger: Thread? = null
    @Volatile private var lastIncoming = System.currentTimeMillis()

    val isOpen: Boolean get() = open.get()

    /** Blokkoló kapcsolódás. Siker után saját szálon olvas. */
    fun connect(host: String, port: Int, clientId: String, user: String?, pass: String?, keepAliveSec: Int = 60, timeoutMs: Int = 8000) {
        val s = Socket()
        s.tcpNoDelay = true
        s.connect(InetSocketAddress(host, port), timeoutMs)
        s.soTimeout = timeoutMs
        val ins = BufferedInputStream(s.getInputStream())
        val os = s.getOutputStream()
        socket = s
        out = os

        // --- CONNECT ---
        val vh = ByteArrayOutputStream()
        writeStr(vh, "MQTT")
        vh.write(4) // protokoll szint 3.1.1
        var flags = 0x02 // clean session
        if (user != null) flags = flags or 0x80
        if (pass != null) flags = flags or 0x40
        vh.write(flags)
        vh.write((keepAliveSec shr 8) and 0xFF)
        vh.write(keepAliveSec and 0xFF)
        writeStr(vh, clientId)
        if (user != null) writeStr(vh, user)
        if (pass != null) writeStr(vh, pass)
        sendPacket(0x10, vh.toByteArray())

        // --- CONNACK ---
        val type = ins.read()
        if (type < 0) { closeQuietly(); throw EOFException("A nyomtató bontotta a kapcsolatot (CONNECT után)") }
        val len = readRemaining(ins)
        val body = readFully(ins, len)
        if ((type shr 4) != 2 || body.size < 2) { closeQuietly(); throw IOException("Váratlan válasz a CONNECT-re") }
        val rc = body[1].toInt() and 0xFF
        if (rc != 0) {
            closeQuietly()
            val why = when (rc) {
                1 -> "nem támogatott protokoll"
                2 -> "elutasított kliens-azonosító"
                3 -> "a szolgáltatás nem elérhető"
                4 -> "hibás felhasználónév vagy jelszó (hozzáférési kód)"
                5 -> "nincs jogosultság (hozzáférési kód?)"
                else -> "kód $rc"
            }
            throw ConnectException("A nyomtató elutasította a kapcsolatot: $why", rc)
        }

        s.soTimeout = 0
        open.set(true)
        lastIncoming = System.currentTimeMillis()

        Thread({ readLoop(ins) }, "mqtt-olvaso").apply { isDaemon = true; start() }
        pinger = Thread({
            val intervalMs = (keepAliveSec * 1000L / 2).coerceAtLeast(5000L)
            try {
                while (open.get()) {
                    Thread.sleep(intervalMs)
                    if (!open.get()) break
                    sendPacket(0xC0, ByteArray(0)) // PINGREQ
                    if (System.currentTimeMillis() - lastIncoming > keepAliveSec * 2000L) {
                        fail("Nincs válasz a nyomtatótól (időtúllépés)")
                        break
                    }
                }
            } catch (_: InterruptedException) {
            } catch (e: Exception) {
                fail("Kapcsolati hiba: ${e.message}")
            }
        }, "mqtt-ping").apply { isDaemon = true; start() }
    }

    fun subscribe(vararg topics: String) {
        val b = ByteArrayOutputStream()
        val id = nextId()
        b.write((id shr 8) and 0xFF); b.write(id and 0xFF)
        for (t in topics) { writeStr(b, t); b.write(0) } // QoS 0
        sendPacket(0x82, b.toByteArray())
    }

    fun publish(topic: String, payload: ByteArray) {
        val b = ByteArrayOutputStream()
        writeStr(b, topic)
        b.write(payload)
        sendPacket(0x30, b.toByteArray())
    }

    fun publish(topic: String, text: String) = publish(topic, text.toByteArray(Charsets.UTF_8))

    fun disconnect() {
        if (open.getAndSet(false)) {
            try { sendPacket(0xE0, ByteArray(0)) } catch (_: Exception) {}
        }
        pinger?.interrupt()
        closeQuietly()
    }

    private fun fail(reason: String) {
        if (open.getAndSet(false)) {
            pinger?.interrupt()
            closeQuietly()
            onClosed(reason)
        }
    }

    private fun readLoop(ins: InputStream) {
        try {
            while (open.get()) {
                val header = ins.read()
                if (header < 0) throw EOFException("A nyomtató bontotta a kapcsolatot")
                val len = readRemaining(ins)
                val body = readFully(ins, len)
                lastIncoming = System.currentTimeMillis()
                when (header shr 4) {
                    3 -> handlePublish(header, body)
                    6 -> { // PUBREL -> PUBCOMP
                        if (body.size >= 2) sendPacket(0x70, byteArrayOf(body[0], body[1]))
                    }
                    else -> {} // SUBACK, PINGRESP, PUBACK stb. – nincs teendő
                }
            }
        } catch (e: Exception) {
            fail(e.message ?: e.javaClass.simpleName)
        }
    }

    private fun handlePublish(header: Int, body: ByteArray) {
        val qos = (header shr 1) and 0x03
        val tlen = ((body[0].toInt() and 0xFF) shl 8) or (body[1].toInt() and 0xFF)
        val topic = String(body, 2, tlen, Charsets.UTF_8)
        var pos = 2 + tlen
        if (qos > 0) {
            val idHi = body[pos]; val idLo = body[pos + 1]
            pos += 2
            if (qos == 1) sendPacket(0x40, byteArrayOf(idHi, idLo))      // PUBACK
            else sendPacket(0x50, byteArrayOf(idHi, idLo))               // PUBREC
        }
        val payload = body.copyOfRange(pos, body.size)
        try { onMessage(topic, payload) } catch (_: Exception) {}
    }

    private fun sendPacket(type: Int, body: ByteArray) {
        val o = out ?: throw IOException("Nincs kapcsolat")
        val pkt = ByteArrayOutputStream(body.size + 5)
        pkt.write(type)
        var x = body.size
        do {
            var d = x % 128
            x /= 128
            if (x > 0) d = d or 0x80
            pkt.write(d)
        } while (x > 0)
        pkt.write(body)
        synchronized(writeLock) {
            o.write(pkt.toByteArray())
            o.flush()
        }
    }

    private fun nextId(): Int {
        val id = packetId.getAndIncrement() and 0xFFFF
        return if (id == 0) nextId() else id
    }

    private fun closeQuietly() {
        try { socket?.close() } catch (_: Exception) {}
    }

    companion object {
        private fun writeStr(b: ByteArrayOutputStream, s: String) {
            val bytes = s.toByteArray(Charsets.UTF_8)
            b.write((bytes.size shr 8) and 0xFF)
            b.write(bytes.size and 0xFF)
            b.write(bytes)
        }

        private fun readRemaining(ins: InputStream): Int {
            var mult = 1
            var value = 0
            for (n in 0 until 4) {
                val d = ins.read()
                if (d < 0) throw EOFException("Kapcsolat megszakadt")
                value += (d and 0x7F) * mult
                if (d and 0x80 == 0) return value
                mult *= 128
            }
            throw IOException("Hibás MQTT csomaghossz")
        }

        private fun readFully(ins: InputStream, len: Int): ByteArray {
            val b = ByteArray(len)
            var off = 0
            while (off < len) {
                val r = ins.read(b, off, len - off)
                if (r < 0) throw EOFException("Kapcsolat megszakadt")
                off += r
            }
            return b
        }
    }
}
