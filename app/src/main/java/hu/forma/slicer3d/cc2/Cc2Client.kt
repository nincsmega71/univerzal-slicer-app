// MÁSOLAT: nincsmega71/CC2-Tavvezerlo – app/src/main/java/hu/tamas/cc2tavvezerlo/mag/Cc2Client.kt
// Forrásállapot: v1.0.27 (27f6554); a Távvezérlő 3.2-ben (ac526ce) is változatlan.
// Ha a Távvezérlőben javítás készül ebben a fájlban, ide is át kell vinni. Itt csak a tartalék út használja
// (közvetlen küldés, ha a Távvezérlő nincs telepítve); a fő út a Távvezérlőnek adja át a fájlt.
package hu.forma.slicer3d.cc2

import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress
import java.net.SocketTimeoutException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import kotlin.random.Random

/** Egy filament-tálca a Canvas egységben. */
data class Talca(
    val canvasId: Int,
    val trayId: Int,
    val tipus: String,     // pl. PLA
    val nev: String,       // pl. PLA Basic
    val marka: String,
    val szin: String,      // "#RRGGBB"
    val allapot: Int,      // 0 üres, 1 betöltve, 2 aktív
    val minHo: Int,
    val maxHo: Int,
) {
    val ures: Boolean get() = allapot == 0
    /** Felhasználónak: "1. tálca" (a canvas 0-tól, a tálca 0-tól számozódik). */
    val cimke: String get() = if (canvasId == 0) "${trayId + 1}. tálca" else "${canvasId + 1}/${trayId + 1}. tálca"
}

enum class Kapcsolat { NINCS, KAPCSOLODIK, KAPCSOLODVA, HIBA }

/** Egyszerűsített, a felületnek kényelmes pillanatkép a nyomtató állapotáról. */
data class Allapot(
    val kapcsolat: Kapcsolat = Kapcsolat.NINCS,
    val kapcsolatUzenet: String = "",
    val gepNev: String = "",
    val sn: String = "",
    val statusz: Int = -1,
    val alStatusz: Int = 0,
    val hibak: List<Int> = emptyList(),
    val haladas: Int = 0,
    val fajlnev: String = "",
    val reteg: Int = 0,
    val osszReteg: Int = 0,
    val elteltMp: Int = 0,
    val hatralevoMp: Int = 0,
    val fuvoka: Double = 0.0,
    val fuvokaCel: Double = 0.0,
    val talca: Double = 0.0,
    val talcaCel: Double = 0.0,
    val kamra: Double? = null,
    val ventilator: Int = 0,        // 0..100 % – tárgyhűtő (fan)
    val ventKeringeto: Int = 0,     // 0..100 % – aux_fan (kamra keringető)
    val ventElszivo: Int = 0,       // 0..100 % – box_fan (kamra elszívó)
    val autoUtantoltes: Boolean? = null,  // Canvas automatikus utántöltés (2005-ből)
    val nullazva: String = "",      // toolhead.homed_axes, pl. "xyz"
    val lampa: Boolean = false,
    val sebessegMod: Int = 1,
    val fejX: Double = 0.0,
    val fejY: Double = 0.0,
    val fejZ: Double = 0.0,
    val talcak: List<Talca> = emptyList(),
    val aktivTalca: Int = -1,
    val frissitve: Long = 0L,
) {
    val nyomtat: Boolean get() = statusz == 2
    val szunetel: Boolean get() = statusz == 2 && alStatusz in setOf(2501, 2502, 2505)
    val kesz: Boolean get() = alStatusz == 2077
}

/**
 * Elegoo Centauri Carbon 2 kliens (helyi MQTT, LAN-only módban).
 * Minden hálózati művelet saját háttérszálon fut; a figyelők háttérszálról kapják a hívást.
 */
