#!/usr/bin/env python3
"""Local Claude Code panel: serves the page and a small JSON API.

Listens only on 127.0.0.1. Write endpoints require JSON + matching Host/Origin
(blocks cross-site requests and DNS rebinding). Projects are limited to git
repos found in ~/dev; branch names are validated.
"""
import json, os, re, subprocess, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = int(os.environ.get("CLAUDE_PANEL_PORT", "4777"))
DEV = os.path.expanduser(os.environ.get("CLAUDE_PANEL_DEV", "~/dev"))
STATE_DIR = os.path.expanduser("~/.cache/claude-panel/sessions")
HERE = os.path.dirname(os.path.abspath(__file__))
ALLOWED_HOSTS = {f"127.0.0.1:{PORT}", f"localhost:{PORT}"}
BRANCH_RE = re.compile(r"^(?!-)(?!.*\.\.)[A-Za-z0-9._/-]{1,60}$")

_projects_cache = {"t": 0, "data": []}


def git(cwd, *args, timeout=3):
    return subprocess.run(["git", "-C", cwd, *args], capture_output=True,
                          text=True, timeout=timeout)


def pid_alive(pid):
    if not pid:
        return None
    try:
        with open(f"/proc/{pid}/comm") as f:
            return True
    except Exception:
        return False


def projects():
    if time.time() - _projects_cache["t"] < 10:
        return _projects_cache["data"]
    out = []
    for name in sorted(os.listdir(DEV)):
        path = os.path.join(DEV, name)
        if not os.path.isdir(os.path.join(path, ".git")):
            continue
        try:
            ts = git(path, "log", "-1", "--format=%ct").stdout.strip()
            branch = git(path, "branch", "--show-current").stdout.strip()
            dirty = bool(git(path, "status", "--porcelain").stdout.strip())
        except Exception:
            ts, branch, dirty = "", "", False
        out.append({"name": name, "path": path, "branch": branch,
                    "last_commit": int(ts) if ts.isdigit() else 0, "dirty": dirty})
    out.sort(key=lambda p: -p["last_commit"])
    _projects_cache.update(t=time.time(), data=out)
    return out


def sessions():
    out = []
    if not os.path.isdir(STATE_DIR):
        return out
    for fn in os.listdir(STATE_DIR):
        if not fn.endswith(".json"):
            continue
        try:
            with open(os.path.join(STATE_DIR, fn)) as f:
                rec = json.load(f)
        except Exception:
            continue
        alive = pid_alive(rec.get("pid"))
        if alive is False:
            # Claude process is gone: session was closed without SessionEnd.
            try:
                os.remove(os.path.join(STATE_DIR, fn))
            except Exception:
                pass
            continue
        out.append(rec)
    return out


def open_terminal(path):
    subprocess.Popen(["ptyxis", "--new-window", "-d", path, "--",
                      "zsh", "-ic", "claude; exec zsh"],
                     stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                     start_new_session=True)


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def _send(self, code, body, ctype="application/json"):
        data = body if isinstance(body, bytes) else json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy",
                         "default-src 'self'; style-src 'self' 'unsafe-inline'; "
                         "script-src 'self' 'unsafe-inline'; frame-ancestors 'none'")
        self.end_headers()
        self.wfile.write(data)

    def _host_ok(self):
        return self.headers.get("Host", "") in ALLOWED_HOSTS

    def do_GET(self):
        if not self._host_ok():
            return self._send(403, {"error": "bad host"})
        if self.path in ("/", "/index.html"):
            with open(os.path.join(HERE, "index.html"), "rb") as f:
                return self._send(200, f.read(), "text/html; charset=utf-8")
        if self.path == "/api/state":
            return self._send(200, {"sessions": sessions(), "projects": projects(),
                                    "now": time.time()})
        self._send(404, {"error": "not found"})

    def do_POST(self):
        origin = self.headers.get("Origin", "")
        if (not self._host_ok()
                or (origin and origin.split("://", 1)[-1] not in ALLOWED_HOSTS)
                or not self.headers.get("Content-Type", "").startswith("application/json")):
            return self._send(403, {"error": "forbidden"})
        try:
            n = min(int(self.headers.get("Content-Length", "0")), 10_000)
            body = json.loads(self.rfile.read(n) or b"{}")
        except Exception:
            return self._send(400, {"error": "JSON inválido"})

        if self.path == "/api/open":
            proj = next((p for p in projects() if p["name"] == body.get("project")), None)
            if not proj:
                return self._send(400, {"error": "Proyecto desconocido"})
            branch = (body.get("branch") or "").strip()
            if branch:
                if not BRANCH_RE.match(branch):
                    return self._send(400, {"error": "Nombre de rama no válido"})
                busy = [s for s in sessions() if s.get("project_dir") == proj["path"]]
                if busy and branch != proj["branch"]:
                    return self._send(409, {"error":
                        "Ya hay una sesión de Claude en este proyecto. Cambiar de rama "
                        "le movería los archivos. Ciérrala o abre sin cambiar de rama."})
                exists = git(proj["path"], "rev-parse", "--verify", "--quiet",
                             f"refs/heads/{branch}").returncode == 0
                r = git(proj["path"], "switch", *([] if exists else ["-c"]), branch)
                if r.returncode != 0:
                    return self._send(409, {"error": "git: " + (r.stderr.strip() or "error")})
                _projects_cache["t"] = 0
            open_terminal(proj["path"])
            return self._send(200, {"ok": True})

        if self.path == "/api/dismiss":
            sid = str(body.get("session_id", ""))
            if re.fullmatch(r"[A-Za-z0-9-]{1,80}", sid):
                try:
                    os.remove(os.path.join(STATE_DIR, sid + ".json"))
                except FileNotFoundError:
                    pass
            return self._send(200, {"ok": True})

        self._send(404, {"error": "not found"})


if __name__ == "__main__":
    os.makedirs(STATE_DIR, exist_ok=True)
    print(f"Panel en http://127.0.0.1:{PORT}")
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
