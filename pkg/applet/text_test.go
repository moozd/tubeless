package applet

import "testing"

func TestTextReachesTexts(t *testing.T) {
	s, _ := newTestApplet(t, map[string]string{"main.js": ""}, nil)
	if r := s.Serve(3, PageURL(7)+"api/text", "POST", []byte("chapter 6")); r.Status != 200 {
		t.Fatalf("text = %d %q", r.Status, r.Body)
	}
	got := <-s.Texts()
	if got.ID != 7 || got.Text != "chapter 6" {
		t.Fatalf("text = %+v", got)
	}
}

func TestTextRejectsBadCalls(t *testing.T) {
	s, _ := newTestApplet(t, map[string]string{"main.js": ""}, nil)
	if r := s.Serve(3, PageURL(7)+"api/text", "GET", nil); r.Status != 405 {
		t.Fatalf("GET text = %d", r.Status)
	}
	if r := s.Serve(3, PageURL(7)+"api/text", "POST", make([]byte, maxTextSize+1)); r.Status != 413 {
		t.Fatalf("large text = %d", r.Status)
	}
	if r := s.Serve(9, PageURL(7)+"api/text", "POST", []byte("x")); r.Status != 403 {
		t.Fatalf("text from another page = %d", r.Status)
	}
}
