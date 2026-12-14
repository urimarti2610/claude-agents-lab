# Install the panel as a desktop app that starts the server if needed, then open it.
APP := $(HOME)/Applications/Claude Panel.app
UNIT := $(HOME)/.config/systemd/user/claude-panel.service
DESKTOP := $(HOME)/.local/share/applications/claude-panel.desktop
ICONS := $(HOME)/.local/share/icons/hicolor
# Linux menu entry: a native window (panel/desktop.py: GTK 4 + WebKitGTK, no browser) when those
# libraries are installed, else the Chrome app window (panel/app.sh).
NATIVE := $(shell python3 -c 'import gi; gi.require_version("Gtk","4.0"); gi.require_version("Adw","1"); gi.require_version("WebKit","6.0")' 2>/dev/null && echo 1)
LAUNCH := $(if $(NATIVE),$(CURDIR)/panel/desktop.py,$(CURDIR)/panel/app.sh)
WMCLASS := $(if $(NATIVE),dev.claudeagentslab.Panel,ClaudePanel)

.PHONY: start-mac start-linux

# macOS: (re)create ~/Applications/Claude Panel.app. With the Command Line Tools (git on a Mac comes with
# them; else `xcode-select --install`) it is a native window (panel/desktop-mac.swift: the system's WebKit,
# no browser); without them, the Chrome app window (panel/app.sh).
start-mac:
	@# The previous app goes first: the native one and the Chrome one have different files inside.
	@rm -rf "$(HOME)/Applications/Claude Panel.app"
	@if xcode-select -p >/dev/null 2>&1; then \
	  echo "Building the native window (a few seconds)"; \
	  mkdir -p "$(APP)/Contents/MacOS" "$(APP)/Contents/Resources" && \
	  xcrun swiftc -O -swift-version 5 -o "$(APP)/Contents/MacOS/ClaudePanel" panel/desktop-mac.swift && \
	  sed 's|@PANEL_DIR@|$(CURDIR)/panel|' panel/Info.plist.in > "$(APP)/Contents/Info.plist"; \
	else \
	  echo "No Command Line Tools (xcode-select --install): using a Chrome window instead"; \
	  osacompile -o "$(APP)" -e 'do shell script "/bin/zsh -lc \"$(CURDIR)/panel/app.sh\" >/dev/null 2>&1 &"' && \
	  rm -f "$(APP)/Contents/Resources/Assets.car" && \
	  { plutil -remove CFBundleIconName "$(APP)/Contents/Info.plist" 2>/dev/null || true; }; \
	fi
	@# osacompile writes the default script icon to Assets.car (CFBundleIconName), which macOS prefers over
	@# applet.icns: dropped above so ours shows. The native app names its icon AppIcon in Info.plist.
	@# The art fills 824/1024 of each size with a transparent margin (Apple's icon grid); a full-bleed
	@# icon gets drawn inside a grey frame on macOS 26.
	@ICNS="$(APP)/Contents/Resources/$$([ -x "$(APP)/Contents/MacOS/ClaudePanel" ] && echo AppIcon || echo applet).icns" && \
	  ICONSET="$$(mktemp -d)/icon.iconset" && mkdir "$$ICONSET" && \
	  for s in 16 32 128 256 512; do f="$$ICONSET/icon_$${s}x$${s}.png"; \
	    sips -z $$((s*824/1024)) $$((s*824/1024)) panel/icon-512.png --out "$$f" >/dev/null && sips -p $$s $$s "$$f" >/dev/null; done && \
	  iconutil -c icns "$$ICONSET" -o "$$ICNS"
	@# Sign the finished bundle (ad hoc) so macOS runs it.
	@codesign --force --sign - "$(APP)" 2>/dev/null; touch "$(APP)"
	@echo "Created $(APP)"
	@open "$(APP)"

# Linux: a systemd user service (starts at login, restarts after a crash) and a menu entry.
# The service runs through a login shell so PATH reaches node and claude.
start-linux:
	@# A failing install (e.g. pnpm's minimumReleaseAge on a very new package) doesn't stop it when
	@# dependencies are already installed: the panel keeps running on those.
	@cd panel && { pnpm install --frozen-lockfile --silent || { [ -d node_modules ] && echo "pnpm install failed: keeping the installed dependencies"; }; }
	@mkdir -p "$(dir $(UNIT))" "$(dir $(DESKTOP))"
	@# The icon goes in the user's icon theme under a name: GNOME caches icons by path, so pointing the menu
	@# entry at panel/icon-512.png would keep showing an old logo after it changes.
	@for s in 192 512; do mkdir -p "$(ICONS)/$${s}x$${s}/apps" && cp panel/icon-$$s.png "$(ICONS)/$${s}x$${s}/apps/claude-panel.png"; done
	@mkdir -p "$(ICONS)/scalable/apps" && cp panel/icon.svg "$(ICONS)/scalable/apps/claude-panel.svg" && touch "$(ICONS)"
	@gtk-update-icon-cache -f -t "$(ICONS)" >/dev/null 2>&1 || true
	@printf '%s\n' '[Unit]' 'Description=Claude Panel' '' '[Service]' \
	  'WorkingDirectory=$(CURDIR)/panel' "ExecStart=/bin/bash -lc 'exec node server.mjs'" \
	  'Restart=on-failure' '' '[Install]' 'WantedBy=default.target' > "$(UNIT)"
	@printf '%s\n' '[Desktop Entry]' 'Type=Application' 'Name=Claude Panel' \
	  'Exec="$(LAUNCH)"' 'Icon=claude-panel' \
	  'StartupWMClass=$(WMCLASS)' 'Categories=Development;' 'Keywords=claude;panel;agents;jira;github;' > "$(DESKTOP)"
	@systemctl --user daemon-reload && systemctl --user enable claude-panel.service
	@echo "Created $(UNIT) and $(DESKTOP)"
	@$(if $(NATIVE),,echo "Chrome window: install gtk4 libadwaita webkitgtk6.0 python3-gobject for the native one, then re-run")
	@"$(LAUNCH)" >/dev/null 2>&1 &
