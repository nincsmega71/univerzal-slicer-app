package hu.forma.slicer3d;

/** A szeletelő képernyő: ugyanaz a WebView-héj, más kezdőoldallal (szeletel.html). */
public class SzeletelesActivity extends MainActivity {
    @Override
    protected String startPage() { return "szeletel.html"; }
}