class Cc2Client(
    val ip: String,
    private val hozzaferesiKod: String,
    private val kezziSn: String = "",
    private val naplo: (String) -> Unit = {},
) {
    @Volatile var allapot = Allapot()
        private set

    private val figyelok = CopyOnWriteArrayList<(Allapot) -> Unit>()
    fun figyel(f: (Allapot) -> Unit) { figyelok.add(f); f(allapot) }
    fun nemFigyel(f: (Allapot) -> Unit) { figyelok.remove(f) }

    @Volatile private var fut = false
    @Volatile private var mqtt: MqttLite? = null
    @Volatile private var sn: String = ""
    @Volatile private var clientId: String = ""
    @Volatile private var regisztralva = false
    private var hasznaltJelszo: String = ""
    private val nyersAllapot = LinkedHashMap<String, Any?>()
    private val nyersLock = Any()
    private val kerdesId = AtomicInteger(1)
    private val varakozok = ConcurrentHashMap<Int, Varakozo>()
    private var foSzal: Thread? = null
    private var regValasz: Map<String, Any?>? = null
    private var regLatch: CountDownLatch? = null
    @Volatile private var utolsoTeljes = 0L
    private var utolsoCanvas = 0L
    private var utolsoEsemenyId = -1

    private class Varakozo {
        val latch = CountDownLatch(1)
        @Volatile var valasz: Map<String, Any?>? = null
    }

    class Cc2Hiba(msg: String, val kod: Int = -1) : Exception(msg)

    val jelszo: String get() = hasznaltJelszo

    // ------------------------------------------------------------------ életciklus

    fun indit() {
        if (fut) return
        fut = true
        foSzal = Thread({ foCiklus() }, "cc2-kapcsolat").apply { isDaemon = true; start() }
    }

    fun leallit() {
        fut = false
        foSzal?.interrupt()
        try { mqtt?.disconnect() } catch (_: Exception) {}
        mqtt = null
        regisztralva = false
        frissit { it.copy(kapcsolat = Kapcsolat.NINCS, kapcsolatUzenet = "Leállítva") }
    }

    val kapcsolodva: Boolean get() = regisztralva && mqtt?.isOpen == true

    private fun foCiklus() {
        var varas = 3000L
        while (fut) {
            try {
                kapcsolodj()
                varas = 3000L
                // Életben tartás + időszakos frissítések
                var utolsoPing = 0L
                while (fut && mqtt?.isOpen == true) {
                    val most = System.currentTimeMillis()
                    if (most - utolsoPing >= 10_000) {
                        utolsoPing = most
                        kuld("{\"type\":\"PING\"}")
                    }
                    if (most - utolsoCanvas >= 30_000) {
                        utolsoCanvas = most
                        hatterben { canvasFrissites() }
                    }
                    if (most - utolsoTeljes >= 5 * 60_000) {
                        utolsoTeljes = most
                        hatterben { teljesAllapot() }
                    }
                    Thread.sleep(1000)
                }
            } catch (_: InterruptedException) {
                break
            } catch (e: Exception) {
                naplo("Kapcsolódási hiba: ${e.message}")
                frissit { it.copy(kapcsolat = Kapcsolat.HIBA, kapcsolatUzenet = e.message ?: "Ismeretlen hiba") }
            }
            regisztralva = false
            try { mqtt?.disconnect() } catch (_: Exception) {}
            mqtt = null
            if (!fut) break
            try { Thread.sleep(varas) } catch (_: InterruptedException) { break }
            varas = (varas * 2).coerceAtMost(30_000L)
        }
    }

    private fun kapcsolodj() {
        frissit { it.copy(kapcsolat = Kapcsolat.KAPCSOLODIK, kapcsolatUzenet = "Nyomtató keresése…") }

        // 1) UDP felderítés: sorozatszám, LAN mód, kell-e kód
        var tokenAllapot = -1
        val felderites = try { felderit(ip) } catch (e: Exception) { null }
        if (felderites != null) {
            val ssn = felderites.str("sn") ?: ""
            if (ssn.isNotEmpty()) sn = ssn
            tokenAllapot = felderites.int("token_status") ?: -1
            val lan = felderites.int("lan_status")
            val nev = felderites.str("host_name") ?: felderites.str("machine_model") ?: ""
            frissit { it.copy(gepNev = nev, sn = sn) }
            if (lan == 0) {
                throw Cc2Hiba("A nyomtató felhő módban van. Kapcsold be a nyomtatón: Beállítások → Hálózat → LAN Only (csak helyi hálózat).")
            }
        }
        if (sn.isEmpty()) sn = kezziSn.trim()

        // 2) MQTT kapcsolódás (jelszó: hozzáférési kód, vagy üres / 123456)
        val jelszavak = when {
            hozzaferesiKod.isNotBlank() -> listOf(hozzaferesiKod.trim())
            tokenAllapot == 0 -> listOf("123456", "")
            else -> listOf("", "123456")
        }
        frissit { it.copy(kapcsolatUzenet = "Kapcsolódás: $ip…") }
        var utolsoHiba: Exception? = null
        var kliens: MqttLite? = null
        for (j in jelszavak) {
            val cid = ujClientId()
            val m = MqttLite(::uzenetJott) { ok ->
                naplo("Kapcsolat bontva: $ok")
                regisztralva = false
                frissit { it.copy(kapcsolat = Kapcsolat.HIBA, kapcsolatUzenet = "Kapcsolat megszakadt, újrapróbálom…") }
            }
            try {
                m.connect(ip, 1883, cid, "elegoo", j, keepAliveSec = 60)
                kliens = m
                clientId = cid
                hasznaltJelszo = j
                break
            } catch (e: MqttLite.ConnectException) {
                utolsoHiba = e
                if (e.returnCode != 4 && e.returnCode != 5) break
            } catch (e: Exception) {
                utolsoHiba = e
                break
            }
        }
        if (kliens == null) {
            val ok = utolsoHiba
            throw when {
                ok is MqttLite.ConnectException -> Cc2Hiba(
                    if (hozzaferesiKod.isNotBlank()) "Hibás hozzáférési kód." else "A nyomtató hozzáférési kódot kér. Add meg a Beállításokban."
                )
                ok is java.net.ConnectException || ok is SocketTimeoutException || ok is java.net.NoRouteToHostException ->
                    Cc2Hiba("Nem érem el a nyomtatót ($ip). Jó az IP-cím? Be van kapcsolva a Tailscale és a LAN Only mód?")
                else -> Cc2Hiba("Nem sikerült kapcsolódni: ${ok?.message}")
            }
        }
        mqtt = kliens

        // 3) Ha a sorozatszám még nem ismert: a státusz-témából derítjük ki
        if (sn.isEmpty()) {
            frissit { it.copy(kapcsolatUzenet = "Sorozatszám keresése…") }
            snLatch = CountDownLatch(1)
            kliens.subscribe("elegoo/+/api_status")
            snLatch?.await(8, TimeUnit.SECONDS)
            if (sn.isEmpty()) throw Cc2Hiba("Nem derült ki a nyomtató sorozatszáma. Írd be a Beállításokban (nyomtató: Beállítások → Névjegy).")
        }

        // 4) Regisztráció
        frissit { it.copy(kapcsolatUzenet = "Bejelentkezés a nyomtatóba…", sn = sn) }
        val requestId = ujRequestId()
        regLatch = CountDownLatch(1)
        regValasz = null
        kliens.subscribe("elegoo/$sn/$requestId/register_response")
        kliens.publish("elegoo/$sn/api_register", Json.write(mapOf("client_id" to clientId, "request_id" to requestId)))
        if (regLatch?.await(5, TimeUnit.SECONDS) != true) {
            throw Cc2Hiba("A nyomtató nem válaszolt a bejelentkezésre. Be van kapcsolva a LAN Only mód?")
        }
        when (val err = regValasz?.str("error")) {
            "ok" -> {}
            "too many clients" -> throw Cc2Hiba("Túl sok kliens kapcsolódik a nyomtatóhoz (max. 4). Zárd be a slicert vagy más appot.")
            else -> throw Cc2Hiba("Bejelentkezés sikertelen: $err")
        }
        kliens.subscribe("elegoo/$sn/api_status", "elegoo/$sn/$clientId/api_response")
        regisztralva = true
        frissit { it.copy(kapcsolat = Kapcsolat.KAPCSOLODVA, kapcsolatUzenet = "Kapcsolódva") }
        naplo("Bejelentkezve: sn=$sn client=$clientId")

        utolsoTeljes = System.currentTimeMillis()
        utolsoCanvas = System.currentTimeMillis()
        hatterben {
            teljesAllapot()
            canvasFrissites()
            try {
                val attr = keres(1001, emptyMap(), 5000)
                val nev = attr.str("hostname") ?: attr.str("host_name") ?: attr.str("machine_model")
                if (!nev.isNullOrEmpty()) frissit { it.copy(gepNev = nev) }
            } catch (_: Exception) {}
        }
    }

    @Volatile private var snLatch: CountDownLatch? = null

    // ------------------------------------------------------------------ üzenetek

    private fun uzenetJott(topic: String, payload: ByteArray) {
        val szoveg = String(payload, Charsets.UTF_8)
        val m = try { Json.parseObject(szoveg) } catch (e: Exception) { naplo("Hibás JSON: $topic"); return }

        if (topic.endsWith("/register_response")) {
            regValasz = m
            regLatch?.countDown()
            return
        }
        if (topic.endsWith("/api_status")) {
            if (sn.isEmpty()) {
                val reszek = topic.split('/')
                if (reszek.size >= 3) { sn = reszek[1]; snLatch?.countDown() }
                return
            }
            val method = m.int("method")
            if (method == 6000) {
                val id = m.int("id") ?: -1
                val most = System.currentTimeMillis()
                if (utolsoEsemenyId >= 0 && id > utolsoEsemenyId + 1 && most - utolsoTeljes > 10_000) {
                    // kimaradt frissítés -> teljes állapot (legfeljebb 10 mp-enként)
                    utolsoTeljes = most
                    hatterben { teljesAllapot() }
                }
                utolsoEsemenyId = id
                m.obj("result")?.let { alkalmaz(it, teljes = false) }
            } else if (method == 6008) {
                // attribútum változás – nincs teendő
            }
            return
        }
        if (topic.endsWith("/api_response")) {
            if (m.str("type") == "PONG") return
            val id = m.int("id") ?: return
            varakozok.remove(id)?.let { v ->
                v.valasz = m.obj("result") ?: emptyMap()
                v.latch.countDown()
            }
        }
    }

    private fun alkalmaz(delta: Map<String, Any?>, teljes: Boolean) {
        val pillanat: Map<String, Any?>
        synchronized(nyersLock) {
            if (teljes) nyersAllapot.clear()
            deepMerge(nyersAllapot, delta)
            pillanat = LinkedHashMap(nyersAllapot)
        }
        frissit { atalakit(it, pillanat) }
    }

    @Suppress("UNCHECKED_CAST")
    private fun atalakit(r: Allapot, s: Map<String, Any?>): Allapot {
        val ms = s.obj("machine_status") ?: emptyMap()
        val ps = s.obj("print_status") ?: emptyMap()
        val ex = s.obj("extruder") ?: emptyMap()
        val bed = s.obj("heater_bed") ?: emptyMap()
        val ch = s.obj("ztemperature_sensor") ?: s.obj("chamber")
        val fans = s.obj("fans") ?: emptyMap()
        val fan = fans.obj("fan") ?: emptyMap()
        val aux = fans.obj("aux_fan") ?: emptyMap()
        val box = fans.obj("box_fan") ?: emptyMap()
        val th = s.obj("tool_head") ?: s.obj("toolhead") ?: emptyMap()
        val led = s.obj("led") ?: emptyMap()
        val mv = s.obj("gcode_move_inf") ?: s.obj("gcode_move") ?: emptyMap()
        val hibak = (ms.list("exception_status") ?: emptyList()).mapNotNull { (it as? Number)?.toInt() }
        // A delta-frissítések a machine_status.progress mezőt küldik, azt vesszük elsőként.
        val haladas = (ms.int("progress") ?: ps.int("progress") ?: r.haladas).coerceIn(0, 100)
        return r.copy(
            statusz = ms.int("status") ?: r.statusz,
            alStatusz = ms.int("sub_status") ?: r.alStatusz,
            hibak = hibak,
            haladas = haladas,
            fajlnev = ps.str("filename") ?: r.fajlnev,
            reteg = ps.int("current_layer") ?: r.reteg,
            osszReteg = ps.int("total_layer") ?: r.osszReteg,
            elteltMp = ps.int("print_duration") ?: r.elteltMp,
            hatralevoMp = ps.int("remaining_time_sec") ?: r.hatralevoMp,
            fuvoka = ex.num("temperature") ?: r.fuvoka,
            fuvokaCel = ex.num("target") ?: r.fuvokaCel,
            talca = bed.num("temperature") ?: r.talca,
            talcaCel = bed.num("target") ?: r.talcaCel,
            kamra = ch?.num("temperature") ?: r.kamra,
            ventilator = fan.int("speed")?.let { (it * 100 + 127) / 255 } ?: r.ventilator,
            ventKeringeto = aux.int("speed")?.let { (it * 100 + 127) / 255 } ?: r.ventKeringeto,
            ventElszivo = box.int("speed")?.let { (it * 100 + 127) / 255 } ?: r.ventElszivo,
            nullazva = th.str("homed_axes") ?: r.nullazva,
            lampa = led.int("status")?.let { it != 0 } ?: r.lampa,
            sebessegMod = mv.int("speed_mode") ?: r.sebessegMod,
            fejX = mv.num("x") ?: r.fejX,
            fejY = mv.num("y") ?: r.fejY,
            fejZ = mv.num("z") ?: r.fejZ,
        )
    }

    private fun frissit(f: (Allapot) -> Allapot) {
        val uj: Allapot
        synchronized(this) {
            uj = f(allapot).copy(frissitve = System.currentTimeMillis())
            allapot = uj
        }
        for (l in figyelok) try { l(uj) } catch (_: Exception) {}
    }

    // ------------------------------------------------------------------ parancsok

    private fun kuld(json: String) {
        val m = mqtt ?: throw Cc2Hiba("Nincs kapcsolat a nyomtatóval")
        m.publish("elegoo/$sn/$clientId/api_request", json)
    }

    /** Szinkron kérés; a válasz `result` objektumát adja vissza. Háttérszálról hívd! */
    fun keres(method: Int, params: Map<String, Any?> = emptyMap(), idoMs: Long = 8000): Map<String, Any?> {
        if (!kapcsolodva) throw Cc2Hiba("Nincs kapcsolat a nyomtatóval")
        val id = kerdesId.getAndIncrement()
        val v = Varakozo()
        varakozok[id] = v
        try {
            kuld(Json.write(mapOf("id" to id, "method" to method, "params" to params)))
            if (!v.latch.await(idoMs, TimeUnit.MILLISECONDS)) throw Cc2Hiba("A nyomtató nem válaszolt időben")
        } finally {
            varakozok.remove(id)
        }
        val r = v.valasz ?: emptyMap()
        val kod = r.int("error_code") ?: 0
        if (kod != 0) throw Cc2Hiba(Szovegek.hibakod(kod), kod)
        return r
    }

    fun teljesAllapot() {
        try {
            val r = keres(1002, emptyMap(), 8000)
            alkalmaz(r, teljes = true)
        } catch (e: Exception) { naplo("1002 hiba: ${e.message}") }
    }

    /** Az utolsó 2005-ös válasz nyersen (hibakereséshez a Canvas oldalon). */
    @Volatile var utolsoCanvasNyers: String = ""
        private set

    @Suppress("UNCHECKED_CAST")
    fun canvasFrissites() {
        try {
            val r = keres(2005, emptyMap(), 6000)
            utolsoCanvasNyers = Json.write(r)
            val ci = r.obj("canvas_info") ?: return
            (ci["auto_refill"] as? Boolean)?.let { ar -> frissit { it.copy(autoUtantoltes = ar) } }
            val lista = ArrayList<Talca>()
            for (c in ci.list("canvas_list") ?: emptyList()) {
                val cm = c as? Map<String, Any?> ?: continue
                val cid = cm.int("canvas_id") ?: 0
                if (cm.bool("connected") == false) continue
                for (t in cm.list("tray_list") ?: emptyList()) {
                    val tm = t as? Map<String, Any?> ?: continue
                    lista.add(
                        Talca(
                            canvasId = cid,
                            trayId = tm.int("tray_id") ?: 0,
                            tipus = tm.str("filament_type") ?: "",
                            nev = tm.str("filament_name") ?: "",
                            marka = tm.str("brand") ?: "",
                            szin = normalSzin(tm.str("filament_color")),
                            allapot = tm.int("status") ?: 0,
                            minHo = tm.int("min_nozzle_temp") ?: tm.int("filament_min_temp") ?: tm.int("nozzle_min_temp") ?: 0,
                            maxHo = tm.int("max_nozzle_temp") ?: tm.int("filament_max_temp") ?: tm.int("nozzle_max_temp") ?: 0,
                        )
                    )
                }
            }
            val aktiv = ci.int("active_tray_id") ?: -1
            frissit { it.copy(talcak = lista, aktivTalca = aktiv) }
        } catch (e: Exception) { naplo("2005 hiba: ${e.message}") }
    }

    /**
     * Canvas tálca anyagának/színének beírása (2003-as metódus, ugyanaz, amit az Elegoo slicer küld).
     * A gép nem mindig nyugtázza az írást, ezért utána visszaolvassuk (2005) és összevetjük.
     * Visszatérés: a visszaolvasott tálca (null, ha nem található).
     */
    fun canvasBeir(
        canvasId: Int, trayId: Int, marka: String, tipus: String, nev: String,
        szin: String, minHo: Int, maxHo: Int,
    ): Talca? {
        val params = linkedMapOf<String, Any?>(
            "canvas_id" to canvasId,
            "tray_id" to trayId,
            "brand" to marka,
            "filament_type" to tipus,
            "filament_name" to nev,
            "filament_code" to "0x0000",
            "filament_color" to normalSzin(szin).uppercase(),
            "filament_min_temp" to minHo,
            "filament_max_temp" to maxHo,
        )
        naplo("2003 -> $params")
        try {
            keres(2003, params, 5000)
        } catch (e: Cc2Hiba) {
            // Időtúllépés: a gép sokszor nem válaszol erre – a visszaolvasás dönt.
            if (e.kod != -1 || !kapcsolodva) throw e
        }
        Thread.sleep(1200)
        canvasFrissites()
        return allapot.talcak.firstOrNull { it.canvasId == canvasId && it.trayId == trayId }
    }

    /** Fúvóka / asztal célhőfok (1028). null = nem változik, 0 = kikapcsol. */
    fun homerseklet(fuvoka: Int?, asztal: Int?) {
        val p = linkedMapOf<String, Any?>()
        if (fuvoka != null) p["extruder"] = fuvoka.coerceIn(0, 350)
        if (asztal != null) p["heater_bed"] = asztal.coerceIn(0, 110)
        if (p.isEmpty()) return
        naplo("1028 -> $p")
        keres(1028, p)
    }

    /** Ventilátor 0..100 % (1030). nev: "fan" (tárgyhűtő), "aux_fan" (keringető), "box_fan" (elszívó). */
    fun ventilator(nev: String, szazalek: Int) {
        val pwm = (szazalek.coerceIn(0, 100) * 255 + 50) / 100
        naplo("1030 -> $nev=$pwm")
        keres(1030, mapOf(nev to pwm))
    }

    /**
     * Kamra elszívó ventilátor. A gyári firmware a "box_fan" kulcsot az állapotban mutatja,
     * de beállításra nem mindig fogadja el (a kamra-mód automatikusan vezérelheti).
     * Sorban kipróbáljuk a lehetséges kulcsokat, és visszaolvasással ellenőrizzük.
     * Visszatérés: a működő kulcs, vagy null + az utolsó hibaüzenet a naplóban.
     */
    fun elszivo(szazalek: Int): String? {
        val pwm = (szazalek.coerceIn(0, 100) * 255 + 50) / 100
        for (kulcs in listOf("box_fan", "cavity_fan", "chamber_fan", "exhaust_fan")) {
            try {
                val r = keres(1030, mapOf(kulcs to pwm), 5000)
                naplo("1030 $kulcs=$pwm -> $r")
            } catch (e: Exception) {
                naplo("1030 $kulcs=$pwm hiba: ${e.message}")
                continue
            }
            // visszaolvasás: 1002 teljes állapot
            Thread.sleep(1200)
            try { teljesAllapot() } catch (_: Exception) {}
            val most = allapot.ventElszivo
            if (kotlin.math.abs(most - szazalek) <= 6) return kulcs
        }
        return null
    }

    /** Canvas automatikus utántöltés (2004). */
    fun autoUtantoltes(be: Boolean) {
        keres(2004, mapOf("enable" to be))
        frissit { it.copy(autoUtantoltes = be) }
    }

    /** Tengelyek nullázása (1026), pl. "xyz". */
    fun nullaz(tengelyek: String = "xyz") { keres(1026, mapOf("homed_axes" to tengelyek), 60_000) }

    /** Tengely mozgatása relatívan (1027), mm. */
    fun mozgat(tengely: String, tav: Double) { keres(1027, mapOf("axes" to tengely, "distance" to tav), 20_000) }

    fun szunet() { keres(1021, emptyMap()) }
    fun folytat() { keres(1023, emptyMap()) }
    fun leallitNyomtatas() { keres(1022, emptyMap()) }
    fun lampa(be: Boolean) { keres(1029, mapOf("power" to if (be) 1 else 0, "brightness" to if (be) 255 else 0)); frissit { it.copy(lampa = be) } }
    fun sebesseg(mod: Int) { keres(1031, mapOf("mode" to mod)) }
    fun kamera(be: Boolean) { keres(1042, mapOf("enable" to be)) }

    @Suppress("UNCHECKED_CAST")
    fun fajlLista(): List<NyomtatoFajl> {
        val r = keres(1044, mapOf("storage_media" to "local", "path" to "/", "page" to 1, "page_size" to 100), 10_000)
        val lista = r.list("file_list") ?: r.list("files") ?: emptyList()
        return lista.mapNotNull { (it as? Map<String, Any?>)?.let(::fajlBol) }
            .sortedByDescending { it.ido }
    }

    @Suppress("UNCHECKED_CAST")
    fun fajlReszletek(nev: String): NyomtatoFajl? {
        val r = keres(1046, mapOf("storage_media" to "local", "filename" to nev), 10_000)
        val m = if (r.containsKey("filename") || r.containsKey("color_map")) r else (r.obj("file_info") ?: r)
        return fajlBol(m + (if (m.containsKey("filename")) emptyMap() else mapOf("filename" to nev)))
    }

    /** A fájlba ágyazott előnézeti kép (PNG/JPEG bájtok), vagy null. */
    fun belyegkep(nev: String): ByteArray? {
        val r = keres(1045, mapOf("storage_media" to "local", "file_name" to nev), 10_000)
        var b64 = r.str("thumbnail") ?: r.str("image") ?: return null
        if (b64.startsWith("data:")) b64 = b64.substringAfter(',')
        b64 = b64.filterNot { it.isWhitespace() }
        if (b64.isEmpty()) return null
        return java.util.Base64.getDecoder().decode(b64)
    }

    fun torol(nev: String) { keres(1047, mapOf("storage_media" to "local", "file_path" to listOf(nev))) }

    /**
     * Nyomtatás indítása.
     * @param hozzarendeles  G-kód szerszám (t) -> tálca. Üres lista: a nyomtató dönt.
     */
    fun nyomtatasIndit(fajl: String, szintezes: Boolean, timelapse: Boolean, hozzarendeles: List<Pair<Int, Talca>>) {
        val slotMap = hozzarendeles.map { (t, talca) ->
            mapOf("t" to t, "canvas_id" to talca.canvasId, "tray_id" to talca.trayId)
        }
        val cfg = mapOf(
            "delay_video" to timelapse,
            "printer_check" to szintezes,
            "print_layout" to "A",
            "bedlevel_force" to false,
            "slot_map" to slotMap,
        )
        keres(1020, mapOf("storage_media" to "local", "filename" to fajl, "config" to cfg), 15_000)
    }

    // ------------------------------------------------------------------ segédek

    private fun hatterben(f: () -> Unit) {
        Thread({ try { f() } catch (e: Exception) { naplo("Háttér hiba: ${e.message}") } }, "cc2-hatter").apply { isDaemon = true; start() }
    }

    companion object {
        fun ujClientId(): String {
            val ts = java.lang.Long.toHexString(System.currentTimeMillis())
            val r = Integer.toHexString(Random.nextInt(0, 0x1000))
            return ("0cli" + ts.takeLast(5) + r).take(10)
        }

        fun ujRequestId(): String {
            val sb = StringBuilder()
            repeat(16) { sb.append("0123456789abcdef"[Random.nextInt(16)]) }
            sb.append(java.lang.Long.toHexString(System.currentTimeMillis()))
            return sb.toString()
        }

        fun normalSzin(s: String?): String {
            if (s.isNullOrBlank()) return "#808080"
            var x = s.trim()
            if (!x.startsWith("#")) x = "#$x"
            if (x.length == 9) x = x.substring(0, 7) // #RRGGBBAA -> #RRGGBB
            return if (x.length == 7) x.uppercase() else "#808080"
        }

        /** UDP felderítés egy adott IP-n. Visszaadja a `result` objektumot vagy null-t. */
        fun felderit(ip: String, probak: Int = 3, idoMs: Int = 1500): Map<String, Any?>? {
            DatagramSocket().use { s ->
                s.soTimeout = idoMs
                val cel = InetAddress.getByName(ip)
                val ker = "{\"id\":0,\"method\":7000}".toByteArray()
                val buf = ByteArray(4096)
                repeat(probak) {
                    s.send(DatagramPacket(ker, ker.size, cel, 52700))
                    try {
                        val p = DatagramPacket(buf, buf.size)
                        s.receive(p)
                        val m = Json.parseObject(String(p.data, 0, p.length, Charsets.UTF_8))
                        return m.obj("result") ?: m
                    } catch (_: SocketTimeoutException) {
                    }
                }
            }
            return null
        }

        @Suppress("UNCHECKED_CAST")
        fun fajlBol(m: Map<String, Any?>): NyomtatoFajl? {
            val nev = m.str("filename") ?: m.str("name") ?: m.str("file_name") ?: return null
            val szinek = (m.list("color_map") ?: emptyList()).mapNotNull { c ->
                val cm = c as? Map<String, Any?> ?: return@mapNotNull null
                FajlSzin(cm.int("t") ?: 0, normalSzin(cm.str("color")), cm.str("name") ?: "")
            }.sortedBy { it.t }
            return NyomtatoFajl(
                nev = nev,
                meret = (m.num("size") ?: 0.0).toLong(),
                ido = (m.num("create_time") ?: m.num("modify_time") ?: m.num("ctime") ?: 0.0).toLong(),
                nyomtatasiIdoMp = (m.num("print_time") ?: 0.0).toInt(),
                retegek = m.int("layer") ?: m.int("total_layer") ?: 0,
                filamentGramm = m.num("total_filament_used") ?: 0.0,
                szinek = szinek,
            )
        }
    }
}

data class FajlSzin(val t: Int, val szin: String, val nev: String)

data class NyomtatoFajl(
    val nev: String,
    val meret: Long,
    val ido: Long,
    val nyomtatasiIdoMp: Int,
    val retegek: Int,
    val filamentGramm: Double,
    val szinek: List<FajlSzin>,
)
