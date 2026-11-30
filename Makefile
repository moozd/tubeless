.PHONY: build build-x11 tubeless tubeless-cef cef-helper cef-runtime cef-helper-darwin applets-dist install-applets tubeless-config tektest tubeless-icons test clean \
        install uninstall install-linux uninstall-linux install-darwin uninstall-darwin help \
        run-green run-amber run-config run-icons package-linux package-darwin

# UNAME_S picks which per-OS target `make install`/`make uninstall`
# dispatch to — Linux vs. Darwin are the only two this repo packages for
# (see package-linux/package-darwin below).
UNAME_S := $(shell uname -s)

BINARY_NAME=tubeless
BIN_DIR=bin

CMD_PATH=./cmd/$(BINARY_NAME)

# VERSION is baked into both binaries (see main.go's -version flag) and
# into packaging (Info.plist's CFBundleShortVersionString, nfpm/tarball
# filenames) via LDFLAGS below. Defaults to the nearest git tag; override
# for a build that shouldn't depend on the local git state.
VERSION ?= $(shell git describe --tags --always --dirty 2>/dev/null || echo 0.0.0-dev)
LDFLAGS = -X main.version=$(VERSION)

# PREFIX is the Linux install root — everything lands under
# $(PREFIX)/bin, $(PREFIX)/share/applications, $(PREFIX)/share/icons.
# Defaults to a per-user, no-sudo location; override for a system-wide
# install, e.g. `sudo make install PREFIX=/usr/local`.
PREFIX ?= $(HOME)/.local
BIN_INSTALL_DIR = $(PREFIX)/bin
# ZSH_COMPLETION_DIR is where install writes _tubeless: the oh-my-zsh
# completion folder when $ZSH is set (it is in fpath), else the XDG one.
ZSH_COMPLETION_DIR ?= $(if $(ZSH),$(ZSH)/cache/completions,$(PREFIX)/share/zsh/site-functions)
DESKTOP_DIR = $(PREFIX)/share/applications
ICON_DIR = $(PREFIX)/share/icons/hicolor/scalable/apps

# APP_DIR is where the macOS .app bundle installs — user-writable, no
# sudo, same reasoning as PREFIX's default above. Override for
# /Applications if you want it system-wide: `make install-darwin APP_DIR=/Applications`.
APP_DIR ?= $(HOME)/Applications
APP_BUNDLE = $(APP_DIR)/Tubeless.app

# Applets run in an embedded Chromium (CEF). CEF_ROOT is an unpacked
# CEF "minimal" distribution (cef-builds.spotifycdn.com); CEF_RUNTIME is
# where `make cef-runtime` lays out the files tubeless loads at run
# time: libcef with its resources and locales (the same files the first
# `tubeless exec` downloads), from CEF_ROOT with no download.
CEF_ROOT ?= $(HOME)/.cache/tubeless/cef
CEF_RUNTIME ?= $(HOME)/.local/share/tubeless/cef
CEF_API_VERSION = 15800
CEF_HELPER_SRC = pkg/applet/cef/helper/helper.c

# CEF_HEADERS are the vendored CEF C API headers (Linux). With them,
# every Linux build has applet support and needs no CEF download to
# compile; the CEF runtime downloads on the first `tubeless exec`.
CEF_HEADERS = third_party/cef
ifeq ($(UNAME_S),Linux)
TUBELESS_TAGS = wayland cef
TUBELESS_X11_TAGS = cef
TUBELESS_EXTRA = cef-helper
else
TUBELESS_TAGS = wayland
endif

# APPLETS_DIST is where applets-dist writes the prebuilt applets that
# installs and release packages ship.
APPLETS_DIST = $(BIN_DIR)/applets

# APPLETS=1 makes install-darwin and package-darwin build tubeless with
# applet support, put the CEF framework (from CEF_ROOT) and its helper
# apps in the bundle (see packaging/darwin/add-cef.sh), and the
# prebuilt applets in Contents/Resources/applets. Off by default: the
# release packages are built without applets.
APPLETS ?= 0
CEF_HELPER_DARWIN = $(BIN_DIR)/tubeless-cef-helper
ifeq ($(APPLETS),1)
DARWIN_TUBELESS = tubeless-cef cef-helper-darwin
DARWIN_GO_TAGS = -tags cef
else
DARWIN_TUBELESS = tubeless
endif

