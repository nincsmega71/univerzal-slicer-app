package hu.forma.slicer3d.cc2

import android.content.Context
import java.io.File

/**
 * TARTALÉK ÚT: közvetlen küldés a Centauri Carbon 2-re, ha a CC2-Távvezérlő (3.2+) nincs telepítve.
 * (Ha telepítve van, a szeletelő neki adja át a fájlt – az a saját meglévő kapcsolatát használja.)
 *
 * A CC2 legfeljebb 4 MQTT-klienst enged (Távvezérlő, asztali kijelző, ElegooSlicer…), ezért a kapcsolat RÖVID:
 *  - csak a CC2-lap megnyitásakor kapcsolódik, a lap bezárásakor / háttérbe kerüléskor / sikeres küldés után bont;
 *  - nem kapcsolódik újra magától a háttérben;
 *  - a „Csak feltöltés” nem nyit MQTT-kapcsolatot (HTTP PUT /upload, X-Token = hozzáférési kód).
 *
 * Az eredményeket JSON-eseményként adja a felületnek (`esemeny`), háttérszálról:
 *   {tipus:"kapcsolat", ok, uzenet, gep, nyomtat, talcak:[…]}
 *   {tipus:"halad", kesz, ossz}
 *   {tipus:"feltoltve", nev, szinek:[{t,szin,nev}], ido, gramm}
 *   {tipus:"elindult", nev} | {tipus:"hiba", uzenet}
 */
class Cc2Kuldo(ctx: Context, private val esemeny: (String) -> Unit) {

    private val p = ctx.getSharedPreferences("cc2", Context.MODE_PRIVATE)
    @Volatile private var kliens: Cc2Client? = null
    @Volatile private var feltolto: Feltolto? = null
    @Volatile private var fut = false

    // ------------------------------------------------------------------ beállítások

    fun beallitasJson(): String = Json.write(
        mapOf(
            "ip" to (p.getString("ip", "") ?: ""),
            "kod" to (p.getString("kod", "") ?: ""),
            "sn" to (p.getString("sn", "") ?: ""),
            "szintezes" to p.getBoolean("szintezes", true),
            "timelapse" to p.getBoolean("timelapse", false),
        )
    )

    // ------------------------------------------------------------------ kapcsolódás

    /** A „too many clients” és társai érthető magyar üzenete. */
    private fun ertheto(u: String?): String = when {
        u == null -> "Nem sikerült kapcsolódni."
        u.contains("Túl sok kliens") || u.contains("too many", true) ->
            "A nyomtatóhoz már 4 program kapcsolódik (pl. Távvezérlő, kijelző, ElegooSlicer). Zárj be egyet, és próbáld újra. A „Csak feltöltés” így is működik."
        else -> u
    }

    /** Kapcsolat bontása, ha nincs folyamatban küldés (lap bezárása, háttérbe kerülés). */
    fun bontHaNemFut() {
        if (fut) return
        val k = kliens ?: return
        kliens = null
        Thread({ try { k.leallit() } catch (_: Exception) {} }, "cc2-bontas").apply { isDaemon = true; start() }
        kuld("bontva")
    }

    /** Sikeres küldés után pár másodperccel bont (hogy a felület még frissülhessen). */
    private fun keslelteteBont() = hatter { Thread.sleep(3000); bontHaNemFut() }

