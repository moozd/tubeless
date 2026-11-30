package applet

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/pelletier/go-toml/v2"
)

// Access is how much of the file system an applet may read or write.
type Access string

const (
	// AccessNone allows nothing.
	AccessNone Access = "none"
	// AccessArgs allows only the files named in the applet's args.
	AccessArgs Access = "args"
	// AccessDirs allows the files in the folders of the applet's args
	// and below them, such as the images a markdown file shows.
	AccessDirs Access = "dirs"
	// AccessAll allows every file the user can reach.
	AccessAll Access = "all"
)

// Manifest is an applet's optional applet.toml.
type Manifest struct {
	Title string `toml:"title"`
	// Help is what `tubeless exec <applet> --help` prints: the usage
	// line, what the applet does, its flags and keys. Every applet must
	// have it (see HasHelp).
	Help        string      `toml:"help"`
	Permissions Permissions `toml:"permissions"`
	// Static lists files and folders, relative to the applet folder,
	// that the page loads at run time outside its bundle (a worker, a
	// font folder). Prebuild copies them; nothing else of node_modules
	// ships.
	Static []string `toml:"static"`
}

// Permissions limit what the bridge does for an applet.
type Permissions struct {
	Read  Access `toml:"read"`
	Write Access `toml:"write"`
	// Network "connections" lets the applet list the network
	// connections of this computer (tubeless.net()).
	Network Network `toml:"network"`
}

// Network is what an applet may know about the network.
type Network string

const (
	// NetworkNone allows nothing; it is the default.
	NetworkNone Network = "none"
	// NetworkConnections allows the list of connections and rates.
	NetworkConnections Network = "connections"
)

// LoadManifest reads dir/applet.toml. A missing file gives the
// defaults: read the files named in args, write nothing.
func LoadManifest(dir string) (Manifest, error) {
	m := Manifest{Permissions: Permissions{Read: AccessArgs, Write: AccessNone, Network: NetworkNone}}
	data, err := os.ReadFile(filepath.Join(dir, "applet.toml"))
	if errors.Is(err, os.ErrNotExist) {
		return m, nil
	}
	if err != nil {
		return m, fmt.Errorf("read applet.toml: %w", err)
	}
	if err := toml.Unmarshal(data, &m); err != nil {
		return m, fmt.Errorf("parse %s: %w", filepath.Join(dir, "applet.toml"), err)
	}
	if !m.Permissions.Read.isValid() || !m.Permissions.Write.isValid() {
		return m, fmt.Errorf("applet.toml: read and write must be none, args, dirs or all")
	}
	if m.Permissions.Network != NetworkNone && m.Permissions.Network != NetworkConnections {
		return m, fmt.Errorf("applet.toml: network must be none or connections")
	}
	return m, nil
}

// HasHelp reports whether the applet has help text for --help.
func (m Manifest) HasHelp() bool {
	return strings.TrimSpace(m.Help) != ""
}

func (a Access) isValid() bool {
	switch a {
	case AccessNone, AccessArgs, AccessDirs, AccessAll:
		return true
	}
	return false
}