# APPLETS_DIR is where `tubeless exec <name>` finds applets.
APPLETS_DIR ?= $(HOME)/.config/tubeless/applets

help:
	@echo "Available targets:"
	@echo "  make build          - Build everything: tubeless (native Wayland on"
	@echo "                        Linux; the 'wayland' build tag is a no-op on"
	@echo "                        macOS/Windows, which always use their own"
	@echo "                        native Cocoa/Win32 backend regardless),"
	@echo "                        tubeless-config, tektest, and tubeless-icons"
	@echo "  make build-x11      - Build tubeless for X11 instead, for Linux"
	@echo "                        desktops without a Wayland compositor"
	@echo "  make run-green      - Build and run tubeless (green theme) with tektest"
	@echo "  make run-amber      - Build and run tubeless (amber theme) with tektest"
	@echo "  make run-config     - Run 'tubeless config' (the in-terminal settings UI)"
	@echo "  make run-icons      - Build and run the glyph/icon coverage previewer"
	@echo "  make test           - Run tests"
	@echo "  make install        - Detects the host OS (\$$(uname -s)) and runs"
	@echo "                        install-linux or install-darwin for it."
	@echo "  make uninstall      - Detects the host OS and runs uninstall-linux"
	@echo "                        or uninstall-darwin for it."
	@echo "  make install-linux  - build + install tubeless/tubeless-config,"
	@echo "                        a .desktop entry, and an icon to \$$PREFIX"
	@echo "                        (default $(PREFIX); override for a system-wide"
	@echo "                        install, e.g. \`sudo make install-linux PREFIX=/usr/local\`)"
	@echo "  make uninstall-linux - Remove exactly what 'make install-linux' placed."
	@echo "                        Never touches ~/.config/tubeless/config.toml."
	@echo "  make install-darwin - macOS only, run on an actual Mac (GLFW's Cocoa"
	@echo "                        backend can't be cross-compiled from Linux):"
	@echo "                        builds a Tubeless.app bundle into \$$APP_DIR"
	@echo "                        (default $(APP_DIR)) and symlinks tubeless/"
	@echo "                        tubeless-config into \$$CLI_BIN_DIR (default"
	@echo "                        $(CLI_BIN_DIR)) so they run from any Terminal"
	@echo "                        shell, not just Finder"
	@echo "                        and adds the ssh-integration block to ~/.ssh/config"
	@echo "  make uninstall-darwin - Remove the installed Tubeless.app bundle"
	@echo "                        and its \$$CLI_BIN_DIR symlinks."
	@echo "                        and the ssh-integration block from ~/.ssh/config."
	@echo "  make package-linux  - Build for the host arch (override with"
	@echo "                        GOARCH_TARGET=amd64|arm64) and package as"
	@echo "                        .deb/.rpm/Arch pkg (via nfpm) + .tar.gz into dist/"
	@echo "  make package-darwin - Build a Tubeless.app (with icon) for the host"
	@echo "                        arch and zip it into dist/. Run per-arch on an"
	@echo "                        actual Mac of that architecture."
	@echo "  make clean          - Remove build artifacts"
	@echo "  Add APPLETS=1 to install-darwin or package-darwin for applet"
	@echo "  support (needs CEF_ROOT, default $(CEF_ROOT), and node for the applets)."

build: tubeless tubeless-config tektest tubeless-icons

build-x11: $(TUBELESS_EXTRA)
	@mkdir -p $(BIN_DIR)
	go build -tags "$(TUBELESS_X11_TAGS)" -ldflags "$(LDFLAGS)" -o $(BIN_DIR)/$(BINARY_NAME) $(CMD_PATH)
	@echo "Built $(BIN_DIR)/$(BINARY_NAME) (X11)"

tubeless: $(TUBELESS_EXTRA)
	@mkdir -p $(BIN_DIR)
	go build -tags "$(TUBELESS_TAGS)" -ldflags "$(LDFLAGS)" -o $(BIN_DIR)/$(BINARY_NAME) $(CMD_PATH)
	@echo "Built $(BIN_DIR)/$(BINARY_NAME)"

