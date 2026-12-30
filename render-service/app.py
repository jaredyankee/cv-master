"""
Renders RenderCV YAML to PDF. One job, one endpoint.

    POST /render   body: RenderCV YAML (utf-8)   → application/pdf
                   header: Authorization: Bearer $RENDER_TOKEN
    GET  /healthz                                → 200 "ok"

Only the cv-master Netlify function calls this. It authenticates the user,
builds the YAML from their stored resume, and forwards it with the shared
token, so this service never sees a user identity and never needs one.

It logs status codes and timings only. A resume is the user's profile, and
the same rule as the main app applies: never log it, or RenderCV's errors,
which quote it.

Stdlib HTTP rather than a framework: one route, one user, and nothing to
keep patched beyond RenderCV itself.
"""

import hmac
import os
import subprocess
import sys
import tempfile
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

TOKEN = os.environ.get("RENDER_TOKEN", "")
PORT = int(os.environ.get("PORT", "8080"))

# Same cap as the main app's MAX_BODY_BYTES. A resume is a few KB.
MAX_BODY_BYTES = 256 * 1024

# Under the Netlify function's own timeout, so a slow render fails here
# with a clear status rather than as an opaque function timeout there.
RENDER_TIMEOUT_S = 20


def log(msg: str) -> None:
    print(msg, file=sys.stderr, flush=True)


# RenderCV reports validation problems as a box-drawn table with columns
# Location | Input Value | Explanation. Wide enough that no row wraps, each
# data row becomes one "location: explanation" line.
BOX = " │╭╮╰╯─┬┴├┤┼"


def summarize(output: str) -> str:
    """Turns RenderCV's console output into short 'field: problem' lines."""
    rows = []
    for line in output.splitlines():
        cells = [c.strip(BOX) for c in line.split("│")]
        cells = [c for c in cells if c]
        if len(cells) >= 3 and cells[0] != "Location":
            rows.append(f"{cells[0]}: {cells[-1]}")
    if rows:
        return "\n".join(rows)
    lines = [l.strip(BOX) for l in output.splitlines()]
    return "\n".join(l for l in lines if l)[-2000:]


def render_pdf(yaml_text: str) -> tuple[bytes | None, str | None]:
    """Returns (pdf, None) or (None, error message)."""
    with tempfile.TemporaryDirectory() as tmp:
        src = Path(tmp) / "cv.yaml"
        src.write_text(yaml_text, encoding="utf-8")
        try:
            result = subprocess.run(
                [
                    "rendercv", "render", str(src),
                    "--dont-generate-markdown", "--dont-generate-html",
                    "--dont-generate-png", "--pdf-path", "cv.pdf",
                ],
                # Plain text, wide enough that the error table never wraps.
                env={**os.environ, "NO_COLOR": "1", "COLUMNS": "400", "TERM": "dumb"},
                cwd=tmp,
                capture_output=True,
                text=True,
                timeout=RENDER_TIMEOUT_S,
            )
        except subprocess.TimeoutExpired:
            return None, "Rendering took too long."

        pdf = Path(tmp) / "cv.pdf"
        if result.returncode != 0 or not pdf.exists():
            # RenderCV's message names the offending field, which is what the
            # user needs to fix it. It goes back to the caller, never to logs.
            detail = summarize(result.stdout + result.stderr)
            return None, detail or "RenderCV failed without a message."
        return pdf.read_bytes(), None


class Handler(BaseHTTPRequestHandler):
    server_version = "cv-render"

    def log_message(self, *args) -> None:
        # The default access log is fine to drop: do_POST logs status and
        # timing itself, and nothing here should echo a request.
        pass

    def reply(self, status: int, body: bytes, content_type: str = "text/plain; charset=utf-8") -> None:
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:
        if self.path == "/healthz":
            self.reply(200, b"ok")
        else:
            self.reply(404, b"not found")

    def do_POST(self) -> None:
        started = time.perf_counter()
        status = self.handle_render()
        log(f"POST {self.path} {status} {(time.perf_counter() - started) * 1000:.0f}ms")

    def handle_render(self) -> int:
        if self.path != "/render":
            self.reply(404, b"not found")
            return 404

        # Refuse to run open. An unset token would otherwise mean anyone who
        # finds the URL renders on the owner's bill.
        auth = self.headers.get("Authorization", "")
        if not TOKEN or not hmac.compare_digest(auth.encode(), f"Bearer {TOKEN}".encode()):
            self.reply(401, b"unauthorized")
            return 401

        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            length = -1
        if length <= 0:
            self.reply(400, b"empty body")
            return 400
        if length > MAX_BODY_BYTES:
            self.reply(413, b"body too large")
            return 413

        try:
            yaml_text = self.rfile.read(length).decode("utf-8")
        except UnicodeDecodeError:
            self.reply(400, b"body is not utf-8")
            return 400

        pdf, error = render_pdf(yaml_text)
        if error:
            self.reply(422, error.encode("utf-8"))
            return 422
        self.reply(200, pdf, "application/pdf")
        return 200


if __name__ == "__main__":
    if not TOKEN:
        log("RENDER_TOKEN is not set: every /render request will get 401.")
    log(f"listening on :{PORT}")
    ThreadingHTTPServer(("", PORT), Handler).serve_forever()
