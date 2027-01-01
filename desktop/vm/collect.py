"""Takes the results of the test computer: named files of limited size, into one folder, and nothing else."""
import http.server, os, re, sys
class H(http.server.BaseHTTPRequestHandler):
    def do_PUT(self):
        name, size = os.path.basename(self.path), int(self.headers.get("Content-Length") or 0)
        if not re.fullmatch(r"[\w-]{1,60}\.(txt|png|log)", name) or size > 20_000_000:
            self.send_response(400); self.end_headers(); return
        with open(os.path.join(sys.argv[1], name), "wb") as f: f.write(self.rfile.read(size))
        self.send_response(200); self.end_headers()
    def log_message(self, *a): pass
http.server.ThreadingHTTPServer(("127.0.0.1", 8099), H).serve_forever()
