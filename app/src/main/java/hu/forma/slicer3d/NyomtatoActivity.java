package hu.forma.slicer3d;

/** A Nyomtató lap: ugyanaz a WebView-héj, más kezdőoldallal (nyomtato.html). */
public class NyomtatoActivity extends MainActivity {
    @Override
    protected String startPage() { return "nyomtato.html"; }
}
