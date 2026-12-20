package hu.forma.slicer3d;

/** A G-code vizsgáló külön lap: ugyanaz a WebView-héj, más kezdőoldallal (vizsgalo.html). */
public class GcodeVizsgaloActivity extends MainActivity {
    @Override
    protected String startPage() { return "vizsgalo.html"; }
}