    /** Beállítások mentése és kapcsolódás (ha megváltozott, újra). Háttérszálon fut. */
    fun kapcsolodj(json: String) = hatter {
        val m = Json.parseObject(json)
        val ip = (m.str("ip") ?: "").trim()
        val kod = (m.str("kod") ?: "").trim()
        val sn = (m.str("sn") ?: "").trim()
        if (ip.isEmpty()) { kuld("kapcsolat", "ok" to false, "uzenet" to "Add meg a nyomtató IP-címét."); return@hatter }
        val valtozott = ip != p.getString("ip", "") || kod != p.getString("kod", "") || sn != p.getString("sn", "")
        p.edit().putString("ip", ip).putString("kod", kod).putString("sn", sn).apply()
        var k = kliens
        if (k == null || valtozott || k.ip != ip) {
            try { k?.leallit() } catch (_: Exception) {}
            k = Cc2Client(ip, kod, sn)
            kliens = k
            k.indit()
        }
        // várakozás a bejelentkezésre (a kliens magától újrapróbál; itt legfeljebb 25 s-ot várunk)
        val hatar = System.currentTimeMillis() + 25_000
        while (System.currentTimeMillis() < hatar && !k.kapcsolodva) {
            val a = k.allapot
            if (a.kapcsolat == Kapcsolat.HIBA && System.currentTimeMillis() > hatar - 20_000) break
            Thread.sleep(300)
        }
        if (!k.kapcsolodva) {
            // ne próbálkozzon tovább a háttérben (foglalná az egyik a 4 helyből)
            val uzenet = ertheto(k.allapot.kapcsolatUzenet.ifBlank { null })
            try { k.leallit() } catch (_: Exception) {}
            if (kliens === k) kliens = null
            kuld("kapcsolat", "ok" to false, "uzenet" to uzenet)
            return@hatter
        }
        if (sn.isEmpty() && k.allapot.sn.isNotEmpty()) p.edit().putString("sn", k.allapot.sn).apply()
        k.canvasFrissites()
        kapcsolatEsemeny(k)
    }

    fun frissit() = hatter {
        val k = kliens ?: run { kuld("kapcsolat", "ok" to false, "uzenet" to "Nincs kapcsolat."); return@hatter }
        if (!k.kapcsolodva) { kuld("kapcsolat", "ok" to false, "uzenet" to ertheto(k.allapot.kapcsolatUzenet)); return@hatter }
        k.canvasFrissites()
        kapcsolatEsemeny(k)
    }

    private fun kapcsolatEsemeny(k: Cc2Client) {
        val a = k.allapot
        kuld(
            "kapcsolat", "ok" to true, "uzenet" to "Kapcsolódva",
            "gep" to a.gepNev, "nyomtat" to a.nyomtat, "fajl" to a.fajlnev, "haladas" to a.haladas,
            "talcak" to a.talcak.map { t ->
                mapOf(
                    "canvasId" to t.canvasId, "trayId" to t.trayId, "cimke" to t.cimke, "tipus" to t.tipus,
                    "nev" to t.nev, "marka" to t.marka, "szin" to t.szin, "ures" to t.ures, "aktiv" to (t.allapot == 2),
                )
            },
        )
    }

    // ------------------------------------------------------------------ küldés

