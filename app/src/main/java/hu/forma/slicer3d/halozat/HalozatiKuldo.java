package hu.forma.slicer3d.halozat;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.ConnectException;
import java.net.InetSocketAddress;
import java.net.NoRouteToHostException;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.net.URLEncoder;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * G-kód küldése hálózaton a nyomtatóra – Android-függőség nélkül (a gépen futó tesztek miatt).
 * Nyers Sockettel megy (az app titkosítatlan HTTP-t tilt, a Socketre ez nem vonatkozik), mint a CC2-feltöltő.
 *
 * Támogatott felületek:
 *  - moonraker: Klipper (Snapmaker U1, Voron, Sovol SV08, Neptune 4, QIDI…) – POST /server/files/upload
 *  - octoprint: OctoPrint – POST /api/files/local (X-Api-Key)
 *  - prusalink: Prusa MK4S / CORE One / MINI – PUT /api/v1/files/usb/&lt;név&gt; (X-Api-Key vagy Digest felhasználó/jelszó)
 */
public final class HalozatiKuldo {

    public interface Esemeny { void halad(long kesz, long ossz); }

    public static final class Beallitas {
        public String tipus = "moonraker";   // moonraker | octoprint | prusalink
        public String cim = "";              // IP vagy név, esetleg :port
        public String apiKulcs = "";
        public String felhasznalo = "";
        public String jelszo = "";
        public boolean indit = false;
    }

    public static final class Eredmeny {
        public final boolean ok; public final String uzenet; public final String info;
        Eredmeny(boolean ok, String uzenet, String info) { this.ok = ok; this.uzenet = uzenet; this.info = info; }
    }

    static final class Valasz {
        int kod; Map<String, String> fej = new LinkedHashMap<>(); String torzs = "";
    }

    private static final int KAPCSOLODAS_MS = 6000, OLVASAS_MS = 120000;
    private static final SecureRandom RND = new SecureRandom();

    private HalozatiKuldo() { }

    // ---------------- cím ----------------
    static String[] hostPort(String cim, int alapPort) {
        String c = cim == null ? "" : cim.trim();
        c = c.replaceFirst("(?i)^https?://", "");
        int per = c.indexOf('/'); if (per >= 0) c = c.substring(0, per);
        String host = c; int port = alapPort;
        int kp = c.lastIndexOf(':');
        if (kp > 0 && c.indexOf(':') == kp) {
            host = c.substring(0, kp);
            try { port = Integer.parseInt(c.substring(kp + 1)); } catch (NumberFormatException e) { port = alapPort; }
        }
        return new String[]{host, String.valueOf(port)};
    }

    static boolean vanPort(String cim) {
        String c = cim == null ? "" : cim.trim().replaceFirst("(?i)^https?://", "");
        int per = c.indexOf('/'); if (per >= 0) c = c.substring(0, per);
        return c.lastIndexOf(':') > 0;
    }

    // ---------------- kapcsolat-próba ----------------
    public static Eredmeny proba(Beallitas b) {
        try {
            switch (b.tipus) {
                case "moonraker": {
                    String[] cim = moonrakerCim(b);
                    Valasz v = keres(cim[0], Integer.parseInt(cim[1]), "GET", "/server/info", fejlec(b, null), null, 0, null, null);
                    if (v.kod == 401 || v.kod == 403) return new Eredmeny(false, "A nyomtató API-kulcsot kér (vagy hibás a kulcs).", null);
                    if (v.kod != 200) return new Eredmeny(false, "A nyomtató válasza: HTTP " + v.kod, null);
                    String allapot = jsonErtek(v.torzs, "klippy_state");
                    return new Eredmeny(true, "Kapcsolódva (Moonraker" + (allapot != null ? ", Klipper: " + allapot : "") + ")", cim[0] + ":" + cim[1]);
                }
                case "octoprint": {
                    String[] cim = hostPort(b.cim, 80);
                    Valasz v = keres(cim[0], Integer.parseInt(cim[1]), "GET", "/api/version", fejlec(b, null), null, 0, null, null);
                    if (v.kod == 401 || v.kod == 403) return new Eredmeny(false, "Hibás vagy hiányzó API-kulcs.", null);
                    if (v.kod != 200) return new Eredmeny(false, "A nyomtató válasza: HTTP " + v.kod, null);
                    String t = jsonErtek(v.torzs, "text");
                    return new Eredmeny(true, "Kapcsolódva (" + (t != null ? t : "OctoPrint") + ")", null);
                }
                case "prusalink": {
                    String[] cim = hostPort(b.cim, 80);
                    Valasz v = prusaKeres(b, cim, "GET", "/api/version", null, null, 0, null);
                    if (v.kod == 401 || v.kod == 403) return new Eredmeny(false, "Hibás API-kulcs vagy felhasználó/jelszó.", null);
                    if (v.kod != 200) return new Eredmeny(false, "A nyomtató válasza: HTTP " + v.kod, null);
                    String t = jsonErtek(v.torzs, "hostname");
                    return new Eredmeny(true, "Kapcsolódva (PrusaLink" + (t != null ? ", " + t : "") + ")", null);
                }
                default:
                    return new Eredmeny(false, "Ismeretlen küldési mód: " + b.tipus, null);
            }
        } catch (Exception e) {
            return new Eredmeny(false, hibaSzoveg(e), null);
        }
    }

