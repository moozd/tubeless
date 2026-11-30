<p align="center">
  <img src="packaging/icon.svg" width="64" height="64">
</p>

<h1 align="center">tubeless</h1>

A GPU-rendered terminal emulator written in Go, on top of GLFW and
OpenGL.

Built to look good, not to emulate a VT100 down to the pixel: a cursor
that glides and morphs instead of snapping between cells, and rounded
corners, a soft drop shadow, and a bloom glow on every block and
border.

## What it looks like in daily use

![Claude Code running inside tubeless, tmux status line at the bottom](assets/screenshots/daily-driver.png)

![Neovim with a Harpoon popup — rounded corners and a soft drop shadow over the live buffer](assets/screenshots/neovim-harpoon.png)

Floating windows get rounded corners, a soft drop shadow, and a bloom
glow (the `surface` and `blur` config sections) — a filter over the
block's own rendered pixels, not a fixed overlay image.

![Neovim's Telescope find-files picker, Nerd Font icons per file type](assets/screenshots/neovim-telescope.png)

Color emoji sit in two columns like tmux expects, and the optional
text shadow stacks darker copies of each glyph so text looks extruded.

![Color emoji and the 3D text shadow over a git log, catppuccin-mocha theme](assets/screenshots/emoji-shadow.png)

The 80s monitor presets model a real tube: curved glass with rounded
corners, scanlines, phosphor afterglow, signal noise, and the gray of
an unlit screen that reflects room light.

![Neovim on the amber theme with the zenith-zvm-1220 monitor preset](assets/screenshots/crt-zenith.png)

## Features

- A cursor that glides and morphs into a ball-and-tail shape on fast
  jumps, with a rounded-rect glow and a breathing pulse, instead of a
  static block
- Rounded corners, a soft drop shadow, and a bloom glow on every
  block/border surface; a block nested inside another fill (a changed
  word in a diff line) rounds into that fill instead of punching a
  hole to the background
- An experimental frosted-glass cursor that refracts and blurs the
  scene behind it (`cursor.glass`)
- Real italic/bold glyphs and ligatures shaped by HarfBuzz straight
  from the loaded font's own GSUB table
- Color emoji from the system emoji font (Apple Color Emoji, Noto
  Color Emoji), two columns wide like tmux and other terminals expect,
  with skin tones, flags and ZWJ sequences kept as one cell
- An optional text shadow (`text_shadow`) that stacks darker copies of
  each glyph along an offset, so text looks extruded in 3D
- Native Wayland and X11 backends on Linux; native Cocoa on macOS
- True-color rendering with 147 built-in themes (rosepine,
  rosepine-moon, gruvbox-dark-hard, nord, dracula, catppuccin-mocha,
  tokyo-night, one-dark, green, amber, green-p39, white-p4, cga,
  cyberpunk, neon, seven retro monochromes — nixie, vfd, dmg, scope,
  ember, sepia, ultraviolet — eight duotone palettes — rose-gold,
  seafoam, lavender-haze, sunset, sage, glacier, mulberry, gold-leaf —
  eight darker night variants — green-night, moss, emerald-noir,
  amber-night, bronze-night, ice-night, p4-night, crimson-night — and
  three MS-DOS themes — msdos-blue, msdos-black, turbo-blue — and
  thirteen screen-inspired ones: pipboy, nostromo, wopr, matrix,
  replicant, tron, synthwave, c64, terminator, vertigo, ibm-3278,
  arcade, radar-p7 — and twelve invented futuristic ones: aurora,
  deep-space, hologram, plasma-core, mars-colony, cryo-lab,
  chrome-noir, bioluminescence, solar-flare, neural-net, acid-rain,
  clean-room — and twelve light paper-and-screen ones: e-ink,
  parchment, newsprint, legal-pad, sakura, mint-lcd, sandstone,
  lavender-paper, receipt, cloud-deck, typewriter, matcha — and a Casio LCD: casio-lcd — and sixty popular editor palettes:
  solarized, gruvbox, catppuccin, tokyo-night, kanagawa, everforest,
  ayu, github, monokai and more, see docs/config.md) plus a custom
  theme editor
- Period-accurate 80s monitor effect presets (IBM 5151/5153, Zenith
  ZVM-1220, Apple Monitor III, Commodore 1084S, Princeton HX-12) for
  curvature with rounded tube corners, phosphor persistence,
  scanlines, and the gray black of an unlit tube that reflects room
  light (`face.ambient`) — off by default
- A `neon` preset whose text glow lights up only colorful text, so
  prompts, keywords and git status glow while plain output stays crisp
- A VS Code-style, in-terminal config UI (`tubeless config`): category
  sidebar, searchable settings with descriptions, modified markers and
  a live theme preview, covering every setting above. Themes (colors)
  and effect presets are independent: picking one never changes the
  other
- Scrollback, fast scroll/insert-line/delete-line, sixel image output
- Mouse selection and clipboard copy/paste (Cmd+C/V on macOS,
  Ctrl+Shift+C/V on Linux), aware of apps that request their own mouse
  reporting (tmux, vim, htop) so it doesn't fight them for the mouse
- Config-file driven: `~/.config/tubeless/config.toml` (same path on
  every platform, including macOS; respects `$XDG_CONFIG_HOME`) — see
  [docs/config.md](docs/config.md) for the full reference

## In-terminal config UI

`tubeless config` runs as a normal VT program: it edits and previews
every setting (theme, font, cursor, CRT effects) through the same
rendering pipeline your shell uses — no separate GUI window, no restart
required. A sidebar lists the categories (General, Font, Theme, Effects,
Cursor, CRT); `/` searches every setting, a dot marks anything changed
from its default, and `enter` opens a searchable picker for themes,
presets and fonts, with a live preview as you move through the list.

![The in-terminal config UI: category sidebar, the theme picker filtered to kanagawa, and the live preview](assets/screenshots/config-ui.png)

## Install

```sh
./install.sh
```

Detects your OS and installs the right package: `.deb` on Debian/Ubuntu,
`.rpm` on Fedora/RHEL/openSUSE, an Arch package on Arch/Manjaro, a
generic tarball into `~/.local` on any other Linux, or the `.app` bundle
(symlinked onto `PATH`) on macOS. Downloads the latest GitHub release by
default; pass `--version vX.Y.Z` for a specific one, or `--local` to
install from a build you made yourself (see below).

## Build from source

Requires Go 1.21+, a C toolchain (cgo bindings to GLFW, FreeType, and
HarfBuzz). On macOS, GLFW's Cocoa backend needs to build on an actual
Mac — it can't be cross-compiled from Linux.

Install the build dependencies for your OS:

**Debian/Ubuntu**

```sh
sudo apt-get install -y \
  libgl1-mesa-dev xorg-dev \
  libwayland-dev libxkbcommon-dev wayland-protocols extra-cmake-modules \
  libharfbuzz-dev libfreetype-dev pkg-config
```

**Fedora/RHEL**

```sh
sudo dnf install -y \
  mesa-libGL-devel libXcursor-devel libXi-devel libXinerama-devel libXrandr-devel \
  wayland-devel libxkbcommon-devel wayland-protocols-devel extra-cmake-modules \
  harfbuzz-devel freetype-devel pkgconf-pkg-config
```

**openSUSE**

```sh
sudo zypper install -y \
  Mesa-libGL-devel libX11-devel libXcursor-devel libXi-devel libXinerama-devel libXrandr-devel \
  wayland-devel libxkbcommon-devel wayland-protocols-devel extra-cmake-modules \
  harfbuzz-devel freetype2-devel pkg-config
```

**Arch/Manjaro**

```sh
sudo pacman -S --needed \
  mesa libx11 libxcursor libxi libxinerama libxrandr \
  wayland libxkbcommon wayland-protocols extra-cmake-modules \
  harfbuzz freetype2 pkgconf
```

**macOS**

```sh
brew install freetype harfbuzz pkg-config
```

(GLFW's Cocoa/OpenGL backend comes from the system frameworks via Xcode
Command Line Tools — no separate package needed.)

Then build:

```sh
make build            # tubeless, tubeless-config, tektest -> bin/
make install           # detects the OS and installs (Linux: ~/.local,
                        # override with PREFIX=; macOS: Tubeless.app +
                        # symlink onto PATH)
```

Run `make help` for every target, including `package-linux`/
`package-darwin` (build distributable packages into `dist/`) and the
`run-*` dev shortcuts.

## Usage

```sh
tubeless                  # start a terminal with your $SHELL
tubeless --theme=nord     # start with a specific theme
tubeless --font="JetBrains Mono" --font-size=16
tubeless --shell=/path/to/program
tubeless config           # open the in-terminal settings UI
tubeless upgrade          # check GitHub for a newer release, install it, and restart
tubeless ssh-integration install   # make ssh from inside tubeless forward its terminfo (see below)
tubeless --version        # print the build version
```

See [docs/config.md](docs/config.md) for the full config file
reference — every theme, preset, and TOML key.

### Applets

An applet is a web page that runs in a tmux pane, in the tubeless
window itself. Write it in TypeScript or JavaScript, as for a browser:
`<canvas>`, WebGL, WebGPU, the DOM, workers and npm packages all work.
tubeless hosts the pages in an embedded Chromium (CEF). It paints them
on the pane's cells, before the CRT and bloom effects.

```sh
tubeless exec pdf report.pdf --page 3     # PDF reader, in the terminal colors
tubeless exec image *.png                 # image viewer
tubeless exec markdown notes.md           # markdown viewer, reloads on save
tubeless exec docx letter.docx            # Word document reader
tubeless exec epub book.epub              # e-book reader, opens where you stopped
tubeless exec pptx deck.pptx --slide 4    # PowerPoint reader
tubeless exec netmap                      # network connections on a world map
tubeless exec excalidraw sketch.excalidraw # drawing editor
tubeless exec demo                        # WebGL test page
```

netmap shows each remote host as an arc from your location, with
dashes that move out (connections that this computer opened) or in
(connections to a port that listens here). It shows connections, not
packets, and needs no root: it reads `/proc/net` on Linux and uses
`netstat` and `lsof` on macOS. The first start downloads the DB-IP City
Lite database (about 60 MB, CC BY 4.0) to
`~/.local/share/tubeless/geo`. Your location comes from your time zone;
`--home LAT,LON` changes it.

The docx, epub and pptx readers show the text, images and tables in
the terminal font and colors. They do not keep the layout, fonts and
colors of the file. They do not read the legacy binary formats (.doc,
.ppt). Change these files to the new formats with
`soffice --convert-to docx` or `soffice --convert-to pptx`.

On Linux, the release packages and `make build` have applet support.
The packages also install the applets in `/usr/share/tubeless/applets`,
prebuilt, with no node needed. From source:

```sh
make tubeless          # tubeless and tubeless-cef-helper, with applet support
make install-applets   # optional: the applets with their sources, to edit them
```

The first `tubeless exec` on a Linux machine downloads the CEF runtime
(about 340 MB, 1.5 GB unpacked) into `~/.local/share/tubeless/cef`, and
checks its SHA-1. Subsequent runs start immediately. `make cef-runtime`
makes the same runtime from an unpacked CEF package in `CEF_ROOT`, with
no download. The Linux builds use the CEF headers in `third_party/cef`.

On macOS, CEF loads only from the app bundle:

```sh
make install-darwin APPLETS=1   # Tubeless.app with the CEF framework, helpers and applets
```

On macOS, `CEF_ROOT` is an unpacked CEF "minimal" package from
cef-builds.spotifycdn.com (version 158, `macosarm64` or `macosx64`):
the bundle gets the framework from it. The build itself uses the
headers in `third_party/cef`. `APPLETS=1` puts the prebuilt applets in
`Tubeless.app/Contents/Resources/applets` (needs node). The macOS
release packages have no applets at this time. Without the runtime,
tubeless starts with applets off. A window starts CEF only when its
first applet opens. [docs/applets-macos.md](docs/applets-macos.md)
tells how applets work on macOS and gives the test list.

In tmux, set `allow-passthrough on`, `focus-events on` and
`extended-keys on`. The pane that runs the applet gets the keyboard
while tmux gives it focus. Your tmux prefix continues to go to tmux.

An applet is a folder in `~/.config/tubeless/applets/<name>/`. An
applet there replaces the installed applet with the same name.
`tubeless exec --list` shows every applet, with its title and source.
`tubeless exec <applet> --help` (or `-h`) shows the applet's usage,
flags and keys. tubeless prints it from the `help` in `applet.toml`;
the applet does not start and never sees `--help`. Every applet must
have `help`: `tubeless exec --list` warns when one has none, and a
test checks the built-in applets.

For zsh completion of the commands, the applet names and their
files, `make install` writes `_tubeless` into the oh-my-zsh completion
folder (or `~/.local/share/zsh/site-functions`; set
`ZSH_COMPLETION_DIR` to change it). Elsewhere, put the output of
`tubeless completion zsh` in a folder in your `fpath`.

```
main.ts          # or main.tsx, main.js, main.jsx
applet.toml      # title, help, permissions, static files
package.json     # optional: npm packages, installed in the folder
index.html       # optional: replaces the built-in page
```

tubeless bundles `main.ts` with esbuild when the page loads. Thus you
do not compile it. The global `tubeless` object gives:

- `args`, `cwd` and `name` of the `tubeless exec` command
- `canvas`: a canvas that fills the pane at the device pixel ratio
- `theme`: the terminal colors, font and cell dimensions; the same values
  are CSS variables such as `--tb-bg` and `--tb-ansi-4`
- `readFile`, `readText` and `writeFile`
- `loadState(key)` and `saveState(key, value)`: JSON values that stay
  after the applet closes, in
  `~/.local/state/tubeless/applets/<name>.json` (1 MB maximum). The
  epub applet keeps the last position of each book there.
- `setText(text)`: the text that programs which read the pane get.
  By default it is the text that is visible on the page.
- `net()`: the network connections of this computer, with the location
  of each remote address and the traffic rate. The applet must have
  `network = "connections"` in `[permissions]`.
- `exit(code, output)`: closes the applet, prints `output` in the pane
  and sets the exit code of `tubeless exec`
- `on('resize' | 'focus' | 'blur' | 'theme', fn)`

`help` in `applet.toml` is the text `--help` prints:

```toml
title = "Network map"
help = '''
usage: tubeless exec netmap [--home LAT,LON]

The network connections of this computer on a world map.

Keys: j/k select a host, q quit.
'''
```

`applet.toml` limits file access. By default, an applet reads only
the files in its args and writes nothing:

```toml
[permissions]
read = "args"   # none, args, dirs or all
write = "args"  # none, args, dirs or all
```

`dirs` allows the files in the folders of the args and below them.
The markdown applet uses it to show the images and open the notes next
to a file.

For the prebuilt applets in the packages, `make applets-dist` keeps
only the bundle and the files that `static` lists in `applet.toml`:
the files the page loads at run time, such as a worker or fonts.

```toml
static = ["node_modules/pdfjs-dist/build/pdf.worker.min.mjs"]
```

Page console output goes into the session log file.

The pane of an applet holds only placeholder characters. Thus
`tmux capture-pane` shows no text. `tubeless exec` writes the text
that the applet shows into a file, and sets two tmux pane options:

- `@tubeless-applet`: the applet and its args, such as `epub book.epub`
- `@tubeless-applet-text`: the path of the text file

Programs that read panes, such as agents, can read this file. When the
applet closes, `tubeless exec` deletes the file and the options.

On Wayland with XWayland, pages paint into GPU buffers (dmabuf) that
tubeless copies on the GPU: no copy of each frame through the CPU.
Without XWayland, or on X11, the frames go through the CPU. Set
`TUBELESS_APPLET_GPU=0` to force the CPU path, and `TUBELESS_CEF_FLAGS`
to add Chromium switches (space-separated) when you debug CEF.

### SSH to remote hosts

A tubeless session runs with `TERM=tubeless`, a terminfo entry that only
exists on this machine. `ssh` forwards that TERM name to the remote but
not the entry itself, so without help every ncurses app on the remote
(neovim, less, htop) fails with an unknown terminal type.

`install.sh` and `make install-darwin` already take care of this. If you
installed some other way, run once:

```sh
tubeless ssh-integration install   # adds a managed block to ~/.ssh/config
tubeless ssh-integration status
tubeless ssh-integration remove
```

The block only matches sessions started from inside tubeless, and on
first connect compiles the entry into the remote's `~/.terminfo` before
handing off to your login shell. The remote needs `tic` and `base64`,
which ncurses and coreutils provide on every mainstream distro.

## License

MIT — see [LICENSE](LICENSE).
