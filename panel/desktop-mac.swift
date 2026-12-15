// Claude Panel as a native macOS app: its own window with the system's WebKit (WKWebView), no browser.
//
// The macOS twin of desktop.py. Before it, the app opened a second Chrome with its own profile, and macOS
// treats both Chromes as one app: the Dock icon and links from other apps landed in the panel's empty
// profile, as if the person's own had gone. This uses what macOS already has, so it adds nothing to install.
//
// Loads the panel; when the server doesn't answer, starts it with start.sh (through a login shell, so PATH
// reaches node and claude) and loads it once it answers. Links to other sites open in the default browser,
// downloads go to ~/Downloads, and the page's notifications become macOS notifications.
// Built by `make start-mac` (needs the Command Line Tools: `xcode-select --install`).
import AppKit
import UserNotifications
import WebKit

let port = ProcessInfo.processInfo.environment["CLAUDE_PANEL_PORT"] ?? "4777"
let origin = "http://127.0.0.1:\(port)"
// The repo's panel folder, written into Info.plist by `make start-mac`.
let panelDir = Bundle.main.object(forInfoDictionaryKey: "ClaudePanelDir") as? String ?? ""
let spanish = (Locale.preferredLanguages.first ?? "").hasPrefix("es")

func t(_ es: String, _ en: String) -> String { spanish ? es : en }

func isPanel(_ url: URL) -> Bool {
  url.scheme == "http" && url.host == "127.0.0.1" && url.port == Int(port)
}

// A synchronous request to the server, for the moment the app quits. nil: no answer.
func ask(_ path: String, post: Data? = nil, timeout: TimeInterval) -> Data? {
  var req = URLRequest(url: URL(string: origin + path)!, timeoutInterval: timeout)
  if let post = post {
    req.httpMethod = "POST"
    req.httpBody = post
    req.setValue("application/json", forHTTPHeaderField: "Content-Type")
    req.setValue(origin, forHTTPHeaderField: "Origin")
  }
  var out: Data?
  let done = DispatchSemaphore(value: 0)
  URLSession.shared.dataTask(with: req) { data, res, _ in
    if (res as? HTTPURLResponse)?.statusCode == 200 { out = data ?? Data() }
    done.signal()
  }.resume()
  _ = done.wait(timeout: .now() + timeout + 0.5)
  return out
}

// Tasks working right now; nil when the server isn't running.
func workingTasks() -> Int? {
  guard let data = ask("/api/state", timeout: 1.5) else { return nil }
  let chats = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["chats"] as? [[String: Any]] ?? []
  return chats.filter { $0["status"] as? String == "working" }.count
}

// The page's Notification API, backed by macOS notifications (WKWebView has none of its own).
// Permission is always granted here: macOS asks the person once, for the whole app.
let notificationShim = """
(() => {
  const live = new Map(); let seq = 0;
  class PanelNotification extends EventTarget {
    constructor(title, o = {}) {
      super();
      this.title = String(title); this.body = o.body ? String(o.body) : ""; this.tag = o.tag ? String(o.tag) : "";
      this.onclick = null; this._id = String(++seq);
      live.set(this._id, this);
      if (live.size > 100) live.delete(live.keys().next().value);
      window.webkit.messageHandlers.notify.postMessage({ id: this._id, title: this.title, body: this.body, tag: this.tag });
    }
    close() { live.delete(this._id); }
    static get permission() { return "granted"; }
    static requestPermission(cb) { if (cb) cb("granted"); return Promise.resolve("granted"); }
  }
  window.Notification = PanelNotification;
  window.__panelNotificationClicked = (id) => {
    const n = live.get(id); if (!n) return;
    live.delete(id);
    if (n.onclick) n.onclick({ target: n });
    n.dispatchEvent(new Event("click"));
  };
})();
"""

func placeholder(_ text: String) -> String {
  """
  <!doctype html><meta charset=utf-8><meta name=color-scheme content="light dark">
  <body style="margin:0;height:100vh;display:grid;place-content:center;font:15px -apple-system,system-ui;color:#59636e">
  <p>\(text)</p>
  """
}

// Esc takes a plain window out of full screen. Here Esc belongs to the page (close a menu, a dialog…), so the window
// ignores it; ⌃⌘F and the green button still leave full screen.
class PanelWindow: NSWindow {
  override func cancelOperation(_ sender: Any?) {}
}