    // ---------------- feltöltés ----------------
    public static Eredmeny kuld(Beallitas b, File fajl, String nev, Esemeny cb) {
        String tiszta = (nev == null ? "" : nev).replaceAll("[\\\\/:*?\"<>|\\r\\n]", "_").trim();
        if (tiszta.isEmpty()) tiszta = "nyomtatas.gcode";
        if (!tiszta.toLowerCase(Locale.ROOT).endsWith(".gcode")) tiszta += ".gcode";
        try {
            switch (b.tipus) {
                case "moonraker": {
                    String[] cim = moonrakerCim(b);
                    Map<String, String> mezok = new LinkedHashMap<>();
                    mezok.put("root", "gcodes");
                    if (b.indit) mezok.put("print", "true");
                    Valasz v = multipart(b, cim, "/server/files/upload", mezok, fajl, tiszta, cb);
                    if (v.kod == 401 || v.kod == 403) return new Eredmeny(false, "A nyomtató API-kulcsot kér (vagy hibás a kulcs).", null);
                    if (v.kod != 200 && v.kod != 201) return new Eredmeny(false, "A feltöltés nem sikerült: HTTP " + v.kod + rovid(v.torzs), null);
                    boolean elindult = v.torzs.contains("\"print_started\": true") || v.torzs.contains("\"print_started\":true");
                    if (b.indit && !elindult) return new Eredmeny(true, "Feltöltve, de a nyomtatás nem indult el (a gép foglalt vagy nincs kész). Indítsd a kijelzőn.", "feltoltve");
                    return new Eredmeny(true, b.indit ? "Feltöltve, a nyomtatás elindult." : "Feltöltve.", b.indit ? "elindult" : "feltoltve");
                }
                case "octoprint": {
                    String[] cim = hostPort(b.cim, 80);
                    Map<String, String> mezok = new LinkedHashMap<>();
                    if (b.indit) { mezok.put("select", "true"); mezok.put("print", "true"); }
                    Valasz v = multipart(b, cim, "/api/files/local", mezok, fajl, tiszta, cb);
                    if (v.kod == 401 || v.kod == 403) return new Eredmeny(false, "Hibás vagy hiányzó API-kulcs.", null);
                    if (v.kod == 409) return new Eredmeny(false, "A nyomtató éppen nyomtat, vagy nincs csatlakoztatva (HTTP 409).", null);
                    if (v.kod != 200 && v.kod != 201) return new Eredmeny(false, "A feltöltés nem sikerült: HTTP " + v.kod + rovid(v.torzs), null);
                    return new Eredmeny(true, b.indit ? "Feltöltve, a nyomtatás elindult." : "Feltöltve.", b.indit ? "elindult" : "feltoltve");
                }
                case "prusalink": {
                    String[] cim = hostPort(b.cim, 80);
                    Map<String, String> extra = new LinkedHashMap<>();
                    extra.put("Content-Type", "text/x.gcode");
                    extra.put("Overwrite", "?1");
                    extra.put("Print-After-Upload", b.indit ? "?1" : "?0");
                    String ut = "/api/v1/files/usb/" + URLEncoder.encode(tiszta, "UTF-8").replace("+", "%20");
                    Valasz v = prusaKeres(b, cim, "PUT", ut, extra, fajl, fajl.length(), cb);
                    if (v.kod == 401 || v.kod == 403) return new Eredmeny(false, "Hibás API-kulcs vagy felhasználó/jelszó.", null);
                    if (v.kod == 409) return new Eredmeny(false, "A nyomtató éppen nyomtat, vagy nincs pendrive (HTTP 409).", null);
                    if (v.kod == 404) return new Eredmeny(false, "A nyomtatóban nincs pendrive (HTTP 404).", null);
                    if (v.kod != 200 && v.kod != 201 && v.kod != 204) return new Eredmeny(false, "A feltöltés nem sikerült: HTTP " + v.kod + rovid(v.torzs), null);
                    return new Eredmeny(true, b.indit ? "Feltöltve, a nyomtatás elindult." : "Feltöltve.", b.indit ? "elindult" : "feltoltve");
                }
                default:
                    return new Eredmeny(false, "Ismeretlen küldési mód: " + b.tipus, null);
            }
        } catch (Exception e) {
            return new Eredmeny(false, hibaSzoveg(e), null);
        }
    }

