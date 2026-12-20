import http.server, json, hashlib, sys, threading
NONCE='abc123'
def md5(s): return hashlib.md5(s.encode()).hexdigest()
class H(http.server.BaseHTTPRequestHandler):
    def log_message(self,*a): pass
    def send(self,kod,obj=None,fej={}):
        b=json.dumps(obj or {}).encode(); self.send_response(kod)
        for k,v in fej.items(): self.send_header(k,v)
        self.send_header('Content-Type','application/json'); self.send_header('Content-Length',str(len(b))); self.end_headers(); self.wfile.write(b)
    def body(self):
        n=int(self.headers.get('Content-Length',0)); return self.rfile.read(n)
    def digest_ok(self, modszer):
        a=self.headers.get('Authorization','')
        if not a.startswith('Digest'): return False
        import re; p=dict(re.findall(r'(\w+)="?([^",]+)"?',a))
        ha1=md5('maker:PL:titok'); ha2=md5(modszer+':'+p['uri'])
        return p['response']==md5(f"{ha1}:{NONCE}:{p['nc']}:{p['cnonce']}:auth:{ha2}")
    def do_GET(self):
        if self.path=='/server/info': return self.send(200,{'result':{'klippy_state':'ready'}})
        if self.path=='/api/version':
            if self.server.mod=='octo':
                return self.send(200,{'text':'OctoPrint 1.10'}) if self.headers.get('X-Api-Key')=='KULCS' else self.send(403)
            if self.headers.get('X-Api-Key')=='KULCS' or self.digest_ok('GET'): return self.send(200,{'hostname':'mk4s'})
            return self.send(401,{},{'WWW-Authenticate':f'Digest realm="PL", nonce="{NONCE}", qop="auth", algorithm=MD5'})
        self.send(404)
    def do_POST(self):
        b=self.body(); ct=self.headers.get('Content-Type','')
        ok= b'PRINTCONTENT' in b and b'filename="teszt.gcode"' in b
        if self.path=='/server/files/upload':
            return self.send(201 if ok else 400,{'item':{'path':'teszt.gcode'},'print_started': b'name="print"\r\n\r\ntrue' in b})
        if self.path=='/api/files/local':
            if self.headers.get('X-Api-Key')!='KULCS': return self.send(403)
            return self.send(201 if ok and b'name="print"\r\n\r\ntrue' in b else 400,{'done':True})
        self.send(404)
    def do_PUT(self):
        b=self.body()
        if not (self.headers.get('X-Api-Key')=='KULCS' or self.digest_ok('PUT')): return self.send(401,{},{'WWW-Authenticate':f'Digest realm="PL", nonce="{NONCE}", qop="auth"'})
        if self.path=='/api/v1/files/usb/teszt%20%C3%A1.gcode' and b==b'PRINTCONTENT'*1000 and self.headers.get('Print-After-Upload')=='?1':
            self.send_response(201); self.send_header('Content-Length','0'); self.end_headers(); return
        print('PUT rossz', self.path, self.headers.get('Print-After-Upload'), len(b)); self.send(400)
def futtat(port,mod):
    s=http.server.ThreadingHTTPServer(('127.0.0.1',port),H); s.mod=mod; threading.Thread(target=s.serve_forever,daemon=True).start()
futtat(7125,'moon'); futtat(5000,'octo'); futtat(5001,'prusa')
import time; time.sleep(120)
