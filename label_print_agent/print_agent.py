"""
print_agent.py -- local till-side helper for direct label printing.

WHY THIS EXISTS: Barcodestickerprint.jsx (the web app's label print screen)
has two ways to send a label to a thermal printer without going through the
browser's print dialog (which, across Raphaaa's 5 tills, let each
machine's own print-driver settings silently distort barcode bar widths --
some labels printed fine, some didn't scan at all):

  1. WebUSB, straight from the browser -- no extra software, but Windows'
     own printer driver (the "ZDesigner GT800 (EPL)" driver already
     installed) usually holds an exclusive claim on the USB interface, so
     Chrome's `device.open()` fails with "Access denied" unless that
     driver binding is replaced with WinUSB (via Zadig) on every till.
  2. THIS AGENT -- a tiny local HTTP server that runs on the till PC and
     accepts the same raw EPL text, but hands it to Windows' EXISTING
     print queue/driver as a RAW print job (via pywin32's win32print),
     instead of fighting that driver for raw USB access. No driver
     surgery needed; the till's printer stays set up exactly as it is
     today. The RAW datatype tells the Windows spooler "send these bytes
     to the printer untouched" -- it does NOT run them through GDI
     rendering (which is what caused the per-machine inconsistency with
     window.print() in the first place), so output is still
     pixel-identical across every till that has this running.

SETUP (once per till):
  1. Install Python 3 if this till doesn't already have it.
  2. pip install pywin32
  3. Run:  python print_agent.py
     (leave this running in the background -- e.g. as a scheduled task /
     startup script once you've confirmed it works)
  4. In the browser's Print Labels screen, use "Print via Local Agent" and
     enter this till's exact Windows printer name (Devices & Printers ->
     the printer's listed name, e.g. "ZDesigner GT800 (EPL)").

This only ever receives a label's EPL command text and a printer name from
the browser running on THIS SAME MACHINE (CORS is restricted to localhost
origins only, see ALLOWED_ORIGINS below) -- it does not accept connections
from the network.
"""

import json
from http.server import BaseHTTPRequestHandler, HTTPServer

try:
    import win32print
except ImportError:
    win32print = None

PORT = 9100

# The browser page itself may be served over https (eretailms.com) while
# this agent only listens on plain http://localhost -- that's fine, browsers
# treat localhost as a secure-context exception, but CORS still needs an
# explicit allow-list since the request comes from a different origin than
# this agent's own. Restricted to RMS's own domains rather than "*" so a
# malicious page open in the same browser can't silently print to this
# till's printer.
ALLOWED_ORIGINS = {
    "https://eretailms.com",
    "https://www.eretailms.com",
    "http://localhost:5173",   # local Vite dev server
    "http://127.0.0.1:5173",
}


def list_printer_names():
    if not win32print:
        return []
    return [p[2] for p in win32print.EnumPrinters(win32print.PRINTER_ENUM_LOCAL | win32print.PRINTER_ENUM_CONNECTIONS)]


def send_raw_to_printer(printer_name: str, data: bytes):
    """Opens the named Windows printer and sends `data` as one RAW print
    job -- the spooler passes it straight to the printer with no GDI
    rendering, which is exactly what EPL command bytes need (rendering them
    as if they were a document would corrupt them)."""
    handle = win32print.OpenPrinter(printer_name)
    try:
        job_info = ("RMS Label Print", None, "RAW")
        job_id = win32print.StartDocPrinter(handle, 1, job_info)
        try:
            win32print.StartPagePrinter(handle)
            win32print.WritePrinter(handle, data)
            win32print.EndPagePrinter(handle)
        finally:
            win32print.EndDocPrinter(handle)
        return job_id
    finally:
        win32print.ClosePrinter(handle)


class Handler(BaseHTTPRequestHandler):
    def _cors_headers(self):
        origin = self.headers.get("Origin", "")
        if origin in ALLOWED_ORIGINS:
            self.send_header("Access-Control-Allow-Origin", origin)
        self.send_header("Access-Control-Allow-Methods", "POST, GET, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")

    def _send_json(self, status: int, payload: dict):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self._cors_headers()
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors_headers()
        self.end_headers()

    def do_GET(self):
        if self.path == "/printers":
            if not win32print:
                self._send_json(500, {"error": "pywin32 is not installed. Run: pip install pywin32"})
                return
            self._send_json(200, {"printers": list_printer_names()})
            return
        if self.path == "/health":
            self._send_json(200, {"status": "ok"})
            return
        self._send_json(404, {"error": "not found"})

    def do_POST(self):
        if self.path != "/print":
            self._send_json(404, {"error": "not found"})
            return
        if not win32print:
            self._send_json(500, {"error": "pywin32 is not installed on this till. Run: pip install pywin32"})
            return
        try:
            length = int(self.headers.get("Content-Length", 0))
            body = json.loads(self.rfile.read(length) or b"{}")
            printer_name = (body.get("printerName") or "").strip()
            epl_text = body.get("eplText") or ""
            if not printer_name:
                self._send_json(400, {"error": "printerName is required -- see /printers for the exact names Windows knows this till by."})
                return
            if not epl_text:
                self._send_json(400, {"error": "eplText is required."})
                return
            job_id = send_raw_to_printer(printer_name, epl_text.encode("utf-8"))
            self._send_json(200, {"status": "ok", "jobId": job_id})
        except Exception as exc:  # noqa: BLE001 -- report any failure back to the browser, not just a 500 with no detail
            self._send_json(500, {"error": str(exc)})

    def log_message(self, format, *args):  # noqa: A002 -- quiet default console noise
        pass


def main():
    if not win32print:
        print("pywin32 is not installed. Run:  pip install pywin32")
    server = HTTPServer(("127.0.0.1", PORT), Handler)
    print(f"RMS label print agent listening on http://127.0.0.1:{PORT}")
    print("Leave this window open while printing labels from the browser.")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        server.shutdown()


if __name__ == "__main__":
    main()
