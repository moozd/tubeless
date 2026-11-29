package applet

import (
	"os"
	"path/filepath"
	"testing"
)

func TestStateSurvivesANewServer(t *testing.T) {
	stateDir := t.TempDir()
	s, dir := newTestApplet(t, map[string]string{"main.js": ""}, nil)
	s.stateDir = stateDir
	if r := s.Serve(3, PageURL(7)+"api/state?key=book", "POST", []byte(`{"chapter":6}`)); r.Status != 200 {
		t.Fatalf("set state = %d %q", r.Status, r.Body)
	}
	next := NewServer(stateDir, nil)
	next.Add(Instance{ID: 8, Name: "t", Dir: dir, Cwd: dir})
	next.BindBrowser(8, 4)
	r := next.Serve(4, PageURL(8)+"api/state?key=book", "GET", nil)
	if r.Status != 200 || string(r.Body) != `{"chapter":6}` {
		t.Fatalf("state in a new server = %d %q", r.Status, r.Body)
	}
}

func TestStateMissingKeyIsNull(t *testing.T) {
	s, _ := newTestApplet(t, map[string]string{"main.js": ""}, nil)
	r := s.Serve(3, PageURL(7)+"api/state?key=none", "GET", nil)
	if r.Status != 200 || string(r.Body) != "null" {
		t.Fatalf("missing key = %d %q", r.Status, r.Body)
	}
}

func TestStateNullDeletesKey(t *testing.T) {
	s, _ := newTestApplet(t, map[string]string{"main.js": ""}, nil)
	s.Serve(3, PageURL(7)+"api/state?key=a", "POST", []byte(`1`))
	s.Serve(3, PageURL(7)+"api/state?key=a", "POST", []byte(`null`))
	data, err := os.ReadFile(filepath.Join(s.stateDir, "t.json"))
	if err != nil || string(data) != "{}" {
		t.Fatalf("state file = %q, %v", data, err)
	}
}

func TestStateRejectsBadInput(t *testing.T) {
	s, _ := newTestApplet(t, map[string]string{"main.js": ""}, nil)
	if r := s.Serve(3, PageURL(7)+"api/state?key=a", "POST", []byte(`{bad`)); r.Status != 400 {
		t.Fatalf("invalid JSON = %d", r.Status)
	}
	if r := s.Serve(3, PageURL(7)+"api/state", "GET", nil); r.Status != 400 {
		t.Fatalf("no key = %d", r.Status)
	}
	big := make([]byte, maxStateSize+10)
	for i := range big {
		big[i] = '1'
	}
	if r := s.Serve(3, PageURL(7)+"api/state?key=a", "POST", big); r.Status != 413 {
		t.Fatalf("large state = %d", r.Status)
	}
	if r := s.Serve(9, PageURL(7)+"api/state?key=a", "GET", nil); r.Status != 403 {
		t.Fatalf("state from another page = %d", r.Status)
	}
}

func TestStateFileNeedsSafeName(t *testing.T) {
	s := NewServer(t.TempDir(), nil)
	for _, name := range []string{"", "../x", "a/b", ".hidden"} {
		if _, err := s.stateFile(name); err == nil {
			t.Fatalf("name %q was accepted", name)
		}
	}
	if _, err := NewServer("", nil).stateFile("t"); err == nil {
		t.Fatal("empty state dir was accepted")
	}
}
