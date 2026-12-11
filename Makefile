# Install the panel as a desktop app that starts the server if needed, then open it.
APP := $(HOME)/Applications/Claude Panel.app
UNIT := $(HOME)/.config/systemd/user/claude-panel.service
DESKTOP := $(HOME)/.local/share/applications/claude-panel.desktop

.PHONY: start-mac start-linux

# macOS: (re)create ~/Applications/Claude Panel.app.
start-mac:
	@osacompile -o "$(APP)" -e 'do shell script "/bin/zsh -lc \"$(CURDIR)/panel/app.sh\" >/dev/null 2>&1 &"'
	@ICONSET="$$(mktemp -d)/icon.iconset" && mkdir "$$ICONSET" && \
	  for s in 16 32 128 256 512; do sips -z $$s $$s panel/icon-512.png --out "$$ICONSET/icon_$${s}x$${s}.png" >/dev/null; done && \
	  iconutil -c icns "$$ICONSET" -o "$(APP)/Contents/Resources/applet.icns" && touch "$(APP)"
	@echo "Created $(APP)"
	@open "$(APP)"

# Linux: a systemd user service (starts at login, restarts after a crash) and a menu entry.
# The service runs through a login shell so PATH reaches node and claude.
start-linux:
	@cd panel && pnpm install --frozen-lockfile --silent
	@mkdir -p "$(dir $(UNIT))" "$(dir $(DESKTOP))"
	@printf '%s\n' '[Unit]' 'Description=Claude Panel' '' '[Service]' \
	  'WorkingDirectory=$(CURDIR)/panel' "ExecStart=/bin/bash -lc 'exec node server.mjs'" \
	  'Restart=on-failure' '' '[Install]' 'WantedBy=default.target' > "$(UNIT)"
	@printf '%s\n' '[Desktop Entry]' 'Type=Application' 'Name=Claude Panel' \
	  'Exec="$(CURDIR)/panel/app.sh"' 'Icon=$(CURDIR)/panel/icon-512.png' \
	  'StartupWMClass=ClaudePanel' 'Categories=Development;' > "$(DESKTOP)"
	@systemctl --user daemon-reload && systemctl --user enable claude-panel.service
	@echo "Created $(UNIT) and $(DESKTOP)"
	@panel/app.sh >/dev/null 2>&1 &
