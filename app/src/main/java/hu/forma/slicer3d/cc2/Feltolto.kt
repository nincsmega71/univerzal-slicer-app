// MÁSOLAT: nincsmega71/CC2-Tavvezerlo – app/src/main/java/hu/tamas/cc2tavvezerlo/mag/Feltolto.kt
// Forrásállapot: v1.0.27 (27f6554); a Távvezérlő 3.2-ben (ac526ce) is változatlan.
// Ha a Távvezérlőben javítás készül ebben a fájlban, ide is át kell vinni. Itt csak a tartalék út használja
// (közvetlen küldés, ha a Távvezérlő nincs telepítve); a fő út a Távvezérlőnek adja át a fájlt.
// Eltérés: a Letolto (GET /download, HttpURLConnection) törölve – nem használt, és a titkosítatlan HTTP-t
// az app (usesCleartextTraffic=false) amúgy is tiltaná. A feltöltés nyers Sockettel megy, arra nem vonatkozik.
package hu.forma.slicer3d.cc2

import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.EOFException
import java.io.File
import java.io.FileInputStream
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.InetSocketAddress
import java.net.Socket
import java.net.URLEncoder
import java.security.MessageDigest
import java.util.zip.ZipFile

/**
 * G-kód feltöltése a nyomtatóra: HTTP PUT http://<ip>/upload, 1 MB-os darabokban,
 * EGYETLEN életben tartott kapcsolaton (új kapcsolat darabonként -> HTTP 429 és sérült fájl).
 * Bármilyen hiba esetén megszakít, NEM próbálkozik újra.
 */
class Feltolto(private val ip: String, private val token: String, private val port: Int = 80) {

    @Volatile var megszakitva = false

    class FeltoltesHiba(msg: String) : IOException(msg)

    /** @param halad (elküldött bájt, összes bájt) */
    fun feltolt(fajl: File, nevANyomtaton: String, md5: String = md5(fajl), halad: (Long, Long) -> Unit = { _, _ -> }) {
        val osszes = fajl.length()
        if (osszes <= 0) throw FeltoltesHiba("Üres fájl")
        val darab = 1024 * 1024
        val buf = ByteArray(darab)
        Socket().use { s ->
            s.tcpNoDelay = true
            s.connect(InetSocketAddress(ip, port), 10_000)
            s.soTimeout = 60_000
            val ki = s.getOutputStream()
            val be = BufferedInputStream(s.getInputStream())
            FileInputStream(fajl).use { f ->
                var kezdo = 0L
                while (kezdo < osszes) {
                    if (megszakitva) throw FeltoltesHiba("Megszakítva")
                    val n = olvasTele(f, buf, minOf(darab.toLong(), osszes - kezdo).toInt())
                    if (n <= 0) throw FeltoltesHiba("A fájl olvasása megszakadt")
                    val vege = kezdo + n - 1
                    kuldDarab(ki, buf, n, kezdo, vege, osszes, nevANyomtaton, md5)
                    val (kod, torzs) = valasz(be)
                    if (kod == 429) throw FeltoltesHiba("A nyomtató túl sok kérést kapott (429). Várj egy percet és próbáld újra.")
                    if (kod != 200) throw FeltoltesHiba("HTTP $kod: ${torzs.take(200)}")
                    val m = try { Json.parseObject(torzs) } catch (_: Exception) { emptyMap() }
                    val ek = m.int("error_code") ?: 0
                    if (ek != 0) throw FeltoltesHiba(Szovegek.hibakod(ek))
                    kezdo = vege + 1
                    halad(kezdo, osszes)
                }
            }
        }
    }

    private fun kuldDarab(ki: OutputStream, buf: ByteArray, n: Int, kezdo: Long, vege: Long, osszes: Long, nev: String, md5: String) {
        val fej = StringBuilder()
            .append("PUT /upload HTTP/1.1\r\n")
            .append("Host: ").append(ip).append(if (port != 80) ":$port" else "").append("\r\n")
            .append("Connection: keep-alive\r\n")
            .append("Accept: application/json\r\n")
            .append("Content-Type: application/octet-stream\r\n")
            .append("Content-Length: ").append(n).append("\r\n")
            .append("Content-Range: bytes ").append(kezdo).append('-').append(vege).append('/').append(osszes).append("\r\n")
            .append("X-File-Name: ").append(fejlecNev(nev)).append("\r\n")
            .append("X-File-MD5: ").append(md5).append("\r\n")
            .append("X-Token: ").append(token).append("\r\n")
            .append("\r\n")
        ki.write(fej.toString().toByteArray(Charsets.ISO_8859_1))
        ki.write(buf, 0, n)
        ki.flush()
    }

