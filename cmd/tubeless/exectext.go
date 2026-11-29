package main

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"

	"github.com/moozd/tubeless/pkg/applet"
)

// The pane of an applet holds only placeholder cells, so a program
// that reads the pane (tmux capture-pane) gets no text. exec writes
// the text the applet shows to a file, and names the applet and that
// file in two tmux pane options:
//
//	@tubeless-applet       the applet and its args, e.g. "epub book.epub"
//	@tubeless-applet-text  the file with the text the applet shows
const (
	appletOption     = "@tubeless-applet"
	appletTextOption = "@tubeless-applet-text"
)

// appletTextFile is where this exec keeps the applet's text view.
func appletTextFile() string {
	return filepath.Join(execSocketDir(), "applet-"+strconv.Itoa(os.Getpid())+".txt")
}

// publishPane names the applet and its text file on the tmux pane.
// Outside tmux there is no pane option; the file is still written.
func (s *execSession) publishPane() {
	label := strings.Join(append([]string{s.name}, s.args...), " ")
	s.writeText("")
	setPaneOption(appletOption, label)
	setPaneOption(appletTextOption, s.textFile)
}

// unpublishPane removes the pane options and the text file.
func (s *execSession) unpublishPane() {
	unsetPaneOption(appletOption)
	unsetPaneOption(appletTextOption)
	if err := os.Remove(s.textFile); err != nil && !errors.Is(err, os.ErrNotExist) {
		fmt.Fprintln(os.Stderr, "tubeless exec: remove text file:", err)
	}
}

func (s *execSession) writeText(text string) {
	if err := applet.WriteFileAtomic(s.textFile, []byte(text)); err != nil {
		fmt.Fprintln(os.Stderr, "tubeless exec: write text file:", err)
	}
}

func setPaneOption(name, value string) {
	runPaneOption("-p", name, value)
}

func unsetPaneOption(name string) {
	runPaneOption("-pu", name)
}

func runPaneOption(flags string, args ...string) {
	pane := os.Getenv("TMUX_PANE")
	if os.Getenv("TMUX") == "" || pane == "" {
		return
	}
	cmd := append([]string{"set-option", flags, "-t", pane}, args...)
	if out, err := exec.Command("tmux", cmd...).CombinedOutput(); err != nil {
		fmt.Fprintf(os.Stderr, "tubeless exec: tmux %s: %v %s\n", args[0], err, out)
	}
}