# tubeless-cef is tubeless with applet support: the macOS APPLETS=1
# build uses it. On Linux, `make tubeless` already has applet support.
tubeless-cef: $(TUBELESS_EXTRA)
	@mkdir -p $(BIN_DIR)
	go build -tags "wayland cef" -ldflags "$(LDFLAGS)" -o $(BIN_DIR)/$(BINARY_NAME) $(CMD_PATH)
	@echo "Built $(BIN_DIR)/$(BINARY_NAME) (with applets)"

# cef-helper builds the Linux helper CEF starts its sub-processes with.
# It loads libcef at run time (TUBELESS_CEF_LIB), so it needs only the
# vendored headers.
cef-helper:
	@mkdir -p $(BIN_DIR)
	cc -O2 -fno-stack-protector -I$(CEF_HEADERS) -DCEF_API_VERSION=$(CEF_API_VERSION) \
	    -Ipkg/applet/cef $(CEF_HELPER_SRC) pkg/applet/cef/cefload.c -ldl \
	    -o $(BIN_DIR)/tubeless-cef-helper
	@echo "Built $(BIN_DIR)/tubeless-cef-helper"

cef-runtime:
	@test -f $(CEF_ROOT)/Release/libcef.so || \
	    { echo "CEF_ROOT=$(CEF_ROOT) has no Release/libcef.so"; exit 1; }
	@mkdir -p $(CEF_RUNTIME)
	ln -sfn $(CEF_ROOT)/Release/* $(CEF_ROOT)/Resources/* $(CEF_RUNTIME)/
	sed -n 's/^#define CEF_VERSION "\(.*\)"/\1/p' $(CEF_ROOT)/include/cef_version.h > $(CEF_RUNTIME)/VERSION
	@echo "CEF runtime ready in $(CEF_RUNTIME)"

# applets-dist prebuilds every applet in applets/ into $(APPLETS_DIST)
# for installs and release packages: npm packages install from the
# lockfiles, and only each bundle and its static files ship (see
# applet.Prebuild). Needs node and npm.
applets-dist:
	@rm -rf $(APPLETS_DIST)
	@for dir in applets/*/; do \
	    if [ -f $$dir/package.json ]; then \
	        (cd $$dir && npm ci --omit=dev --no-audit --no-fund) || exit 1; \
	    fi; \
	done
	go run ./cmd/tubeless-applet-bundle $(APPLETS_DIST) applets/*/

# cef-helper-darwin builds the helper binary for the macOS bundle. It
# loads the framework at run time, so it does not link it.
cef-helper-darwin:
	@mkdir -p $(BIN_DIR)
	cc -O2 -fno-stack-protector -I$(CEF_HEADERS) -DCEF_API_VERSION=$(CEF_API_VERSION) \
	    -Ipkg/applet/cef $(CEF_HELPER_SRC) pkg/applet/cef/cefload.c \
	    -o $(CEF_HELPER_DARWIN)
	@echo "Built $(CEF_HELPER_DARWIN)"

# install-applets copies every applet in applets/ to $(APPLETS_DIR) and
# installs its npm packages there from its lockfile.
install-applets:
	@mkdir -p $(APPLETS_DIR)
	cp applets/tubeless.d.ts applets/tsconfig.json $(APPLETS_DIR)/
	@for dir in applets/*/; do \
	    name=$$(basename $$dir); \
	    rsync -a --delete --exclude node_modules $$dir $(APPLETS_DIR)/$$name/ || exit 1; \
	    if [ -f $$dir/package.json ]; then \
	        (cd $(APPLETS_DIR)/$$name && npm ci --omit=dev --no-audit --no-fund) || exit 1; \
	    fi; \
	    echo "Installed applet $$name"; \
	done

# tubeless-config is the in-terminal settings UI; `tubeless config` runs it
# directly in the current terminal (see cmd/tubeless/main.go), no window.
tubeless-config:
	@mkdir -p $(BIN_DIR)
	go build -ldflags "$(LDFLAGS)" -o $(BIN_DIR)/tubeless-config ./cmd/tubeless-config
	@echo "Built $(BIN_DIR)/tubeless-config"

tektest:
	@mkdir -p $(BIN_DIR)
	go build -o $(BIN_DIR)/tektest ./cmd/tektest
	@echo "Built $(BIN_DIR)/tektest"

