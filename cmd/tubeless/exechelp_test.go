package main

import (
	"path/filepath"
	"testing"

	"github.com/moozd/tubeless/pkg/applet"
)

// TestEveryBundledAppletHasHelp enforces --help: each applet in the
// repo must carry help in its applet.toml.
func TestEveryBundledAppletHasHelp(t *testing.T) {
	root := filepath.Join("..", "..", "applets")
	names, err := appletNames(root)
	if err != nil {
		t.Fatal(err)
	}
	if len(names) == 0 {
		t.Fatalf("no applets in %s", root)
	}
	for _, name := range names {
		m, err := applet.LoadManifest(filepath.Join(root, name))
		if err != nil {
			t.Errorf("%s: %v", name, err)
			continue
		}
		if !m.HasHelp() {
			t.Errorf("%s: no help in applet.toml", name)
		}
	}
}

func TestIsHelpArg(t *testing.T) {
	cases := map[string]struct {
		args []string
		want bool
	}{
		"long":    {[]string{"file.md", "--help"}, true},
		"short":   {[]string{"-h"}, true},
		"none":    {[]string{"file.md", "--page", "2"}, false},
		"no args": {nil, false},
	}
	for name, c := range cases {
		if got := isHelpArg(c.args); got != c.want {
			t.Errorf("%s: isHelpArg(%q) = %v, want %v", name, c.args, got, c.want)
		}
	}
}