class Panel: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate,
  WKScriptMessageHandler, WKDownloadDelegate, UNUserNotificationCenterDelegate
{
  var window: NSWindow!
  var web: WKWebView!
  var quitting = false
  var startedServer = false
  var waiting = false  // showing a placeholder instead of the panel
  var retry: Timer?
  var downloads: [ObjectIdentifier: URL] = [:]

  func applicationDidFinishLaunching(_ note: Notification) {
    buildMenu()
    let center = UNUserNotificationCenter.current()
    center.delegate = self
    center.requestAuthorization(options: [.alert, .sound]) { _, _ in }

    let config = WKWebViewConfiguration()
    config.websiteDataStore = .default()  // kept across launches: language, preferences, drafts
    config.mediaTypesRequiringUserActionForPlayback = []  // the beep when a task needs you
    let content = config.userContentController
    content.add(self, name: "panel")  // postMessage("quit"): Preferences → Stop and close
    content.add(self, name: "notify")
    content.addUserScript(WKUserScript(source: notificationShim, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    web = WKWebView(frame: .zero, configuration: config)
    web.navigationDelegate = self
    web.uiDelegate = self

    window = PanelWindow(
      contentRect: NSRect(x: 0, y: 0, width: 1500, height: 950),
      styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
    window.title = "Claude Panel"
    window.contentView = web
    window.delegate = self
    window.minSize = NSSize(width: 480, height: 400)
    window.tabbingMode = .disallowed
    window.center()
    window.setFrameAutosaveName("ClaudePanelWindow")  // size and place, restored on the next launch
    window.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
    loadPanel()
  }

  // ---------- server ----------

  func loadPanel() {
    waiting = false
    retry?.invalidate()
    web.load(URLRequest(url: URL(string: origin + "/")!))
  }

  func showWaiting(_ text: String) {
    waiting = true
    web.loadHTMLString(placeholder(text), baseURL: nil)
    retry?.invalidate()
    retry = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
      URLSession.shared.dataTask(with: URLRequest(url: URL(string: origin + "/api/state")!, timeoutInterval: 1)) { _, res, _ in
        guard (res as? HTTPURLResponse)?.statusCode == 200 else { return }
        DispatchQueue.main.async { if self?.waiting == true { self?.loadPanel() } }
      }.resume()
    }
  }

  func startServer() {
    startedServer = true
    showWaiting(t("Arrancando el servidor del panel…", "Starting the panel server…"))
    let p = Process()
    p.executableURL = URL(fileURLWithPath: "/bin/zsh")
    // start.sh's path goes in as $0, so the shell never parses it.
    p.arguments = ["-lc", "exec \"$0\" --no-open", panelDir + "/start.sh"]
    p.standardInput = FileHandle.nullDevice
    p.standardOutput = FileHandle.nullDevice
    p.standardError = FileHandle.nullDevice
    p.terminationHandler = { proc in
      guard proc.terminationStatus != 0 else { return }
      DispatchQueue.main.async {
        let log = (ProcessInfo.processInfo.environment["TMPDIR"] ?? "/tmp/") + "claude-panel-" + NSUserName() + ".log"
        if self.waiting {
          self.showWaiting(t("El servidor no arranca. Mira el registro en ", "The server doesn't start. See the log at ") + "<code>\(log)</code>")
        }
      }
    }
    do { try p.run() } catch {
      showWaiting(t("No encuentro start.sh en ", "Can't find start.sh in ") + "<code>\(panelDir)</code>. "
        + t("Vuelve a ejecutar <code>make start-mac</code> en el repo.", "Run <code>make start-mac</code> in the repo again."))
    }
  }

  // ---------- page ----------

  // Only a panel address that doesn't answer: a link sent to the browser or a download also ends here.
  func webView(_ web: WKWebView, didFailProvisionalNavigation nav: WKNavigation!, withError error: Error) {
    let e = error as NSError
    guard !waiting, e.domain == NSURLErrorDomain, e.code != NSURLErrorCancelled,
      (e.userInfo[NSURLErrorFailingURLErrorKey] as? URL).map(isPanel) ?? true
    else { return }
    if !startedServer { startServer() }
    else { showWaiting(t("Sin conexión con el servidor del panel. Reintentando…", "No connection with the panel server. Retrying…")) }
  }

  func webViewWebContentProcessDidTerminate(_ web: WKWebView) { loadPanel() }

  // The panel stays in the window; any other site goes to the default browser.
  func webView(_ web: WKWebView, decidePolicyFor action: WKNavigationAction,
               decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
    guard let url = action.request.url else { return decisionHandler(.allow) }
    let inFrame = action.targetFrame.map { !$0.isMainFrame } ?? false
    if isPanel(url) || inFrame || ["about", "data", "blob"].contains(url.scheme ?? "") {
      return decisionHandler(action.shouldPerformDownload ? .download : .allow)
    }
    decisionHandler(.cancel)
    openOutside(url)
  }

  func webView(_ web: WKWebView, decidePolicyFor response: WKNavigationResponse,
               decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
    let disposition = (response.response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Content-Disposition") ?? ""
    decisionHandler(disposition.lowercased().hasPrefix("attachment") || !response.canShowMIMEType ? .download : .allow)
  }

  // window.open and target=_blank: to the default browser too.
  func webView(_ web: WKWebView, createWebViewWith config: WKWebViewConfiguration, for action: WKNavigationAction,
               windowFeatures: WKWindowFeatures) -> WKWebView? {
    if let url = action.request.url { openOutside(url) }
    return nil
  }

  func openOutside(_ url: URL) {
    // Only web and mail links: nothing that could open another app's URL scheme.
    if ["http", "https", "mailto"].contains(url.scheme ?? "") { NSWorkspace.shared.open(url) }
  }

  // <input type=file>: attach files to a message.
  func webView(_ web: WKWebView, runOpenPanelWith params: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo,
               completionHandler: @escaping ([URL]?) -> Void) {
    let open = NSOpenPanel()
    open.allowsMultipleSelection = params.allowsMultipleSelection
    open.canChooseDirectories = params.allowsDirectories
    open.canChooseFiles = true
    open.beginSheetModal(for: window) { answer in completionHandler(answer == .OK ? open.urls : nil) }
  }

  // ---------- downloads: to ~/Downloads, then shown in Finder ----------

  func webView(_ web: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
    download.delegate = self
  }

  func webView(_ web: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
    download.delegate = self
  }

  func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String,
                completionHandler: @escaping (URL?) -> Void) {
    let dir = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask)[0]
    let name = (suggestedFilename as NSString).lastPathComponent
    let base = (name as NSString).deletingPathExtension, ext = (name as NSString).pathExtension
    var dest = dir.appendingPathComponent(name.isEmpty ? "download" : name)
    var n = 2
    while FileManager.default.fileExists(atPath: dest.path) {
      dest = dir.appendingPathComponent("\(base) (\(n))" + (ext.isEmpty ? "" : ".\(ext)"))
      n += 1
    }
    downloads[ObjectIdentifier(download)] = dest
    completionHandler(dest)
  }

  func downloadDidFinish(_ download: WKDownload) {
    if let dest = downloads.removeValue(forKey: ObjectIdentifier(download)) {
      NSWorkspace.shared.activateFileViewerSelecting([dest])
    }
  }

  func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
    downloads.removeValue(forKey: ObjectIdentifier(download))
  }

  // ---------- messages from the page ----------

  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
    if message.name == "panel", message.body as? String == "quit" {
      quitting = true
      NSApp.terminate(nil)
    } else if message.name == "notify", let o = message.body as? [String: Any] {
      let content = UNMutableNotificationContent()
      content.title = o["title"] as? String ?? ""
      content.body = o["body"] as? String ?? ""
      content.userInfo = ["id": o["id"] as? String ?? ""]
      // Same tag, same notification: a newer one replaces it, as in a browser.
      let tag = o["tag"] as? String ?? ""
      let id = tag.isEmpty ? UUID().uuidString : "tag:" + tag
      UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: id, content: content, trigger: nil), withCompletionHandler: nil)
    }
  }

  func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                              withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
    completionHandler([.banner, .list])
  }

  // Clicking a notification brings the window up and opens that task.
  func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                              withCompletionHandler completionHandler: @escaping () -> Void) {
    let id = (response.notification.request.content.userInfo["id"] as? String ?? "").filter(\.isNumber)
    DispatchQueue.main.async {
      self.window.makeKeyAndOrderFront(nil)
      NSApp.activate(ignoringOtherApps: true)
      self.web.evaluateJavaScript("window.__panelNotificationClicked && window.__panelNotificationClicked('\(id)')", completionHandler: nil)
    }
    completionHandler()
  }

  // ---------- window and quitting ----------

  @objc func reload(_ sender: Any?) {
    if waiting { loadPanel() } else { web.reload() }
  }

  // Closing the window quits the app; quitting asks first, like the Linux window.
  func windowShouldClose(_ sender: NSWindow) -> Bool {
    NSApp.terminate(nil)
    return false
  }

  func applicationShouldHandleReopen(_ app: NSApplication, hasVisibleWindows: Bool) -> Bool {
    window.makeKeyAndOrderFront(nil)
    return true
  }

  // Close only the app (the server and its tasks go on) or stop the server too.
  func applicationShouldTerminate(_ app: NSApplication) -> NSApplication.TerminateReply {
    if quitting { return .terminateNow }
    guard let busy = workingTasks() else { return .terminateNow }  // server already stopped
    let alert = NSAlert()
    alert.messageText = t("¿Cerrar Claude Panel?", "Close Claude Panel?")
    alert.informativeText = t(
      "Si solo cierras la ventana, el servidor sigue en marcha: las tareas siguen trabajando y te avisa si alguna te necesita.",
      "If you only close the window, the server keeps running: tasks keep working and you get a notice when one needs you.")
      + (busy > 0 ? "\n\n" + t("Ahora hay \(busy) tareas trabajando: si paras el servidor, se cortan.",
                               "\(busy) tasks are working right now: stopping the server cuts them off.") : "")
    alert.addButton(withTitle: t("Solo la ventana", "Just the window"))
    alert.addButton(withTitle: t("Parar el servidor también", "Stop the server too"))
    alert.addButton(withTitle: t("Cancelar", "Cancel")).keyEquivalent = "\u{1b}"
    switch alert.runModal() {
    case .alertFirstButtonReturn: return .terminateNow
    case .alertSecondButtonReturn:
      _ = ask("/api/stop", post: Data(#"{"force":true}"#.utf8), timeout: 3)
      return .terminateNow
    default: return .terminateCancel
    }
  }

  // Without an Edit menu, Cmd+C/V/X/A/Z do nothing in a web view.
  func buildMenu() {
    let main = NSMenu()
    func menu(_ title: String, _ items: [NSMenuItem]) -> NSMenu {
      let m = NSMenu(title: title)
      for i in items { m.addItem(i) }
      let holder = NSMenuItem()
      holder.submenu = m
      main.addItem(holder)
      return m
    }
    func item(_ title: String, _ action: Selector?, _ key: String, _ mods: NSEvent.ModifierFlags = .command,
              target: AnyObject? = nil) -> NSMenuItem {
      let i = NSMenuItem(title: title, action: action, keyEquivalent: key)
      i.keyEquivalentModifierMask = mods
      i.target = target
      return i
    }
    _ = menu("Claude Panel", [
      item(t("Acerca de Claude Panel", "About Claude Panel"), #selector(NSApplication.orderFrontStandardAboutPanel(_:)), ""),
      .separator(),
      item(t("Ocultar Claude Panel", "Hide Claude Panel"), #selector(NSApplication.hide(_:)), "h"),
      item(t("Ocultar otros", "Hide Others"), #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option]),
      item(t("Mostrar todo", "Show All"), #selector(NSApplication.unhideAllApplications(_:)), ""),
      .separator(),
      item(t("Salir de Claude Panel", "Quit Claude Panel"), #selector(NSApplication.terminate(_:)), "q"),
    ])
    _ = menu(t("Edición", "Edit"), [
      item(t("Deshacer", "Undo"), Selector(("undo:")), "z"),
      item(t("Rehacer", "Redo"), Selector(("redo:")), "z", [.command, .shift]),
      .separator(),
      item(t("Cortar", "Cut"), #selector(NSText.cut(_:)), "x"),
      item(t("Copiar", "Copy"), #selector(NSText.copy(_:)), "c"),
      item(t("Pegar", "Paste"), #selector(NSText.paste(_:)), "v"),
      item(t("Seleccionar todo", "Select All"), #selector(NSText.selectAll(_:)), "a"),
    ])
    _ = menu(t("Visualización", "View"), [
      item(t("Recargar", "Reload"), #selector(reload(_:)), "r", target: self),
      item(t("Pantalla completa", "Enter Full Screen"), #selector(NSWindow.toggleFullScreen(_:)), "f", [.command, .control]),
    ])
    NSApp.windowsMenu = menu(t("Ventana", "Window"), [
      item(t("Minimizar", "Minimize"), #selector(NSWindow.performMiniaturize(_:)), "m"),
      item(t("Zoom", "Zoom"), #selector(NSWindow.performZoom(_:)), ""),
      item(t("Cerrar", "Close"), #selector(NSWindow.performClose(_:)), "w"),
    ])
    NSApp.mainMenu = main
  }
}

let app = NSApplication.shared
let panel = Panel()
app.delegate = panel
app.setActivationPolicy(.regular)
app.run()