# tubeless-icons is the glyph/icon coverage previewer; run inside tubeless so
# it renders through the real atlas (see cmd/tubeless-icons/main.go).
tubeless-icons:
	@mkdir -p $(BIN_DIR)
	go build -ldflags "$(LDFLAGS)" -o $(BIN_DIR)/tubeless-icons ./cmd/tubeless-icons
	@echo "Built $(BIN_DIR)/tubeless-icons"

run-green: build
	$(BIN_DIR)/$(BINARY_NAME) --theme=green --shell=$(BIN_DIR)/tektest

run-amber: build
	$(BIN_DIR)/$(BINARY_NAME) --theme=amber --shell=$(BIN_DIR)/tektest

run-config: build
	$(BIN_DIR)/$(BINARY_NAME) config

run-icons: tubeless-icons
	$(BIN_DIR)/$(BINARY_NAME) --shell=$(BIN_DIR)/tubeless-icons

test:
	go test -v ./...

# install dispatches to whichever per-OS target matches the host, so
# `make install` alone is the one command that works everywhere — no more
# remembering to type install-darwin on a Mac.
install:
ifeq ($(UNAME_S),Darwin)
	@$(MAKE) install-darwin
else
	@$(MAKE) install-linux
endif

# uninstall mirrors install's OS dispatch above.
uninstall:
ifeq ($(UNAME_S),Darwin)
	@$(MAKE) uninstall-darwin
else
	@$(MAKE) uninstall-linux
endif

# install-linux is Linux-only (desktop entries and the XDG icon theme
# directory layout are Linux/freedesktop conventions) — see install-darwin
# for macOS. tektest is deliberately excluded: it's a dev-only VT
# test-pattern generator (see run-green/run-amber above), not something a
# system install should ship.
install-linux: tubeless tubeless-config
	@mkdir -p $(BIN_INSTALL_DIR) $(DESKTOP_DIR) $(ICON_DIR)
	cp $(BIN_DIR)/$(BINARY_NAME) $(BIN_INSTALL_DIR)/
	cp $(BIN_DIR)/tubeless-config $(BIN_INSTALL_DIR)/
	cp $(BIN_DIR)/tubeless-cef-helper $(BIN_INSTALL_DIR)/
	@if command -v npm >/dev/null 2>&1; then \
	    $(MAKE) applets-dist && rm -rf $(PREFIX)/share/tubeless/applets && \
	    mkdir -p $(PREFIX)/share/tubeless && cp -r $(APPLETS_DIST) $(PREFIX)/share/tubeless/applets; \
	else \
	    echo "npm not found: applets not installed (applets-dist needs node)"; \
	fi
	@mkdir -p $(ZSH_COMPLETION_DIR)
	$(BIN_DIR)/$(BINARY_NAME) completion zsh > $(ZSH_COMPLETION_DIR)/_tubeless
	cp packaging/icon.svg $(ICON_DIR)/tubeless.svg
	sed -e 's|__EXEC__|$(BIN_INSTALL_DIR)/$(BINARY_NAME)|' \
	    -e 's|__ICON__|tubeless|' \
	    packaging/tubeless.desktop > $(DESKTOP_DIR)/tubeless.desktop
	@command -v update-desktop-database >/dev/null 2>&1 && \
	    update-desktop-database $(DESKTOP_DIR) 2>/dev/null || true
	@command -v gtk-update-icon-cache >/dev/null 2>&1 && \
	    gtk-update-icon-cache -f -t $(PREFIX)/share/icons/hicolor 2>/dev/null || true
	@echo "Installed $(BINARY_NAME) + tubeless-config to $(BIN_INSTALL_DIR)"
	@echo "Installed desktop entry to $(DESKTOP_DIR)/tubeless.desktop"
	@echo "Installed zsh completion to $(ZSH_COMPLETION_DIR)/_tubeless"
	@echo "Now run, as your own user (not via sudo): tubeless ssh-integration install"
	@echo "  so ssh from inside tubeless forwards its terminfo entry to remote hosts."
	@echo "Your config at ~/.config/tubeless/config.toml is untouched."

