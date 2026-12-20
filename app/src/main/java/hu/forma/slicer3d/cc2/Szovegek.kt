// MÁSOLAT: nincsmega71/CC2-Tavvezerlo – app/src/main/java/hu/tamas/cc2tavvezerlo/mag/Szovegek.kt
// Forrásállapot: v1.0.27 (27f6554); a Távvezérlő 3.2-ben (ac526ce) is változatlan.
// Ha a Távvezérlőben javítás készül ebben a fájlban, ide is át kell vinni. Itt csak a tartalék út használja
// (közvetlen küldés, ha a Távvezérlő nincs telepítve); a fő út a Távvezérlőnek adja át a fájlt.
package hu.forma.slicer3d.cc2

/** Magyar szövegek a nyomtató állapotkódjaihoz. */
object Szovegek {

    fun statusz(a: Allapot): String {
        if (a.kapcsolat != Kapcsolat.KAPCSOLODVA) {
            return when (a.kapcsolat) {
                Kapcsolat.NINCS -> "Nincs kapcsolat"
                Kapcsolat.KAPCSOLODIK -> "Kapcsolódás…"
                Kapcsolat.HIBA -> "Kapcsolati hiba"
                else -> ""
            }
        }
        if (a.statusz == 2) return alStatusz(a.alStatusz) ?: "Nyomtat"
        return fo(a.statusz)
    }

    fun fo(k: Int): String = when (k) {
        -1 -> "Várakozás az adatokra…"
        0 -> "Indul"
        1 -> "Készenlétben"
        2 -> "Nyomtat"
        3, 4 -> "Filament művelet"
        5 -> "Automatikus szintezés"
        6 -> "PID hangolás"
        7 -> "Rezonancia teszt"
        8 -> "Önellenőrzés"
        9 -> "Frissítés"
        10 -> "Tengelyek nullázása"
        11 -> "Fájlátvitel"
        12 -> "Timelapse videó készítése"
        13 -> "Extruder művelet"
        14 -> "Vészleállítás"
        15 -> "Áramszünet utáni folytatás"
        else -> "Ismeretlen állapot ($k)"
    }

    fun alStatusz(k: Int): String? = when (k) {
        1045, 1096 -> "Fúvóka melegítése"
        1405, 1906 -> "Tálca melegítése"
        2075 -> "Nyomtat"
        2077 -> "Kész!"
        2401, 2402 -> "Folytatás…"
        2501 -> "Szüneteltetés…"
        2502, 2505 -> "Szünetel"
        2503 -> "Leállítás…"
        2504 -> "Leállítva"
        2801, 2802 -> "Nullázás"
        2901, 2902 -> "Szintezés"
        1041 -> "Előkészítés"
        0 -> null
        else -> null
    }

    fun hibakod(k: Int): String = when (k) {
        109 -> "Elfogyott a filament"
        1000 -> "Hibás hozzáférési kód"
        1001 -> "Ismeretlen parancs"
        1002 -> "A mappa nem nyitható meg"
        1003 -> "Hibás paraméter"
        1004 -> "Nem sikerült a fájl írása (betelt a tárhely?)"
        1007 -> "Nem sikerült törölni"
        1008 -> "Üres válasz"
        1009 -> "A nyomtató foglalt, próbáld újra pár másodperc múlva"
        1010 -> "Nincs folyamatban nyomtatás"
        1011 -> "Másolási hiba"
        1012 -> "A nyomtatási feladat nem található"
        1021 -> "A fájl nem található a nyomtatón"
        1026 -> "Nincs szintezési adat – kapcsold be a szintezést"
        9000 -> "Feltöltési hiba (eltolás)"
        9001 -> "A fájl nem nyitható meg"
        9002 -> "Írási hiba a nyomtatón"
        9004 -> "Ellenőrzőösszeg hiba – töltsd fel újra"
        9007 -> "Az útvonal nem létezik"
        else -> "Hibakód: $k"
    }

    fun hibak(lista: List<Int>): String = lista.joinToString("\n") { hibakod(it) }

    /** 5025 mp -> "1 ó 23 p" */
    fun ido(mp: Int): String {
        if (mp <= 0) return "–"
        val o = mp / 3600
        val p = (mp % 3600) / 60
        return when {
            o > 0 -> "$o ó $p p"
            p > 0 -> "$p perc"
            else -> "< 1 perc"
        }
    }

    fun meret(b: Long): String = when {
        b >= 1_048_576 -> String.format("%.1f MB", b / 1_048_576.0)
        b >= 1024 -> String.format("%.0f kB", b / 1024.0)
        else -> "$b B"
    }

    fun sebessegNev(m: Int): String = when (m) {
        0 -> "Csendes"
        1 -> "Normál"
        2 -> "Sport"
        3 -> "Őrült"
        else -> "?"
    }
}

/** Színek közti távolság a legközelebbi tálca kiválasztásához. */
object Szinek {
    fun rgb(hex: String): IntArray {
        val h = hex.removePrefix("#")
        return try {
            intArrayOf(h.substring(0, 2).toInt(16), h.substring(2, 4).toInt(16), h.substring(4, 6).toInt(16))
        } catch (_: Exception) { intArrayOf(128, 128, 128) }
    }

    /** Súlyozott ("redmean") RGB-távolság. */
    fun tavolsag(a: String, b: String): Double {
        val x = rgb(a); val y = rgb(b)
        val rm = (x[0] + y[0]) / 2.0
        val dr = (x[0] - y[0]).toDouble(); val dg = (x[1] - y[1]).toDouble(); val db = (x[2] - y[2]).toDouble()
        return Math.sqrt((2 + rm / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rm) / 256) * db * db)
    }

    /**
     * Alapértelmezett hozzárendelés: minden G-kód színhez a legközelebbi színű, betöltött tálca,
     * azonos anyagtípust előnyben részesítve.
     */
    fun javaslat(szinek: List<FajlSzin>, talcak: List<Talca>): List<Pair<Int, Talca>> {
        val toltott = talcak.filter { !it.ures }
        if (toltott.isEmpty()) return emptyList()
        return szinek.map { sz ->
            val legjobb = toltott.minByOrNull { t ->
                val tipusBuntetes = if (sz.nev.isNotBlank() && t.tipus.isNotBlank() && !t.tipus.equals(sz.nev, true)) 500.0 else 0.0
                tavolsag(sz.szin, t.szin) + tipusBuntetes
            }!!
            sz.t to legjobb
        }
    }
}