    /**
     * A kész G-code feltöltése, és ha kell, a nyomtatás indítása.
     * @param opciok JSON: {indit, szintezes, timelapse, slotMap:[{t, canvasId, trayId}]}
     */
    fun kuldes(fajl: File, eredetiNev: String, opciok: String) = hatter {
        if (fut) { kuld("hiba", "uzenet" to "Egy küldés már folyamatban van."); return@hatter }
        fut = true
        var sikeres = false
        try {
            val o = Json.parseObject(opciok)
            // a lapon beírt IP/kód mentése (a „Csak feltöltés” kapcsolódás nélkül is ezt használja)
            o.str("ip")?.trim()?.takeIf { it.isNotEmpty() }?.let { ip ->
                p.edit().putString("ip", ip).putString("kod", (o.str("kod") ?: "").trim()).apply()
            }
            val indit = o.bool("indit") == true
            val szint = o.bool("szintezes") ?: true
            val tl = o.bool("timelapse") ?: false
            p.edit().putBoolean("szintezes", szint).putBoolean("timelapse", tl).apply()
            val k = kliens?.takeIf { it.kapcsolodva }
            if (indit && k == null) throw Exception("A nyomtatás indításához kapcsolódni kell a nyomtatóhoz. A „Csak feltöltés” kapcsolat nélkül is megy.")
            if (indit && k!!.allapot.nyomtat) throw Exception("A nyomtató éppen nyomtat – a fájlt feltöltheted, de most nem indítható.")

            // indításnál minden használt szálnak (T) kell tálca – különben a nyomtató a saját kiosztását használná
            var hr: List<Pair<Int, Talca>> = emptyList()
            if (indit) {
                k!!.canvasFrissites()
                val talcak = k.allapot.talcak
                val kert = (o.list("hasznaltT") ?: emptyList()).mapNotNull { (it as? Number)?.toInt() }
                @Suppress("UNCHECKED_CAST")
                val terkep = (o.list("slotMap") ?: emptyList()).mapNotNull { e ->
                    val m = e as? Map<String, Any?> ?: return@mapNotNull null
                    val t = m.int("t") ?: return@mapNotNull null
                    t to talcak.firstOrNull { it.canvasId == (m.int("canvasId") ?: 0) && it.trayId == m.int("trayId") }
                }.toMap()
                val hianyzo = kert.filter { terkep[it] == null }
                if (hianyzo.isNotEmpty()) throw Exception(
                    "Nincs tálca kiválasztva (vagy már nem elérhető): " + hianyzo.joinToString(", ") { "${it + 1}. rekesz (T$it)" } +
                        ". Frissítsd a tálcákat, és válassz mindegyikhez. A nyomtatás nem indult el."
                )
                val ures = kert.mapNotNull { t -> terkep[t]?.takeIf { it.ures }?.let { "${t + 1}. rekesz → ${it.cimke}" } }
                if (ures.isNotEmpty()) throw Exception("Üres tálca: ${ures.joinToString(", ")}. A nyomtatás nem indult el.")
                hr = kert.map { it to terkep[it]!! }
            }

            val nev = Gcode3mf.nyomtatoNev(eredetiNev)
            // feltöltés HTTP-n; nem kell hozzá MQTT (a token a hozzáférési kód, alapból 123456)
            val ip = k?.ip ?: (p.getString("ip", "") ?: "").ifBlank { throw Exception("Add meg a nyomtató IP-címét.") }
            val token = (k?.jelszo ?: "").ifBlank { (p.getString("kod", "") ?: "").ifBlank { "123456" } }
            val f = Feltolto(ip, token)
            feltolto = f
            var utolso = -1L
            f.feltolt(fajl, nev) { kesz, ossz ->
                val pct = kesz * 100 / ossz
                if (pct != utolso) { utolso = pct; kuld("halad", "kesz" to kesz, "ossz" to ossz) }
            }
            feltolto = null
            // színellenőrzés csak meglévő kapcsolattal (a nyomtatónak kell egy kis idő a fájl feldolgozásához)
            var r: NyomtatoFajl? = null
            if (k != null && k.kapcsolodva) {
                for (i in 0 until 8) {
                    try {
                        r = k.fajlReszletek(nev)
                        if (r != null && (r.szinek.isNotEmpty() || r.nyomtatasiIdoMp > 0)) break
                    } catch (_: Exception) {}
                    Thread.sleep(1500)
                }
            }
            kuld(
                "feltoltve", "nev" to nev, "ellenorizve" to (r != null), "ido" to (r?.nyomtatasiIdoMp ?: 0), "gramm" to (r?.filamentGramm ?: 0.0),
                "szinek" to (r?.szinek ?: emptyList()).map { mapOf("t" to it.t, "szin" to it.szin, "nev" to it.nev) },
            )
            if (indit) {
                k!!.nyomtatasIndit(nev, szint, tl, hr)
                kuld("elindult", "nev" to nev)
            }
            sikeres = true
        } catch (e: Exception) {
            val ok = when (e) {
                is java.net.ConnectException, is java.net.SocketTimeoutException, is java.net.NoRouteToHostException ->
                    "Nem érem el a nyomtatót. Ugyanazon a hálózaton vagy, vagy be van kapcsolva a Tailscale?"
                else -> e.message ?: "Ismeretlen hiba"
            }
            kuld("hiba", "uzenet" to ok)
        } finally {
            fut = false
            feltolto = null
            fajl.delete()
            if (sikeres) keslelteteBont()
        }
    }

    fun megszakit() { feltolto?.megszakitva = true }

    fun leallit() {
        megszakit()
        try { kliens?.leallit() } catch (_: Exception) {}
        kliens = null
    }

    // ------------------------------------------------------------------ segédek

    private fun kuld(tipus: String, vararg mezok: Pair<String, Any?>) {
        try { esemeny(Json.write(linkedMapOf<String, Any?>("tipus" to tipus).apply { putAll(mezok) })) } catch (_: Exception) {}
    }

    private fun hatter(f: () -> Unit) {
        Thread({
            try { f() } catch (e: Exception) { kuld("hiba", "uzenet" to (e.message ?: "Ismeretlen hiba")) }
        }, "cc2-kuldes").apply { isDaemon = true; start() }
    }
}
