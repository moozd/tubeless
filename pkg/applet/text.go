package applet

import (
	"fmt"
	"log"
)

// maxTextSize limits one text view of an applet.
const maxTextSize = 1 << 20

// Text is the text an applet shows, for programs that read the pane:
// the pane itself holds only placeholder cells.
type Text struct {
	ID   int
	Text string
}

// Texts delivers the text views pages send with /api/text.
func (s *Server) Texts() <-chan Text { return s.texts }

func (s *Server) textAPI(inst Instance, method string, body []byte) Response {
	if method != "POST" {
		return textResponse(405, "text needs POST")
	}
	if len(body) > maxTextSize {
		return textResponse(413, fmt.Sprintf("text is larger than %d bytes", maxTextSize))
	}
	select {
	case s.texts <- Text{ID: inst.ID, Text: string(body)}:
	default:
		log.Printf("applets: text queue full, dropped text of %d", inst.ID)
	}
	return textResponse(200, "ok")
}
