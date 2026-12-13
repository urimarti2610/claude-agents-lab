#!/usr/bin/env python3
"""Claude Panel as a native Linux app: its own GTK 4 window with WebKitGTK, no browser.

Starts the server if it isn't running (the claude-panel systemd user service, or `node server.mjs`
when there is no service), then shows the panel. Links to other sites open in the default browser.
Needs GTK 4, libadwaita and WebKitGTK 6.0 (Fedora: gtk4 libadwaita webkitgtk6.0 python3-gobject).
Install the launcher with ./install-linux-app.sh.
"""
import json
import os
import shutil
import subprocess
import sys
import threading
import time
import urllib.request

import gi

gi.require_version("Gtk", "4.0")
gi.require_version("Adw", "1")
gi.require_version("WebKit", "6.0")
from gi.repository import Adw, Gio, GLib, Gtk, WebKit  # noqa: E402

HERE = os.path.dirname(os.path.realpath(__file__))
PORT = os.environ.get("CLAUDE_PANEL_PORT", "4777")
ORIGIN = f"http://127.0.0.1:{PORT}"
DATA = os.path.expanduser("~/.local/share/claude-panel")
APP_ID = "dev.claudeagentslab.Panel"
SIZE_FILE = os.path.join(DATA, "window.json")

ES = os.environ.get("LANG", "").startswith("es") or os.environ.get("LANGUAGE", "").startswith("es")
T = {
    "title": ("¿Cerrar Claude Panel?", "Close Claude Panel?"),
    "body": ("Si solo cierras la ventana, el servidor sigue en marcha: las tareas siguen trabajando y te avisa si alguna te necesita.",
             "If you only close the window, the server keeps running: tasks keep working and you get a notice when one needs you."),
    "busy": ("Ahora hay {n} tareas trabajando: si paras el servidor, se cortan.", "{n} tasks are working right now: stopping the server cuts them off."),
    "cancel": ("Cancelar", "Cancel"),
    "window": ("Solo la ventana", "Just the window"),
    "stop": ("Parar el servidor también", "Stop the server too"),
}


def t(key, **kw):
    return T[key][0 if ES else 1].format(**kw)


def working_tasks():
    try:
        with urllib.request.urlopen(ORIGIN + "/api/state", timeout=1) as r:
            return sum(1 for c in json.load(r).get("chats", []) if c.get("status") == "working")
    except Exception:
        return 0


def stop_server():
    req = urllib.request.Request(ORIGIN + "/api/stop", data=b'{"force":true}', method="POST",
                                 headers={"Content-Type": "application/json", "Origin": ORIGIN})
    try:
        urllib.request.urlopen(req, timeout=3).close()
    except Exception as e:
        print("could not stop the server:", e, file=sys.stderr)


WAITING = """<!doctype html><meta charset=utf-8><body style="margin:0;height:100vh;display:grid;place-content:center;
font:15px system-ui;color:#59636e;background:#fff"><p>{text}</p>"""


def server_up():
    try:
        with urllib.request.urlopen(ORIGIN + "/api/state", timeout=1) as r:
            return r.status == 200
    except Exception:
        return False


def start_server():
    """True when the server answers: already running, started by systemd, or started by hand."""
    if server_up():
        return True
    if subprocess.run(["systemctl", "--user", "start", "claude-panel.service"], capture_output=True).returncode != 0:
        log = os.path.join(os.environ.get("TMPDIR", "/tmp"), f"claude-panel-{os.environ.get('USER', '')}.log")
        with open(log, "ab") as out:
            subprocess.Popen([shutil.which("node") or "node", "server.mjs"], cwd=HERE, stdout=out, stderr=out,
                             stdin=subprocess.DEVNULL, start_new_session=True)
    for _ in range(60):
        if server_up():
            return True
        time.sleep(0.25)
    return False


def open_outside(uri):
    try:
        Gio.AppInfo.launch_default_for_uri(uri, None)
    except GLib.Error as e:
        print("could not open", uri, e.message, file=sys.stderr)


