import hu.forma.slicer3d.halozat.HalozatiKuldo;
import java.io.*;
public class Teszt {
  static int hiba=0;
  static void ell(String n, HalozatiKuldo.Eredmeny e, boolean vart){ System.out.println((e.ok==vart?"OK  ":"HIBA")+" "+n+": "+e.uzenet+" ["+e.info+"]"); if(e.ok!=vart) hiba++; }
  public static void main(String[] a) throws Exception {
    File f=File.createTempFile("teszt",".gcode"); try(FileOutputStream o=new FileOutputStream(f)){ for(int i=0;i<1000;i++) o.write("PRINTCONTENT".getBytes()); }
    HalozatiKuldo.Beallitas b=new HalozatiKuldo.Beallitas(); b.tipus="moonraker"; b.cim="127.0.0.1";
    ell("moonraker próba (80 → 7125)", HalozatiKuldo.proba(b), true);
    b.indit=true; ell("moonraker küldés+indít", HalozatiKuldo.kuld(b,f,"teszt.gcode",(k,o)->{}), true);
    b.cim="http://127.0.0.1:7125/"; b.indit=false; ell("moonraker küldés porttal", HalozatiKuldo.kuld(b,f,"teszt",null), true);
    b.cim="127.0.0.1:9"; ell("rossz port", HalozatiKuldo.proba(b), false);
    HalozatiKuldo.Beallitas o=new HalozatiKuldo.Beallitas(); o.tipus="octoprint"; o.cim="127.0.0.1:5000"; o.apiKulcs="ROSSZ";
    ell("octoprint rossz kulcs", HalozatiKuldo.proba(o), false);
    o.apiKulcs="KULCS"; ell("octoprint próba", HalozatiKuldo.proba(o), true);
    o.indit=true; ell("octoprint küldés", HalozatiKuldo.kuld(o,f,"teszt.gcode",null), true);
    HalozatiKuldo.Beallitas p=new HalozatiKuldo.Beallitas(); p.tipus="prusalink"; p.cim="127.0.0.1:5001"; p.felhasznalo="maker"; p.jelszo="titok"; p.indit=true;
    ell("prusalink digest próba", HalozatiKuldo.proba(p), true);
    ell("prusalink digest küldés", HalozatiKuldo.kuld(p,f,"teszt á.gcode",null), true);
    p.jelszo="rossz"; ell("prusalink rossz jelszó", HalozatiKuldo.kuld(p,f,"teszt á.gcode",null), false);
    p.felhasznalo=""; p.apiKulcs="KULCS"; ell("prusalink api-kulcs", HalozatiKuldo.kuld(p,f,"teszt á",null), true);
    System.out.println(hiba==0?"MIND JÓ":"HIBÁK: "+hiba);
  }
}