    /** Moonraker: ha nincs port megadva, előbb a 80-as (Mainsail/Fluidd), aztán a 7125-ös portot próbálja. */
    private static String[] moonrakerCim(Beallitas b) throws IOException {
        if (vanPort(b.cim)) return hostPort(b.cim, 7125);
        String[] c80 = hostPort(b.cim, 80);
        for (int port : new int[]{80, 7125}) {
            try (Socket s = new Socket()) {
                s.connect(new InetSocketAddress(c80[0], port), KAPCSOLODAS_MS);
                return new String[]{c80[0], String.valueOf(port)};
            } catch (ConnectException e) { /* következő port */ }
        }
        throw new ConnectException("Sem a 80-as, sem a 7125-ös port nem válaszol");
    }

    private static Map<String, String> fejlec(Beallitas b, Map<String, String> extra) {
        Map<String, String> h = new LinkedHashMap<>();
        if (b.apiKulcs != null && !b.apiKulcs.trim().isEmpty()) h.put("X-Api-Key", b.apiKulcs.trim());
        if (extra != null) h.putAll(extra);
        return h;
    }

    private static Valasz multipart(Beallitas b, String[] cim, String ut, Map<String, String> mezok, File fajl, String nev, Esemeny cb) throws IOException {
        String hatar = "----UniverzalSlicer" + Long.toHexString(RND.nextLong());
        StringBuilder eleje = new StringBuilder();
        for (Map.Entry<String, String> m : mezok.entrySet())
            eleje.append("--").append(hatar).append("\r\nContent-Disposition: form-data; name=\"").append(m.getKey()).append("\"\r\n\r\n").append(m.getValue()).append("\r\n");
        eleje.append("--").append(hatar).append("\r\nContent-Disposition: form-data; name=\"file\"; filename=\"")
                .append(nev.replace("\"", "_")).append("\"\r\nContent-Type: application/octet-stream\r\n\r\n");
        byte[] e1 = eleje.toString().getBytes(StandardCharsets.UTF_8);
        byte[] e2 = ("\r\n--" + hatar + "--\r\n").getBytes(StandardCharsets.UTF_8);
        Map<String, String> h = fejlec(b, null);
        h.put("Content-Type", "multipart/form-data; boundary=" + hatar);
        return keres(cim[0], Integer.parseInt(cim[1]), "POST", ut, h, fajl, e1.length + fajl.length() + e2.length, new byte[][]{e1, e2}, cb);
    }

