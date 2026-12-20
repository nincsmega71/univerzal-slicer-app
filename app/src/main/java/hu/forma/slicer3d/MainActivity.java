package hu.forma.slicer3d;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.provider.DocumentsContract;
import android.provider.OpenableColumns;
import android.util.Base64;
import android.view.ViewGroup;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Univerzal Slicer (korábban Modellnéző 3D Pro 3.5.1) – Android-héj.
 * A 3.5.1-es APK-ból visszafejtett logika, az ATNEZES.md 3.x pontjainak javításaival.
 */
public class MainActivity extends Activity {

    /** Tartalék, ha a csomagadat nem olvasható; az igazi verzió mindig a build.gradle versionName-je. */
    static final String VERSION = "1.0.0";

    /** Az app aktuális verziója (build.gradle → versionName), pl. „1.0.0”. */
    String appVerzio() {
        try {
            String v = getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
            return v == null || v.isEmpty() ? VERSION : v;
        } catch (Exception e) {
            return VERSION;
        }
    }
    private static final String HOST = "appassets.androidplatform.net";
    private static final String BASE = "https://" + HOST + "/";
    static final String MEGOSZTAS_AUTH = "hu.forma.univerzalslicer.fajlok";

    /** A betöltendő oldal; a szeletelő Activity felülírja. */
    protected String startPage() { return "index.html"; }
    private String startUrl() { return BASE + startPage(); }
    private File sajatGepMappa() { File d = new File(getFilesDir(), "gepek"); d.mkdirs(); return d; }
    /** Csak az OrcaSlicer profiljai tölthetők le (Nyomtató lap). */
    private static final String ORCA_PROFILOK = "https://raw.githubusercontent.com/SoftFever/OrcaSlicer/main/resources/profiles/";
    private final ExecutorService letoltoSzalak = Executors.newFixedThreadPool(8);
    private static final long LIMIT = 100L * 1024 * 1024;   // 100 MiB
    private static final int MAX_FILES = 40;
    private static final int MAX_SOURCES = 120;

    private static final int REQ_PICK = 20;
    private static final int REQ_SAVE = 21;
    private static final int REQ_PORTABLE = 22;

    private static final int BG = Color.rgb(13, 21, 30);

    /** Egy megnyitáskor érkezett fájlcsomag; a 100 MiB-os korlát a csomagra együtt vonatkozik (javítás 3.5). */
    private static final class Batch {
        final ConcurrentHashMap<String, Long> read = new ConcurrentHashMap<>();
        long total() {
            long t = 0;
            for (Long v : read.values()) t += v;
            return t;
        }
    }

    private static final class Source {
        final Uri uri;
        final Batch batch;
        Source(Uri uri, Batch batch) { this.uri = uri; this.batch = batch; }
    }

    private WebView web;
    private boolean ready;
    private boolean autoteszt;
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private final Bridge bridge = new Bridge();

    /**
     * /local/&lt;UUID&gt; → fájl. A régi változat első olvasás után törölte (egyszer olvasható volt);
     * most többször is olvasható, a legrégebbiek automatikusan kiesnek (javítás 3.4).
     */
    private final Map<String, Source> sources = Collections.synchronizedMap(
            new LinkedHashMap<String, Source>(16, 0.75f, false) {
                @Override protected boolean removeEldestEntry(Map.Entry<String, Source> e) {
                    return size() > MAX_SOURCES;
                }
            });

    // ---------------------------------------------------------------- életciklus