uninstall-linux:
	rm -f $(BIN_INSTALL_DIR)/$(BINARY_NAME) $(BIN_INSTALL_DIR)/tubeless-config $(BIN_INSTALL_DIR)/tubeless-cef-helper
	rm -rf $(PREFIX)/share/tubeless/applets
	rm -f $(ZSH_COMPLETION_DIR)/_tubeless
	rm -f $(DESKTOP_DIR)/tubeless.desktop
	rm -f $(ICON_DIR)/tubeless.svg
	@command -v update-desktop-database >/dev/null 2>&1 && \
	    update-desktop-database $(DESKTOP_DIR) 2>/dev/null || true
	@echo "Uninstalled $(BINARY_NAME) + tubeless-config, desktop entry, and icon."
	@echo "Your config at ~/.config/tubeless/config.toml was left in place."

# CLI_BIN_DIR is where install-darwin symlinks the CLI binaries so they're
# runnable from any Terminal shell — dropping something only inside the
# .app bundle isn't enough (Contents/MacOS isn't on PATH, and a
# Finder-launched app can't be run as a CLI command). Deliberately not
# /usr/local/bin: on Apple Silicon Macs it's root-owned (the same reason
# Homebrew uses /opt/homebrew there instead), so writing to it needs sudo.
# ~/.local/bin needs no sudo, matching the Linux install target's default,
# but isn't on macOS's PATH by default — see the .zprofile bootstrap below.
CLI_BIN_DIR ?= $(HOME)/.local/bin
ICNS = packaging/darwin/tubeless.icns

# ASSETS_CAR is macOS 26 "Tahoe"'s native adaptive icon (see
# make-assets-car.sh's own doc comment for why tubeless.icns alone
# renders wrong there) — optional until packaging/darwin/tubeless.icon
# is authored in Icon Composer, at which point install-darwin/
# package-darwin below pick it up automatically alongside the .icns.
ASSETS_CAR = packaging/darwin/assets-car-build/Assets.car

# install-darwin builds a minimal Tubeless.app bundle. Must be run on an
# actual Mac: GLFW's macOS backend needs the real Cocoa/OpenGL frameworks,
# which can't be cross-compiled from this Makefile's usual Linux host.
# codesign --sign - (ad hoc, no certificate) doesn't get past Gatekeeper
# on its own — that needs a paid Apple Developer ID and notarization —
# but it's the difference between macOS calling an unsigned, quarantined
# app "damaged and can't be opened" (blocked outright) versus "from an
# unidentified developer" (allow via System Settings > Privacy & Security,
# or `xattr -cr` the quarantine flag away, same as install.sh does).
install-darwin: $(DARWIN_TUBELESS) tubeless-config $(ICNS)
	@mkdir -p $(APP_BUNDLE)/Contents/MacOS $(APP_BUNDLE)/Contents/Resources $(CLI_BIN_DIR)
	cp $(BIN_DIR)/$(BINARY_NAME) $(APP_BUNDLE)/Contents/MacOS/
	cp $(BIN_DIR)/tubeless-config $(APP_BUNDLE)/Contents/MacOS/
	sed -e 's|__VERSION__|$(VERSION)|' packaging/darwin/Info.plist > $(APP_BUNDLE)/Contents/Info.plist
	cp $(ICNS) $(APP_BUNDLE)/Contents/Resources/
	packaging/darwin/make-assets-car.sh
	@if [ -f $(ASSETS_CAR) ]; then \
		cp $(ASSETS_CAR) $(APP_BUNDLE)/Contents/Resources/; \
		plutil -replace CFBundleIconName -string tubeless $(APP_BUNDLE)/Contents/Info.plist; \
	fi
	@if [ "$(APPLETS)" = 1 ]; then \
		packaging/darwin/add-cef.sh $(APP_BUNDLE) $(CEF_ROOT) $(CEF_HELPER_DARWIN) $(VERSION) || exit 1; \
		if command -v npm >/dev/null 2>&1; then \
			$(MAKE) applets-dist && rm -rf $(APP_BUNDLE)/Contents/Resources/applets && \
			cp -R $(APPLETS_DIST) $(APP_BUNDLE)/Contents/Resources/applets || exit 1; \
		else \
			echo "npm not found: applets not installed (applets-dist needs node)"; \
		fi; \
	fi
	codesign --force --deep --sign - $(APP_BUNDLE)
	ln -sf $(APP_BUNDLE)/Contents/MacOS/$(BINARY_NAME) $(CLI_BIN_DIR)/$(BINARY_NAME)
	ln -sf $(APP_BUNDLE)/Contents/MacOS/tubeless-config $(CLI_BIN_DIR)/tubeless-config
	$(APP_BUNDLE)/Contents/MacOS/$(BINARY_NAME) ssh-integration install
	@grep -qs '$(CLI_BIN_DIR)' $(HOME)/.zprofile 2>/dev/null || \
	    printf '\n# Added by tubeless'"'"'s install-darwin\nexport PATH="$(CLI_BIN_DIR):$$PATH"\n' >> $(HOME)/.zprofile
	@echo "Installed $(APP_BUNDLE)"
	@echo "Symlinked $(BINARY_NAME) + tubeless-config into $(CLI_BIN_DIR)"
	@echo "Added tubeless's ssh block to ~/.ssh/config so ssh from inside tubeless forwards its terminfo (remove with: tubeless ssh-integration remove)"
	@echo "Added $(CLI_BIN_DIR) to PATH in ~/.zprofile if it wasn't already there — open a new terminal (or run: source ~/.zprofile)"
	@echo "Your config at ~/.config/tubeless/config.toml is untouched."