    /** PrusaLink: X-Api-Key, vagy HTTP Digest (felhasználó/jelszó) – a nonce-ot egy előzetes GET-tel kérjük. */
    private static Valasz prusaKeres(Beallitas b, String[] cim, String modszer, String ut, Map<String, String> extra, File fajl, long hossz, Esemeny cb) throws IOException {
        String host = cim[0]; int port = Integer.parseInt(cim[1]);
        boolean digest = (b.apiKulcs == null || b.apiKulcs.trim().isEmpty()) && b.felhasznalo != null && !b.felhasznalo.isEmpty();
        Map<String, String> h = fejlec(b, extra);
        if (!digest) return keres(host, port, modszer, ut, h, fajl, hossz, null, cb);
        Valasz elso = keres(host, port, "GET", "/api/version", new LinkedHashMap<>(), null, 0, null, null);
        String kihivas = elso.fej.get("www-authenticate");
        if (elso.kod != 401 || kihivas == null || !kihivas.toLowerCase(Locale.ROOT).startsWith("digest")) {
            return keres(host, port, modszer, ut, h, fajl, hossz, null, cb);
        }
        h.put("Authorization", digestFejlec(kihivas, b.felhasznalo, b.jelszo == null ? "" : b.jelszo, modszer, ut));
        return keres(host, port, modszer, ut, h, fajl, hossz, null, cb);
    }

    static String digestFejlec(String kihivas, String felh, String jelszo, String modszer, String ut) {
        String realm = param(kihivas, "realm"), nonce = param(kihivas, "nonce"), qop = param(kihivas, "qop"), opaque = param(kihivas, "opaque");
        String ha1 = md5(felh + ":" + realm + ":" + jelszo), ha2 = md5(modszer + ":" + ut);
        StringBuilder s = new StringBuilder("Digest username=\"").append(felh).append("\", realm=\"").append(realm)
                .append("\", nonce=\"").append(nonce).append("\", uri=\"").append(ut).append("\"");
        if (qop != null && qop.contains("auth")) {
            String cnonce = Long.toHexString(RND.nextLong()), nc = "00000001";
            s.append(", qop=auth, nc=").append(nc).append(", cnonce=\"").append(cnonce).append("\", response=\"")
                    .append(md5(ha1 + ":" + nonce + ":" + nc + ":" + cnonce + ":auth:" + ha2)).append("\"");
        } else {
            s.append(", response=\"").append(md5(ha1 + ":" + nonce + ":" + ha2)).append("\"");
        }
        if (opaque != null) s.append(", opaque=\"").append(opaque).append("\"");
        return s.toString();
    }

    private static String param(String s, String nev) {
        Matcher m = Pattern.compile(nev + "=(\"([^\"]*)\"|([^,\\s]+))", Pattern.CASE_INSENSITIVE).matcher(s);
        if (!m.find()) return null;
        return m.group(2) != null ? m.group(2) : m.group(3);
    }