    companion object {
        private fun fejlecNev(n: String): String =
            if (n.all { it.code in 32..126 }) n else URLEncoder.encode(n, "UTF-8").replace("+", "%20")

        private fun olvasTele(ins: InputStream, buf: ByteArray, max: Int): Int {
            var off = 0
            while (off < max) {
                val r = ins.read(buf, off, max - off)
                if (r < 0) break
                off += r
            }
            return off
        }

        private fun sor(be: InputStream): String {
            val b = ByteArrayOutputStream()
            while (true) {
                val c = be.read()
                if (c < 0) { if (b.size() == 0) throw EOFException("A nyomtató bontotta a kapcsolatot"); break }
                if (c == '\n'.code) break
                if (c != '\r'.code) b.write(c)
            }
            return b.toString("ISO-8859-1")
        }

        /** Egy HTTP/1.1 válasz beolvasása (Content-Length vagy chunked). */
        fun valasz(be: InputStream): Pair<Int, String> {
            val statusSor = sor(be)
            val kod = statusSor.split(' ').getOrNull(1)?.toIntOrNull() ?: throw IOException("Hibás HTTP válasz: $statusSor")
            var hossz = -1
            var chunked = false
            while (true) {
                val s = sor(be)
                if (s.isEmpty()) break
                val i = s.indexOf(':')
                if (i <= 0) continue
                val k = s.substring(0, i).trim().lowercase()
                val v = s.substring(i + 1).trim()
                if (k == "content-length") hossz = v.toIntOrNull() ?: -1
                if (k == "transfer-encoding" && v.lowercase().contains("chunked")) chunked = true
            }
            val torzs = ByteArrayOutputStream()
            if (chunked) {
                while (true) {
                    val m = sor(be).substringBefore(';').trim().toInt(16)
                    if (m == 0) { sor(be); break }
                    val b = ByteArray(m)
                    var o = 0
                    while (o < m) { val r = be.read(b, o, m - o); if (r < 0) throw EOFException(); o += r }
                    torzs.write(b)
                    sor(be)
                }
            } else if (hossz >= 0) {
                val b = ByteArray(hossz)
                var o = 0
                while (o < hossz) { val r = be.read(b, o, hossz - o); if (r < 0) throw EOFException(); o += r }
                torzs.write(b)
            }
            return kod to torzs.toString("UTF-8")
        }

        fun md5(f: File): String {
            val md = MessageDigest.getInstance("MD5")
            FileInputStream(f).use { ins ->
                val b = ByteArray(65536)
                while (true) { val r = ins.read(b); if (r < 0) break; md.update(b, 0, r) }
            }
            return md.digest().joinToString("") { "%02x".format(it) }
        }
    }
}

/** .gcode.3mf (zip) kezelése: a benne lévő lemez(ek) G-kódjának kibontása. */
object Gcode3mf {
    data class Lemez(val bejegyzes: String, val szam: Int, val meret: Long)

    private val minta = Regex("""^Metadata/plate_(\d+)\.gcode$""")

    fun lemezek(zip: File): List<Lemez> = ZipFile(zip).use { z ->
        z.entries().asSequence().mapNotNull { e ->
            minta.find(e.name)?.let { Lemez(e.name, it.groupValues[1].toInt(), e.size) }
        }.sortedBy { it.szam }.toList()
    }

    fun kibont(zip: File, bejegyzes: String, cel: File) {
        ZipFile(zip).use { z ->
            val e = z.getEntry(bejegyzes) ?: throw IOException("Nincs ilyen lemez a 3MF-ben: $bejegyzes")
            z.getInputStream(e).use { ins -> cel.outputStream().use { ins.copyTo(it, 65536) } }
        }
    }

    /** Fájlnév a nyomtatóhoz: csak ASCII, .gcode végződés. */
    fun nyomtatoNev(eredeti: String, lemez: Int? = null): String {
        var alap = eredeti.substringAfterLast('/')
        for (v in listOf(".gcode.3mf", ".3mf", ".gcode")) if (alap.lowercase().endsWith(v)) { alap = alap.dropLast(v.length); break }
        val ekezet = mapOf('á' to 'a', 'é' to 'e', 'í' to 'i', 'ó' to 'o', 'ö' to 'o', 'ő' to 'o', 'ú' to 'u', 'ü' to 'u', 'ű' to 'u',
            'Á' to 'A', 'É' to 'E', 'Í' to 'I', 'Ó' to 'O', 'Ö' to 'O', 'Ő' to 'O', 'Ú' to 'U', 'Ü' to 'U', 'Ű' to 'U')
        val sb = StringBuilder()
        for (c in alap) {
            val d = ekezet[c] ?: c
            sb.append(if (d.isLetterOrDigit() && d.code < 128 || d == '-' || d == '_' || d == '.') d else '_')
        }
        var n = sb.toString().replace(Regex("_+"), "_").trim('_', '.')
        if (n.isEmpty()) n = "nyomtatas"
        if (n.length > 80) n = n.take(80)
        if (lemez != null && lemez > 1) n += "_lemez$lemez"
        return "$n.gcode"
    }
}