# $(ICNS) is only (re)built when packaging/icon.svg is newer than it —
# make-icns.sh needs macOS-native tooling (sips/qlmanage/iconutil), so this
# rule only ever runs on a real Mac, same constraint as install-darwin itself.
$(ICNS): packaging/icon.svg packaging/darwin/make-icns.sh
	packaging/darwin/make-icns.sh

uninstall-darwin:
	-$(APP_BUNDLE)/Contents/MacOS/$(BINARY_NAME) ssh-integration remove
	rm -rf $(APP_BUNDLE)
	rm -f $(CLI_BIN_DIR)/$(BINARY_NAME) $(CLI_BIN_DIR)/tubeless-config
	@echo "Removed $(APP_BUNDLE) and its $(CLI_BIN_DIR) symlinks."
	@echo "Your config at ~/.config/tubeless/config.toml was left in place."

DIST_DIR = dist
GOARCH_TARGET ?= $(shell go env GOARCH)
NFPM ?= go run github.com/goreleaser/nfpm/v2/cmd/nfpm@latest

# package-linux builds tubeless + tubeless-config for GOARCH_TARGET (the
# host arch by default) and packages them as .deb/.rpm/an Arch pkg (via
# nfpm, see packaging/nfpm.yaml) plus a generic .tar.gz, all under dist/.
# Deliberately doesn't cross-build both amd64 and arm64 in one invocation:
# GLFW's cgo dependency needs a matching cross-toolchain to cross-compile
# reliably, so each arch is packaged on its own native runner in CI
# instead (override GOARCH_TARGET locally if you do have that toolchain).
package-linux: cef-helper applets-dist
	@mkdir -p $(DIST_DIR)/linux-$(GOARCH_TARGET)/bin $(DIST_DIR)/linux-$(GOARCH_TARGET)/share/tubeless
	GOARCH=$(GOARCH_TARGET) go build -tags "wayland cef" -ldflags "$(LDFLAGS)" -o $(DIST_DIR)/linux-$(GOARCH_TARGET)/bin/$(BINARY_NAME) $(CMD_PATH)
	GOARCH=$(GOARCH_TARGET) go build -ldflags "$(LDFLAGS)" -o $(DIST_DIR)/linux-$(GOARCH_TARGET)/bin/tubeless-config ./cmd/tubeless-config
	cp $(BIN_DIR)/tubeless-cef-helper $(DIST_DIR)/linux-$(GOARCH_TARGET)/bin/
	rm -rf $(DIST_DIR)/linux-$(GOARCH_TARGET)/share/tubeless/applets
	cp -r $(APPLETS_DIST) $(DIST_DIR)/linux-$(GOARCH_TARGET)/share/tubeless/applets
	tar -C $(DIST_DIR)/linux-$(GOARCH_TARGET) -czf $(DIST_DIR)/tubeless-$(VERSION)-linux-$(GOARCH_TARGET).tar.gz bin share
	sed -e 's|__EXEC__|/usr/bin/$(BINARY_NAME)|' -e 's|__ICON__|tubeless|' \
	    packaging/tubeless.desktop > $(DIST_DIR)/tubeless-$(GOARCH_TARGET).desktop
	sed -e 's|__ARCH__|$(GOARCH_TARGET)|' -e 's|__VERSION__|$(VERSION)|' \
	    -e 's|__BIN_DIR__|$(DIST_DIR)/linux-$(GOARCH_TARGET)/bin|' \
	    -e 's|__APPLETS__|$(DIST_DIR)/linux-$(GOARCH_TARGET)/share/tubeless/applets|' \
	    -e 's|__DESKTOP__|$(DIST_DIR)/tubeless-$(GOARCH_TARGET).desktop|' \
	    packaging/nfpm.yaml > $(DIST_DIR)/nfpm-$(GOARCH_TARGET).yaml
	@for fmt in deb rpm archlinux; do \
		$(NFPM) package -f $(DIST_DIR)/nfpm-$(GOARCH_TARGET).yaml -p $$fmt -t $(DIST_DIR)/ || exit 1; \
	done
	@echo "Packages written to $(DIST_DIR)/"