    @Override
    public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().setStatusBarColor(BG);
        getWindow().setNavigationBarColor(BG);
        try {
            web = new WebView(this);
            web.setBackgroundColor(BG);
            setContentView(web);
            WebSettings s = web.getSettings();
            s.setJavaScriptEnabled(true);
            s.setDomStorageEnabled(true);
            s.setAllowContentAccess(false);
            s.setAllowFileAccess(false);
            s.setBlockNetworkLoads(true);
            s.setSaveFormData(false);
            s.setCacheMode(WebSettings.LOAD_NO_CACHE);
            web.setOverScrollMode(WebView.OVER_SCROLL_NEVER);
            web.setWebChromeClient(new WebChromeClient());
            web.setWebViewClient(new Client());
            web.addJavascriptInterface(bridge, "FormaAndroid");
            autoteszt = getIntent().getBooleanExtra("autoteszt", false);
            web.loadUrl(startUrl());
        } catch (Throwable t) {
            unavailable();
        }
    }

    /** Javítás 3.2: singleTask mellett az újabb megnyitás ide érkezik, nem indul új példány. */
    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (ready && web != null) receive(intent);
    }

    @Override protected void onPause() { if (web != null) web.onPause(); super.onPause(); }
    /** Háttérbe kerüléskor a CC2-kapcsolat bomlik (a CC2 legfeljebb 4 klienst enged), kivéve futó feltöltésnél. */
    @Override protected void onStop() { if (cc2 != null) cc2.bontHaNemFut(); super.onStop(); }
    @Override protected void onResume() { super.onResume(); if (web != null) web.onResume(); }

    /**
     * A megosztott fájlok mappája. Csak a 10 percnél régebbi fájlokat törli: ha a fogadó app (pl. a Távvezérlő)
     * még olvassa az előzőt egy gyors, egymás utáni küldésnél, az ne vesszen el.
     */
    File megosztasMappa() {
        File dir = new File(getCacheDir(), "megosztas");
        File[] regiek = dir.listFiles();
        long hatar = System.currentTimeMillis() - 10 * 60 * 1000L;
        if (regiek != null) for (File f : regiek) if (f.lastModified() < hatar) //noinspection ResultOfMethodCallIgnored
            f.delete();
        //noinspection ResultOfMethodCallIgnored
        dir.mkdirs();
        return dir;
    }

    static final String TAVVEZERLO_CSOMAG = "hu.tamas.cc2tavvezerlo";
    static final String TAVVEZERLO_ACTION = "hu.tamas.cc2tavvezerlo.action.NYOMTATAS";
    static final String TAVVEZERLO_EXTRA = "hu.tamas.cc2tavvezerlo.extra.";

    private hu.forma.slicer3d.halozat.HalozatiKuldo.Beallitas halozatBeallitas(String json) {
        hu.forma.slicer3d.halozat.HalozatiKuldo.Beallitas b = new hu.forma.slicer3d.halozat.HalozatiKuldo.Beallitas();
        try {
            org.json.JSONObject o = new org.json.JSONObject(json == null ? "{}" : json);
            b.tipus = o.optString("tipus", "moonraker");
            b.cim = o.optString("cim", "");
            b.apiKulcs = o.optString("apiKulcs", "");
            b.felhasznalo = o.optString("felhasznalo", "");
            b.jelszo = o.optString("jelszo", "");
            b.indit = o.optBoolean("indit", false);
        } catch (Exception ignored) { }
        return b;
    }

    private void halozatEsemeny(String json) {
        runOnUiThread(() -> {
            if (web != null) web.evaluateJavascript("window.halozatEsemeny&&window.halozatEsemeny(" + org.json.JSONObject.quote(json) + ")", null);
        });
    }

    /** Közvetlen küldés a CC2-re (tartalék út, ha a Távvezérlő nincs telepítve; első híváskor jön létre). */
    private hu.forma.slicer3d.cc2.Cc2Kuldo cc2;
    private synchronized hu.forma.slicer3d.cc2.Cc2Kuldo cc2() {
        if (cc2 == null) cc2 = new hu.forma.slicer3d.cc2.Cc2Kuldo(getApplicationContext(), json -> {
            runOnUiThread(() -> {
                if (web != null) web.evaluateJavascript("window.cc2Esemeny&&window.cc2Esemeny(" + org.json.JSONObject.quote(json) + ")", null);
            });
            return kotlin.Unit.INSTANCE;
        });
        return cc2;
    }

    @Override
    protected void onDestroy() {
        if (cc2 != null) cc2.leallit();
        io.shutdown();
        bridge.cleanup();
        if (web != null) {
            if (web.getParent() instanceof ViewGroup) ((ViewGroup) web.getParent()).removeView(web);
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (web == null) { finish(); return; }
        web.evaluateJavascript("window.handleBack&&window.handleBack()", v -> {
            if (!"true".equals(v)) finish();
        });
    }

    // ---------------------------------------------------------------- WebView

    private final class Client extends WebViewClient {
        @Override
        public void onPageFinished(WebView view, String url) {
            if (!ready && startUrl().equals(url)) {
                ready = true;
                if (autoteszt) view.evaluateJavascript("window.AUTOTESZT=true", null);
                receive(getIntent());
            }
        }

        @Override
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            if (view == web) {
                if (!detail.didCrash()) {
                    // Javítás 3.8: memóriahiány miatt a rendszer állította le → csendes újraindítás
                    web = null;
                    view.destroy();
                    setIntent(new Intent());
                    recreate();
                } else {
                    unavailable();
                }
            }
            return true;
        }

        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
            return resource(req.getUrl());
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
            return true;
        }
    }

    private WebResourceResponse resource(Uri url) {
        if (!"https".equals(url.getScheme()) || !HOST.equals(url.getHost())) return error();
        String path = url.getPath();
        if (path == null || path.contains("..") || path.endsWith("portable.html")) return error();
        // letöltött profilok (Nyomtató lap): /letoltes/<i>.json (ideiglenes), /sajatgepek/<név>.json (tartós)
        if (path.matches("/letoltes/[0-9]+\\.json") || path.matches("/sajatgepek/[a-zA-Z0-9_.-]+\\.json")) {
            try {
                File f = path.startsWith("/letoltes/") ? new File(new File(getCacheDir(), "letoltes"), path.substring(10)) : new File(sajatGepMappa(), path.substring(12));
                if (!f.isFile()) return new WebResourceResponse("application/json", "utf-8", 404, "Not Found", Collections.singletonMap("Cache-Control", "no-store"), new ByteArrayInputStream(new byte[0]));
                return new WebResourceResponse("application/json", "utf-8", 200, "OK", Collections.singletonMap("Cache-Control", "no-store"), new FileInputStream(f));
            } catch (Exception e) { return error(); }
        }
        try {
            Source src = sources.get(path);
            if (src != null) {
                InputStream in = getContentResolver().openInputStream(src.uri);
                if (in == null) return error();
                return new WebResourceResponse("application/octet-stream", null, 200, "OK",
                        Collections.singletonMap("Cache-Control", "no-store"),
                        new Limited(in, path, src.batch));
            }
            if (!path.matches("/[a-zA-Z0-9._/-]+")) return error();
            String mime = path.endsWith(".html") ? "text/html"
                    : path.endsWith(".css") ? "text/css"
                    : path.endsWith(".js") ? "application/javascript"
                    : path.endsWith(".wasm") ? "application/wasm"
                    : "text/plain";
            return new WebResourceResponse(mime, mime.endsWith("wasm") ? null : "utf-8",
                    getAssets().open(path.substring(1)));
        } catch (Exception e) {
            return error();
        }
    }

    private static WebResourceResponse error() {
        return new WebResourceResponse("text/plain", "utf-8", 404, "Not found",
                Collections.<String, String>emptyMap(), new ByteArrayInputStream(new byte[0]));
    }

    /** Olvasás közben számol; fájlonként és a csomagra együtt is legfeljebb 100 MiB. */
    private static final class Limited extends FilterInputStream {
        private final String key;
        private final Batch batch;
        private long n;

        Limited(InputStream in, String key, Batch batch) {
            super(in);
            this.key = key;
            this.batch = batch;
        }

        private int count(int k) throws IOException {
            if (k > 0) {
                n += k;
                batch.read.merge(key, n, Math::max);
                if (n > LIMIT || batch.total() > LIMIT) throw new IOException("Túl nagy fájl");
            }
            return k;
        }

        @Override public int read() throws IOException {
            int b = in.read();
            if (b >= 0) count(1);
            return b;
        }

        @Override public int read(byte[] buf, int off, int len) throws IOException {
            return count(in.read(buf, off, len));
        }
    }

    // ---------------------------------------------------------------- fájlok fogadása

    private void receive(Intent intent) {
        if (intent == null) return;
        List<Uri> list = new ArrayList<>();
        try {
            String action = intent.getAction();
            if (Intent.ACTION_VIEW.equals(action)) {
                list.add(intent.getData());
            } else if (Intent.ACTION_SEND.equals(action)) {
                Uri u = intent.getParcelableExtra(Intent.EXTRA_STREAM);
                if (u == null && intent.getClipData() != null && intent.getClipData().getItemCount() > 0)
                    u = intent.getClipData().getItemAt(0).getUri();
                list.add(u);
            } else if (Intent.ACTION_SEND_MULTIPLE.equals(action)) {
                ArrayList<Uri> l = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
                if (l != null) list.addAll(l);
            }
            // A már feldolgozott intent ne töltődjön be újra (pl. képernyőforgatás, újraindítás után)
            setIntent(new Intent());
            if (!list.isEmpty()) readNames(list);
        } catch (Exception e) {
            note("Nyisd meg a fájlt a Megnyitás gombbal.");
        }
    }

    private void readNames(List<Uri> uris) {
        if (uris.size() > MAX_FILES) {
            note("Egyszerre legfeljebb " + MAX_FILES + " fájlt válassz.");
            return;
        }
        io.execute(() -> {
            try {
                Batch batch = new Batch();
                JSONArray arr = new JSONArray();
                long total = 0;
                for (Uri u : uris) {
                    if (!valid(u)) continue;
                    String name = u.getLastPathSegment();
                    long size = -1;
                    try (Cursor c = getContentResolver().query(u,
                            new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE}, null, null, null)) {
                        if (c != null && c.moveToFirst()) {
                            int ni = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                            int si = c.getColumnIndex(OpenableColumns.SIZE);
                            if (ni != -1 && !c.isNull(ni)) name = c.getString(ni);
                            if (si != -1 && !c.isNull(si)) size = c.getLong(si);
                        }
                    } catch (Exception ignored) { }
                    if (name == null) name = "modell";
                    if (name.length() > 280) name = name.substring(name.length() - 280);
                    total += Math.max(size, 0);
                    if (size > LIMIT || total > LIMIT) {
                        note("A fájlok összesen legfeljebb 100 MiB-osak lehetnek.");
                        return;
                    }
                    String key = "/local/" + UUID.randomUUID();
                    sources.put(key, new Source(u, batch));
                    arr.put(new JSONObject().put("name", name).put("size", size).put("url", key));
                }
                if (arr.length() == 0) {
                    note("Nincs olvasható fájl. Használd a Megnyitás gombot.");
                    return;
                }
                String b64 = Base64.encodeToString(arr.toString().getBytes("UTF-8"), Base64.NO_WRAP);
                runOnUiThread(() -> {
                    if (!isDestroyed() && web != null)
                        web.evaluateJavascript("window.receiveFiles('" + b64 + "')", null);
                });
            } catch (Exception e) {
                note("A fájlt nem sikerült beolvasni.");
            }
        });
    }

    private boolean valid(Uri u) {
        return u != null && "content".equals(u.getScheme()) && u.getAuthority() != null;
    }

    // ---------------------------------------------------------------- mentés

    @Override
    @SuppressWarnings("deprecation")
    protected void onActivityResult(int req, int res, Intent data) {
        super.onActivityResult(req, res, data);
        if (req == REQ_PORTABLE) {
            if (res == RESULT_OK && data != null && valid(data.getData()))
                io.execute(() -> savePortableTo(data.getData()));
        } else if (req == REQ_SAVE) {
            if (res == RESULT_OK && data != null && valid(data.getData()))
                io.execute(() -> bridge.copyTo(data.getData()));
            else
                bridge.cleanup();
        } else if (req == REQ_PICK) {
            if (res == RESULT_OK && data != null) {
                List<Uri> list = new ArrayList<>();
                if (data.getClipData() != null) {
                    for (int i = 0; i < data.getClipData().getItemCount(); i++)
                        list.add(data.getClipData().getItemAt(i).getUri());
                } else {
                    list.add(data.getData());
                }
                readNames(list);
            } else if (web != null) {
                web.evaluateJavascript("window.fileCancelled&&window.fileCancelled()", null);
            }
        }
    }

    private void savePortableTo(Uri target) {
        try (InputStream in = getAssets().open("portable.html")) {
            Uri t = checkedSaveTarget(target, ".html");
            java.io.ByteArrayOutputStream buf = new java.io.ByteArrayOutputStream();
            copy(in, buf);
            // az offline nézegetőbe az aktuális verziószám kerül
            byte[] html = buf.toString("UTF-8").replace("__VERZIO__", appVerzio()).getBytes("UTF-8");
            try (OutputStream out = getContentResolver().openOutputStream(t, "wt")) {
                if (out == null) throw new IOException();
                out.write(html);
                out.flush();
            }
            note("Az offline nézegetőt elmentettem. Nyisd meg a Chrome-ban.");
        } catch (Exception e) {
            note("A mentés sikertelen.");
        }
    }

    private static void copy(InputStream in, OutputStream out) throws IOException {
        byte[] buf = new byte[65536];
        int n;
        while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
        out.flush();
    }

    /** Ha a fájlkezelő elrontotta a kiterjesztést, megpróbálja átnevezni (legfeljebb kétszer). */
    private Uri checkedSaveTarget(Uri uri, String suffix) throws IOException {
        ContentResolver cr = getContentResolver();
        String[] cols = {OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE};
        for (int attempt = 0; attempt < 2; attempt++) {
            String name = null;
            long size = -1;
            try (Cursor c = cr.query(uri, cols, null, null, null)) {
                if (c != null && c.moveToFirst()) {
                    int ni = c.getColumnIndex(cols[0]);
                    int si = c.getColumnIndex(cols[1]);
                    if (ni >= 0 && !c.isNull(ni)) name = c.getString(ni);
                    if (si >= 0 && !c.isNull(si)) size = c.getLong(si);
                }
            }
            if (name == null) break;
            if (name.length() > suffix.length() && name.toLowerCase(Locale.ROOT).endsWith(suffix)) return uri;
            if (attempt != 0 || size != 0 || !DocumentsContract.isDocumentUri(this, uri)) break;
            String base = name.replaceAll("[. ]+$", "")
                    .replaceFirst("(?i)(\\.(stl|3mf|amf|step|stp|iges|igs|brep|obj|glb|gltf|fbx|dae|3ds|ply|off|vtk|zip|pdf|csv|png|html|bin))+$", "");
            if (base.trim().isEmpty()) break;
            Uri renamed = DocumentsContract.renameDocument(cr, uri, base + suffix);
            if (renamed == null) break;
            uri = renamed;
        }
        throw new IOException("Hibás fájlkiterjesztés");
    }

    // ---------------------------------------------------------------- segédek

    private void note(String msg) {
        runOnUiThread(() -> {
            if (!isDestroyed()) Toast.makeText(this, msg, Toast.LENGTH_LONG).show();
        });
    }

    private void unavailable() {
        WebView old = web;
        web = null;
        ready = false;
        int pad = (int) (getResources().getDisplayMetrics().density * 20);

        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(android.view.Gravity.CENTER_VERTICAL);
        box.setBackgroundColor(BG);
        box.setPadding(pad, pad, pad, pad);

        TextView title = new TextView(this);
        title.setText("Univerzal Slicer");
        title.setTextSize(22);
        title.setTextColor(Color.rgb(101, 239, 210));
        box.addView(title);

        TextView text = new TextView(this);
        text.setText("Az Android WebView leállt vagy nem érhető el. Frissítsd az Android System WebView-t és a Chrome-ot, majd próbáld újra. Nagy modell esetén próbálj kisebb fájlt.\n\nA teljes nézegetőt egyetlen HTML-fájlként is elmentheted. Nyisd meg a letöltött fájlt a Chrome-ban.");
        text.setTextSize(16);
        text.setTextColor(Color.WHITE);
        text.setPadding(0, pad, 0, pad);
        box.addView(text);

        Button save = new Button(this);
        save.setAllCaps(false);
        save.setText("Offline HTML mentése");
        save.setOnClickListener(v -> bridge.savePortable());
        box.addView(save);

        Button restart = new Button(this);
        restart.setAllCaps(false);
        restart.setText("Újraindítás");
        restart.setOnClickListener(v -> { setIntent(new Intent()); recreate(); });
        box.addView(restart);

        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        scroll.addView(box);
        setContentView(scroll);
        if (old != null) old.destroy();
    }

    // ---------------------------------------------------------------- JS-híd

    final class Bridge {
        private File pending;
        private FileOutputStream out;
        private long bytes;
        private String expectedSuffix;

        @JavascriptInterface
        @SuppressWarnings("deprecation")
        public void choose() {
            runOnUiThread(() -> {
                Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT)
                        .addCategory(Intent.CATEGORY_OPENABLE)
                        .setType("*/*")
                        .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                try {
                    startActivityForResult(i, REQ_PICK);
                } catch (Exception e) {
                    note("Nem található Android-fájlkezelő.");
                }
            });
        }

        @JavascriptInterface
        @SuppressWarnings("deprecation")
        public void savePortable() {
            runOnUiThread(() -> {
                Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT)
                        .addCategory(Intent.CATEGORY_OPENABLE)
                        .setType("text/html")
                        .putExtra(Intent.EXTRA_TITLE, "Univerzal_Slicer_" + appVerzio() + ".html");
                try {
                    startActivityForResult(i, REQ_PORTABLE);
                } catch (Exception e) {
                    note("Nem található Android-fájlkezelő.");
                }
            });
        }

        @JavascriptInterface
        public synchronized boolean startSave() {
            if (pending != null) return false;
            try {
                pending = File.createTempFile("forma-", ".part", getCacheDir());
                out = new FileOutputStream(pending);
                bytes = 0;
                return true;
            } catch (Exception e) {
                cleanup();
                return false;
            }
        }

        @JavascriptInterface
        public synchronized boolean appendSave(String chunk) {
            if (out == null) return false;
            try {
                if (chunk.length() > 350000) throw new IOException();
                byte[] b = Base64.decode(chunk, Base64.DEFAULT);
                bytes += b.length;
                if (bytes > LIMIT) throw new IOException();
                out.write(b);
                return true;
            } catch (Exception e) {
                cleanup();
                return false;
            }
        }

        @JavascriptInterface
        @SuppressWarnings("deprecation")
        public synchronized boolean finishSave(String name, String mime) {
            if (out == null) return false;
            try {
                out.close();
                out = null;
                if (mime == null || !(mime.matches("image/png|application/pdf|application/zip|model/3mf")
                        || mime.equals("text/csv")))
                    mime = "application/octet-stream";
                String clean = (name == null ? "" : name).replaceAll("[^\\p{L}\\p{N}_. -]", "_");
                int dot = clean.lastIndexOf('.');
                if (dot < 1 || dot == clean.length() - 1) {
                    cleanup();
                    return false;
                }
                expectedSuffix = clean.substring(dot).toLowerCase(Locale.ROOT);
                final String m = mime;
                runOnUiThread(() -> {
                    Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT)
                            .addCategory(Intent.CATEGORY_OPENABLE)
                            .setType(m)
                            .putExtra(Intent.EXTRA_TITLE, clean);
                    try {
                        startActivityForResult(i, REQ_SAVE);
                    } catch (Exception e) {
                        cleanup();
                        note("A mentés nem indítható el.");
                    }
                });
                return true;
            } catch (Exception e) {
                cleanup();
                return false;
            }
        }

        /** Szeletelő megnyitása; a nézegetőben megnyitott fájlokat (receiveFiles JSON, base64) átadja. */
        @JavascriptInterface
        public void openSlicer(String b64) {
            ArrayList<Uri> uris = new ArrayList<>();
            try {
                if (b64 != null && !b64.isEmpty()) {
                    JSONArray arr = new JSONArray(new String(Base64.decode(b64, Base64.DEFAULT), "UTF-8"));
                    for (int i = 0; i < arr.length(); i++) {
                        Source src = sources.get(arr.getJSONObject(i).optString("url"));
                        if (src != null) uris.add(src.uri);
                    }
                }
            } catch (Exception ignored) { }
            runOnUiThread(() -> {
                Intent i = new Intent(MainActivity.this, SzeletelesActivity.class);
                if (!uris.isEmpty()) {
                    i.setAction(Intent.ACTION_SEND_MULTIPLE);
                    i.putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris);
                    android.content.ClipData clip = android.content.ClipData.newRawUri("modell", uris.get(0));
                    for (int k = 1; k < uris.size(); k++) clip.addItem(new android.content.ClipData.Item(uris.get(k)));
                    i.setClipData(clip);
                    i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                }
                startActivity(i);
            });
        }

        @JavascriptInterface
        public void closeSlicer() { runOnUiThread(MainActivity.this::finish); }

        /** A Nyomtató lap megnyitása (Műhely → Fájl és beállítások → Nyomtató). */
        @JavascriptInterface
        public void openNyomtato() { runOnUiThread(() -> startActivity(new Intent(MainActivity.this, NyomtatoActivity.class))); }

        /**
         * OrcaSlicer-profilok letöltése a háttérben (csak a raw.githubusercontent.com/SoftFever/OrcaSlicer profilmappájából).
         * Az i. URL tartalma a /letoltes/<i>.json címen olvasható; a végén: window.letoltesKesz(sikeres, "[hibás indexek]").
         */
        @JavascriptInterface
        public void letoltes(String urlekJson) {
            new Thread(() -> {
                int ok = 0; JSONArray hibak = new JSONArray();
                try {
                    JSONArray urlek = new JSONArray(urlekJson);
                    File dir = new File(getCacheDir(), "letoltes");
                    if (dir.isDirectory()) { File[] r = dir.listFiles(); if (r != null) for (File f : r) f.delete(); }
                    dir.mkdirs();
                    List<java.util.concurrent.Future<Boolean>> fut = new ArrayList<>();
                    for (int i = 0; i < urlek.length(); i++) {
                        final String u = urlek.getString(i); final File cel = new File(dir, i + ".json");
                        fut.add(letoltoSzalak.submit(() -> {
                            if (!u.startsWith(ORCA_PROFILOK) || u.contains("..")) return false;
                            java.net.HttpURLConnection c = (java.net.HttpURLConnection) new java.net.URL(u).openConnection();
                            c.setConnectTimeout(15000); c.setReadTimeout(30000);
                            try {
                                if (c.getResponseCode() != 200) return false;
                                try (InputStream in = c.getInputStream(); OutputStream o = new FileOutputStream(cel)) {
                                    byte[] b = new byte[16384]; int n; long ossz = 0;
                                    while ((n = in.read(b)) > 0) { ossz += n; if (ossz > 8L * 1024 * 1024) return false; o.write(b, 0, n); }
                                }
                                return true;
                            } finally { c.disconnect(); }
                        }));
                    }
                    for (int i = 0; i < fut.size(); i++) { boolean j = false; try { j = fut.get(i).get(); } catch (Exception e) { } if (j) ok++; else hibak.put(i); }
                } catch (Exception e) { hibak.put(-1); }
                final String js = "window.letoltesKesz&&window.letoltesKesz(" + ok + "," + JSONObject.quote(hibak.toString()) + ")";
                runOnUiThread(() -> { if (web != null) web.evaluateJavascript(js, null); });
            }).start();
        }

        /** Letöltött gépcsomag mentése (files/gepek/<azon>.json). */
        @JavascriptInterface
        public boolean gepMent(String azon, String json) {
            if (azon == null || !azon.matches("[a-zA-Z0-9_.-]+") || azon.equals("index")) return false;
            try (OutputStream o = new FileOutputStream(new File(sajatGepMappa(), azon + ".json"))) { o.write(json.getBytes("UTF-8")); return true; } catch (Exception e) { return false; }
        }
        /** A letöltött gépek listája (files/gepek/index.json). */
        @JavascriptInterface
        public boolean gepIndexMent(String json) {
            try (OutputStream o = new FileOutputStream(new File(sajatGepMappa(), "index.json"))) { o.write(json.getBytes("UTF-8")); return true; } catch (Exception e) { return false; }
        }
        @JavascriptInterface
        public boolean gepTorol(String azon) {
            if (azon == null || !azon.matches("[a-zA-Z0-9_.-]+") || azon.equals("index")) return false;
            return new File(sajatGepMappa(), azon + ".json").delete();
        }

        /**
         * A G-code vizsgáló megnyitása. Ha a startSave/appendSave-vel van átadott G-code (a szeletelő eredménye),
         * azt nyitja meg; különben üresen indul (a lapon a Megnyitás gombbal lehet fájlt választani).
         */
        @JavascriptInterface
        public synchronized boolean openVizsgalo(String name) {
            Uri uri = null;
            if (out != null) {
                try {
                    out.close();
                    out = null;
                    String clean = (name == null ? "" : name).replaceAll("[^\\p{L}\\p{N}_. -]", "_");
                    if (clean.isEmpty() || clean.startsWith(".")) clean = "nyomtatas.gcode";
                    File dir = megosztasMappa();
                    File cel = new File(dir, clean);
                    if (!pending.renameTo(cel)) throw new IOException("Átnevezés sikertelen");
                    pending = null;
                    uri = Uri.parse("content://" + MEGOSZTAS_AUTH + "/" + Uri.encode(clean));
                } catch (Exception e) {
                    cleanup();
                    return false;
                }
            }
            final Uri u = uri;
            runOnUiThread(() -> {
                Intent i = new Intent(MainActivity.this, GcodeVizsgaloActivity.class);
                if (u != null) {
                    i.setAction(Intent.ACTION_VIEW);
                    i.setDataAndType(u, "text/x-gcode");
                    i.setClipData(android.content.ClipData.newRawUri("gcode", u));
                    i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                }
                startActivity(i);
            });
            return true;
        }

        @JavascriptInterface
        public void slicerReady() { }

        /** A startSave/appendSave-vel feltöltött fájlt megosztja (pl. a CC2 appnak). */
        @JavascriptInterface
        public synchronized boolean finishShare(String name) {
            if (out == null) return false;
            try {
                out.close();
                out = null;
                String clean = (name == null ? "" : name).replaceAll("[^\\p{L}\\p{N}_. -]", "_");
                if (clean.isEmpty() || clean.startsWith(".")) clean = "nyomtatas.gcode";
                File dir = megosztasMappa();
                File cel = new File(dir, clean);
                if (!pending.renameTo(cel)) throw new IOException("Átnevezés sikertelen");
                pending = null;
                Uri uri = Uri.parse("content://" + MEGOSZTAS_AUTH + "/" + Uri.encode(clean));
                final String nev = clean;
                runOnUiThread(() -> {
                    Intent send = new Intent(Intent.ACTION_SEND)
                            .setType("application/octet-stream")
                            .putExtra(Intent.EXTRA_STREAM, uri)
                            .putExtra(Intent.EXTRA_TITLE, nev)
                            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    send.setClipData(android.content.ClipData.newRawUri(nev, uri));
                    try {
                        startActivity(Intent.createChooser(send, "G-code küldése"));
                    } catch (Exception e) {
                        note("Nincs olyan app, amely fogadná a fájlt.");
                    }
                });
                return true;
            } catch (Exception e) {
                cleanup();
                return false;
            }
        }

        // ------------------------------------------------ közvetlen küldés a CC2-re

        /** Az app aktuális verziója a nézegető Műhely menüjéhez és névjegyéhez. */
        @JavascriptInterface
        public String version() { return appVerzio(); }

        @JavascriptInterface
        public String cc2Beallitas() { return cc2().beallitasJson(); }

        @JavascriptInterface
        public void cc2Kapcsolodj(String json) { cc2().kapcsolodj(json == null ? "{}" : json); }

        @JavascriptInterface
        public void cc2Frissit() { cc2().frissit(); }

        @JavascriptInterface
        public void cc2Megszakit() { cc2().megszakit(); }

        /** A CC2-lap bezárásakor: a nyomtatókapcsolat bontása (futó feltöltést nem szakít meg). */
        @JavascriptInterface
        public void cc2Bont() { if (cc2 != null) cc2.bontHaNemFut(); }

        // ------------------------------------------------ átadás a CC2-Távvezérlőnek (3.2-től)

        private Intent tavvezerloIntent() {
            return new Intent(TAVVEZERLO_ACTION).setPackage(TAVVEZERLO_CSOMAG);
        }

        /** Telepítve van-e a CC2-Távvezérlő az átadást fogadó (3.2+) változatban. */
        @JavascriptInterface
        public boolean cc2Tavvezerlo() {
            // Univerzal Slicer: a CC2-re mindig közvetlenül küld (helyi hálózat: UDP-keresés, MQTT, HTTP-feltöltés),
            // a CC2-Távvezérlőnek nem ad át
            return false;
        }

        /** Kapcsolat-próba más gépekkel (Moonraker / OctoPrint / PrusaLink); eredmény: halozatEsemeny({tipus:'proba'}). */
        @JavascriptInterface
        public void halozatProba(String json) {
            final hu.forma.slicer3d.halozat.HalozatiKuldo.Beallitas b = halozatBeallitas(json);
            letoltoSzalak.execute(() -> {
                hu.forma.slicer3d.halozat.HalozatiKuldo.Eredmeny e = hu.forma.slicer3d.halozat.HalozatiKuldo.proba(b);
                halozatEsemeny("{\"tipus\":\"proba\",\"ok\":" + e.ok + ",\"uzenet\":" + org.json.JSONObject.quote(e.uzenet) + "}");
            });
        }

        /** A startSave/appendSave-vel átadott G-kód küldése a kiválasztott (nem CC2) gépre a helyi hálózaton. */
        @JavascriptInterface
        public synchronized boolean finishHalozat(String name, String json) {
            if (out == null) return false;
            try {
                out.close();
                out = null;
                File dir = new File(getCacheDir(), "halozat");
                //noinspection ResultOfMethodCallIgnored
                dir.mkdirs();
                final File cel = new File(dir, "kuldendo.gcode");
                //noinspection ResultOfMethodCallIgnored
                cel.delete();
                if (!pending.renameTo(cel)) throw new IOException("Átnevezés sikertelen");
                pending = null;
                final hu.forma.slicer3d.halozat.HalozatiKuldo.Beallitas b = halozatBeallitas(json);
                final String nev = name == null || name.isEmpty() ? "nyomtatas.gcode" : name;
                letoltoSzalak.execute(() -> {
                    final long[] utolso = {0};
                    hu.forma.slicer3d.halozat.HalozatiKuldo.Eredmeny e = hu.forma.slicer3d.halozat.HalozatiKuldo.kuld(b, cel, nev, (kesz, ossz) -> {
                        long most = System.currentTimeMillis();
                        if (most - utolso[0] < 200 && kesz < ossz) return;
                        utolso[0] = most;
                        halozatEsemeny("{\"tipus\":\"halad\",\"kesz\":" + kesz + ",\"ossz\":" + ossz + "}");
                    });
                    //noinspection ResultOfMethodCallIgnored
                    cel.delete();
                    halozatEsemeny("{\"tipus\":\"kesz\",\"ok\":" + e.ok + ",\"allapot\":" + org.json.JSONObject.quote(e.info == null ? "" : e.info)
                            + ",\"uzenet\":" + org.json.JSONObject.quote(e.uzenet) + "}");
                });
                return true;
            } catch (Exception e) {
                cleanup();
                return false;
            }
        }

        /**
         * A startSave/appendSave-vel átadott G-code átadása a CC2-Távvezérlőnek: az tölti fel a saját,
         * meglévő kapcsolatával, és megnyitja a Nyomtatás indítása képernyőt (szín → tálca, szintezés, timelapse).
         */
        @JavascriptInterface
        public synchronized boolean finishTavvezerlo(String name, boolean inditas) {
            return finishTavvezerloOpcio(name, inditas, true);   // a Univerzal Slicer szeletelője: T0–T3 = 1–4. rekesz
        }

        /**
         * @param rekeszSzerint true: a G-code T-számai a CANVAS-rekeszek (a Univerzal Slicer szeletelője, vagy a vizsgálóban
         *                      rekeszhez rendelve); false: ElegooSlicer-fájl, ahol a T a projekt szálsorszáma – ekkor a
         *                      Távvezérlő szín szerint javasol tálcát.
         */
        @JavascriptInterface
        public synchronized boolean finishTavvezerloOpcio(String name, boolean inditas, boolean rekeszSzerint) {
            if (out == null) return false;
            try {
                out.close();
                out = null;
                String clean = (name == null ? "" : name).replaceAll("[^\\p{L}\\p{N}_. -]", "_");
                if (clean.isEmpty() || clean.startsWith(".")) clean = "nyomtatas.gcode";
                File dir = megosztasMappa();
                File cel = new File(dir, clean);
                if (!pending.renameTo(cel)) throw new IOException("Átnevezés sikertelen");
                pending = null;
                Uri uri = Uri.parse("content://" + MEGOSZTAS_AUTH + "/" + Uri.encode(clean));
                // data mező NÉLKÜL: a Távvezérlő szűrőjében nincs <data>, a fájl az EXTRA_STREAM-ben megy
                Intent i = tavvezerloIntent()
                        .putExtra(Intent.EXTRA_STREAM, uri)
                        .putExtra(TAVVEZERLO_EXTRA + "NEV", clean)
                        .putExtra(TAVVEZERLO_EXTRA + "INDITAS", inditas)
                        .putExtra(TAVVEZERLO_EXTRA + "REKESZ_SZERINT", rekeszSzerint)
                        .putExtra(TAVVEZERLO_EXTRA + "FORRAS", "Univerzal Slicer")
                        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                i.setClipData(android.content.ClipData.newRawUri("", uri));
                runOnUiThread(() -> {
                    try {
                        startActivity(i);
                    } catch (Exception e) {
                        note("A CC2-Távvezérlő nem indítható el.");
                    }
                });
                return true;
            } catch (Exception e) {
                cleanup();
                return false;
            }
        }

        /** A startSave/appendSave-vel átadott G-code feltöltése a nyomtatóra (opciók: JSON). */
        @JavascriptInterface
        public synchronized boolean finishCc2(String name, String opciok) {
            if (out == null) return false;
            try {
                out.close();
                out = null;
                File dir = new File(getCacheDir(), "cc2");
                //noinspection ResultOfMethodCallIgnored
                dir.mkdirs();
                File cel = new File(dir, "kuldendo.gcode");
                //noinspection ResultOfMethodCallIgnored
                cel.delete();
                if (!pending.renameTo(cel)) throw new IOException("Átnevezés sikertelen");
                pending = null;
                cc2().kuldes(cel, name == null || name.isEmpty() ? "nyomtatas.gcode" : name, opciok == null ? "{}" : opciok);
                return true;
            } catch (Exception e) {
                cleanup();
                return false;
            }
        }

        synchronized void copyTo(Uri target) {
            if (pending == null) return;
            Uri t;
            try {
                t = checkedSaveTarget(target, expectedSuffix);
            } catch (Exception e) {
                note("A fájl neve nem ellenőrizhető. Mentsd újra " + expectedSuffix + " végződéssel, lehetőleg helyi mappába.");
                cleanup();
                return;
            }
            try (InputStream in = new FileInputStream(pending);
                 OutputStream o = getContentResolver().openOutputStream(t, "wt")) {
                if (o == null) throw new IOException();
                copy(in, o);
                note("Fájl elmentve.");
            } catch (Exception e) {
                note("A mentés sikertelen. Próbálj másik mappát.");
            } finally {
                cleanup();
            }
        }

        synchronized void cleanup() {
            try { if (out != null) out.close(); } catch (Exception ignored) { }
            if (pending != null) //noinspection ResultOfMethodCallIgnored
                pending.delete();
            pending = null;
            out = null;
            expectedSuffix = null;
        }
    }
}