class PanelApp(Adw.Application):
    def __init__(self):
        super().__init__(application_id=APP_ID, flags=Gio.ApplicationFlags.DEFAULT_FLAGS)
        self.win = None
        self.closing = False

    def do_activate(self):
        # A second launch just brings the window to the front.
        if self.win:
            self.win.present()
            return
        os.makedirs(DATA, exist_ok=True)
        # Own storage, so localStorage (language, preferences, drafts) survives restarts.
        session = WebKit.NetworkSession.new(os.path.join(DATA, "webkit", "data"), os.path.join(DATA, "webkit", "cache"))
        # WebKit forgets the notification permission on every launch, so the panel's own origin is
        # granted up front; otherwise only the beep plays when a task needs you.
        ctx = WebKit.WebContext.get_default()
        ctx.connect("initialize-notification-permissions", lambda c: c.initialize_notification_permissions(
            [WebKit.SecurityOrigin.new_for_uri(ORIGIN)], []))
        content = WebKit.UserContentManager()
        # The page asks to close the app (Preferences → Stop and close) with
        # window.webkit.messageHandlers.panel.postMessage("quit").
        content.register_script_message_handler("panel", None)
        content.connect("script-message-received::panel", self.on_message)
        view = WebKit.WebView(network_session=session, user_content_manager=content)
        settings = view.get_settings()
        settings.set_javascript_can_access_clipboard(True)
        settings.set_enable_developer_extras(bool(os.environ.get("CLAUDE_PANEL_DEVTOOLS")))
        view.connect("decide-policy", self.on_policy)
        view.connect("create", self.on_create)
        view.connect("permission-request", self.on_permission)
        view.connect("close", lambda *_: self.quit_now())
        view.connect("load-failed", self.on_load_failed)
        self.view = view

        w, h = 1500, 950
        try:
            with open(SIZE_FILE) as f:
                saved = json.load(f)
            w, h = int(saved["w"]), int(saved["h"])
        except Exception:
            pass
        header = Adw.HeaderBar()
        reload = Gtk.Button(icon_name="view-refresh-symbolic", tooltip_text="Recargar (F5)")
        reload.connect("clicked", lambda *_: view.reload())
        header.pack_start(reload)
        toolbar = Adw.ToolbarView(content=view)
        toolbar.add_top_bar(header)
        Gtk.Window.set_default_icon_name("claude-panel")  # installed by `make start-linux`; X11 reads it, Wayland uses the menu entry
        self.win = Adw.ApplicationWindow(application=self, title="Claude Panel", default_width=w, default_height=h, content=toolbar)
        self.win.connect("close-request", self.on_close)
        keys = Gtk.ShortcutController()
        keys.add_shortcut(Gtk.Shortcut(trigger=Gtk.ShortcutTrigger.parse_string("F5"),
                                       action=Gtk.CallbackAction.new(lambda *_: view.reload() or True)))
        keys.add_shortcut(Gtk.Shortcut(trigger=Gtk.ShortcutTrigger.parse_string("<Control>q"),
                                       action=Gtk.CallbackAction.new(lambda *_: self.win.close() or True)))
        self.win.add_controller(keys)
        self.win.present()

        view.load_html(WAITING.format(text="Arrancando el servidor del panel…"), ORIGIN + "/")
        threading.Thread(target=self.boot, daemon=True).start()

    def boot(self):
        ok = start_server()
        GLib.idle_add(lambda: self.view.load_uri(ORIGIN + "/") if ok else self.view.load_html(
            WAITING.format(text="El servidor no arranca. Mira <code>journalctl --user -u claude-panel</code>."), ORIGIN + "/"))

    def on_policy(self, view, decision, kind):
        # The panel stays in the window; any other site goes to the default browser.
        if kind in (WebKit.PolicyDecisionType.NAVIGATION_ACTION, WebKit.PolicyDecisionType.NEW_WINDOW_ACTION):
            uri = decision.get_navigation_action().get_request().get_uri()
            if not (uri.startswith(ORIGIN + "/") or uri == ORIGIN or uri.startswith("about:") or uri.startswith("data:")):
                decision.ignore()
                open_outside(uri)
                return True
        return False

    def on_create(self, view, action):
        open_outside(action.get_request().get_uri())
        return None

    def on_permission(self, view, request):
        # Notifications (a task waiting for you) and clipboard (copy buttons): yes. Anything else: no.
        if isinstance(request, (WebKit.NotificationPermissionRequest, WebKit.ClipboardPermissionRequest)):
            request.allow()
        else:
            request.deny()
        return True

    def on_load_failed(self, view, event, uri, error):
        if uri.startswith(ORIGIN):
            view.load_html(WAITING.format(text="Sin conexión con el servidor del panel. Pulsa F5 para reintentar."), ORIGIN + "/")
            return True
        return False

    def on_message(self, manager, value):
        if value.is_string() and value.to_string() == "quit":
            self.quit_now()

    def quit_now(self):
        self.closing = True
        self.quit()

    def on_close(self, win):
        # Ask first: close only the window (the server and its tasks go on) or stop the server too.
        if self.closing:
            return self.save_size(win)
        n = working_tasks()
        dlg = Adw.AlertDialog(heading=t("title"), body=t("body") + ("\n\n" + t("busy", n=n) if n else ""))
        dlg.add_response("cancel", t("cancel"))
        dlg.add_response("window", t("window"))
        dlg.add_response("stop", t("stop"))
        dlg.set_response_appearance("stop", Adw.ResponseAppearance.DESTRUCTIVE)
        dlg.set_default_response("window")
        dlg.set_close_response("cancel")
        dlg.connect("response", self.on_close_answer)
        dlg.present(win)
        return True

    def on_close_answer(self, dlg, response):
        if response == "cancel":
            return
        if response == "stop":
            stop_server()
        self.closing = True
        self.win.close()

    def save_size(self, win):
        try:
            with open(SIZE_FILE, "w") as f:
                json.dump({"w": win.get_width(), "h": win.get_height()}, f)
        except Exception:
            pass
        return False


if __name__ == "__main__":
    sys.exit(PanelApp().run(sys.argv))