# package-darwin builds a Tubeless.app for GOARCH_TARGET (the host arch —
# GLFW's Cocoa backend can't cross-compile, same constraint as
# install-darwin) with its .icns, and zips it into dist/. Run per-arch on
# an actual Mac of that architecture (arm64 and amd64 each need their own
# runner in CI — see .github/workflows/release.yml).
package-darwin: $(ICNS) $(if $(filter 1,$(APPLETS)),cef-helper-darwin applets-dist)
	@mkdir -p $(DIST_DIR)
	GOARCH=$(GOARCH_TARGET) go build $(DARWIN_GO_TAGS) -ldflags "$(LDFLAGS)" -o $(BIN_DIR)/$(BINARY_NAME) $(CMD_PATH)
	GOARCH=$(GOARCH_TARGET) go build -ldflags "$(LDFLAGS)" -o $(BIN_DIR)/tubeless-config ./cmd/tubeless-config
	@rm -rf $(DIST_DIR)/Tubeless.app
	@mkdir -p $(DIST_DIR)/Tubeless.app/Contents/MacOS $(DIST_DIR)/Tubeless.app/Contents/Resources
	cp $(BIN_DIR)/$(BINARY_NAME) $(DIST_DIR)/Tubeless.app/Contents/MacOS/
	cp $(BIN_DIR)/tubeless-config $(DIST_DIR)/Tubeless.app/Contents/MacOS/
	sed -e 's|__VERSION__|$(VERSION)|' packaging/darwin/Info.plist > $(DIST_DIR)/Tubeless.app/Contents/Info.plist
	cp $(ICNS) $(DIST_DIR)/Tubeless.app/Contents/Resources/
	packaging/darwin/make-assets-car.sh
	@if [ -f $(ASSETS_CAR) ]; then \
		cp $(ASSETS_CAR) $(DIST_DIR)/Tubeless.app/Contents/Resources/; \
		plutil -replace CFBundleIconName -string tubeless $(DIST_DIR)/Tubeless.app/Contents/Info.plist; \
	fi
	@if [ "$(APPLETS)" = 1 ]; then \
		packaging/darwin/add-cef.sh $(DIST_DIR)/Tubeless.app $(CEF_ROOT) $(CEF_HELPER_DARWIN) $(VERSION) || exit 1; \
		cp -R $(APPLETS_DIST) $(DIST_DIR)/Tubeless.app/Contents/Resources/applets || exit 1; \
	fi
	codesign --force --deep --sign - $(DIST_DIR)/Tubeless.app
	cd $(DIST_DIR) && zip -qr tubeless-$(VERSION)-darwin-$(GOARCH_TARGET).zip Tubeless.app && rm -rf Tubeless.app
	@echo "Packaged $(DIST_DIR)/tubeless-$(VERSION)-darwin-$(GOARCH_TARGET).zip"

clean:
	rm -rf $(BIN_DIR) $(DIST_DIR)
	go clean
	@echo "Cleaned build artifacts"