    static String md5(String s) {
        try {
            byte[] d = MessageDigest.getInstance("MD5").digest(s.getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder();
            for (byte x : d) sb.append(String.format("%02x", x));
            return sb.toString();
        } catch (Exception e) { throw new RuntimeException(e); }
    }

    // ---------------- HTTP/1.1 nyers Sockettel ----------------
    /** @param keret multipart esetén a fájl előtti és utáni bájtok; null: a törzs maga a fájl (vagy üres) */
    static Valasz keres(String host, int port, String modszer, String ut, Map<String, String> fej, File fajl, long hossz, byte[][] keret, Esemeny cb) throws IOException {
        try (Socket s = new Socket()) {
            s.connect(new InetSocketAddress(host, port), KAPCSOLODAS_MS);
            s.setSoTimeout(OLVASAS_MS);
            OutputStream o = new java.io.BufferedOutputStream(s.getOutputStream(), 65536);
            StringBuilder k = new StringBuilder();
            k.append(modszer).append(' ').append(ut).append(" HTTP/1.1\r\n");
            k.append("Host: ").append(host).append(port == 80 ? "" : ":" + port).append("\r\n");
            k.append("User-Agent: UniverzalSlicer\r\nAccept: application/json\r\nConnection: close\r\n");
            for (Map.Entry<String, String> e : fej.entrySet()) k.append(e.getKey()).append(": ").append(e.getValue()).append("\r\n");
            if (fajl != null || "POST".equals(modszer) || "PUT".equals(modszer)) k.append("Content-Length: ").append(hossz).append("\r\n");
            k.append("\r\n");
            o.write(k.toString().getBytes(StandardCharsets.UTF_8));
            if (fajl != null) {
                long kesz = 0, utolso = 0;
                if (keret != null) { o.write(keret[0]); kesz += keret[0].length; }
                byte[] buf = new byte[65536];
                try (InputStream in = new FileInputStream(fajl)) {
                    int n;
                    while ((n = in.read(buf)) > 0) {
                        o.write(buf, 0, n); kesz += n;
                        if (cb != null && (kesz - utolso > hossz / 100 || kesz - utolso > 1 << 20)) { cb.halad(kesz, hossz); utolso = kesz; }
                    }
                }
                if (keret != null) { o.write(keret[1]); kesz += keret[1].length; }
                if (cb != null) cb.halad(kesz, hossz);
            }
            o.flush();
            return olvas(s.getInputStream());
        }
    }

    private static Valasz olvas(InputStream in) throws IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        byte[] buf = new byte[8192]; int n;
        while ((n = in.read(buf)) > 0 && b.size() < 2 << 20) b.write(buf, 0, n);
        String t = new String(b.toByteArray(), StandardCharsets.ISO_8859_1);
        Valasz v = new Valasz();
        int vege = t.indexOf("\r\n\r\n");
        String fej = vege >= 0 ? t.substring(0, vege) : t;
        String torzs = vege >= 0 ? t.substring(vege + 4) : "";
        String[] sorok = fej.split("\r\n");
        Matcher m = Pattern.compile("^HTTP/\\d(?:\\.\\d)? (\\d{3})").matcher(sorok.length > 0 ? sorok[0] : "");
        if (!m.find()) throw new IOException("Érvénytelen válasz a nyomtatótól");
        v.kod = Integer.parseInt(m.group(1));
        for (int i = 1; i < sorok.length; i++) {
            int kp = sorok[i].indexOf(':');
            if (kp > 0) v.fej.put(sorok[i].substring(0, kp).trim().toLowerCase(Locale.ROOT), sorok[i].substring(kp + 1).trim());
        }
        if ("chunked".equalsIgnoreCase(v.fej.get("transfer-encoding"))) torzs = darabolt(torzs);
        v.torzs = new String(torzs.getBytes(StandardCharsets.ISO_8859_1), StandardCharsets.UTF_8);
        return v;
    }

    private static String darabolt(String t) {
        StringBuilder sb = new StringBuilder(); int i = 0;
        while (i < t.length()) {
            int sv = t.indexOf("\r\n", i); if (sv < 0) break;
            int meret;
            try { meret = Integer.parseInt(t.substring(i, sv).split(";")[0].trim(), 16); } catch (NumberFormatException e) { break; }
            if (meret == 0) break;
            int k = sv + 2; if (k + meret > t.length()) { sb.append(t.substring(k)); break; }
            sb.append(t, k, k + meret); i = k + meret + 2;
        }
        return sb.toString();
    }

    private static String jsonErtek(String json, String kulcs) {
        Matcher m = Pattern.compile("\"" + Pattern.quote(kulcs) + "\"\\s*:\\s*\"([^\"]*)\"").matcher(json == null ? "" : json);
        return m.find() ? m.group(1) : null;
    }

    private static String rovid(String t) {
        if (t == null || t.trim().isEmpty()) return "";
        String r = t.trim().replaceAll("\\s+", " ");
        return " – " + (r.length() > 160 ? r.substring(0, 160) + "…" : r);
    }

    static String hibaSzoveg(Exception e) {
        if (e instanceof UnknownHostException) return "Ismeretlen cím – ellenőrizd az IP-címet.";
        if (e instanceof ConnectException) return "A nyomtató nem válaszol ezen a címen (be van kapcsolva, ugyanazon a hálózaton van?).";
        if (e instanceof NoRouteToHostException) return "A nyomtató nem érhető el ebből a hálózatból.";
        if (e instanceof SocketTimeoutException) return "Időtúllépés – a nyomtató nem válaszolt.";
        return "Hiba: " + (e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage());
    }
}
