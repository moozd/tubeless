package applet

import (
	"os"
	"path/filepath"
	"testing"
)

func TestNetNeedsPermission(t *testing.T) {
	s, _ := newTestApplet(t, map[string]string{"main.js": ""}, nil)
	if r := s.Serve(3, PageURL(7)+"api/net", "GET", nil); r.Status != 403 {
		t.Fatalf("net with no permission = %d", r.Status)
	}
	s2, _ := newTestApplet(t, map[string]string{"main.js": "", "applet.toml": "[permissions]\nnetwork = \"connections\"\n"}, nil)
	if r := s2.Serve(3, PageURL(7)+"api/net", "GET", nil); r.Status != 503 {
		t.Fatalf("net with no watcher = %d", r.Status)
	}
}

func TestNetPermissionValues(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "applet.toml"), []byte("[permissions]\nnetwork = \"all\"\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := LoadManifest(dir); err == nil {
		t.Fatal("network = all was accepted")
	}
}
