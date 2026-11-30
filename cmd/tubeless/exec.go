// runExec implements `tubeless exec <applet> [args...]`: it opens an
// applet page in the current pane. The page runs in the tubeless window
// (see applets.go); this process holds the pane. It fills the pane with
// placeholder cells so the window knows where to paint, reports pane
// size and focus changes, and exits with the applet's exit code.
package main

import (
	"bytes"
	"errors"
	"fmt"
	"math/rand/v2"
	"net"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"

	"golang.org/x/term"

	"github.com/moozd/tubeless/pkg/applet"
	"github.com/moozd/tubeless/pkg/screen"
)

// execConnectWait is how long exec waits for the window to answer the
// open request before it decides the window has no applet support.
const execConnectWait = 5 * time.Second

const (
	// Alternate screen, hidden cursor, focus reports on.
	execModesOn  = "\x1b[?1049h\x1b[?25l\x1b[?1004h"
	execModesOff = "\x1b[?1004l\x1b[?25h\x1b[0m\x1b[?1049l"
	focusIn      = "\x1b[I"
	focusOut     = "\x1b[O"
	ctrlC        = 0x03
)

func runExec(args []string) {
	if len(args) == 0 {
		fmt.Fprint(os.Stderr, execUsage)
		os.Exit(2)
	}
	switch args[0] {
	case "--list", "-l":
		listAndExit()
	case "--help", "-h":
		exitWith(printExecHelp(os.Stdout))
	case "--names":
		exitWith(printAppletNames(os.Stdout))
	}
	if isHelpArg(args[1:]) {
		exitWith(printAppletHelp(os.Stdout, args[0]))
	}
	code, output, err := execApplet(args[0], args[1:])
	if err != nil {
		fmt.Fprintln(os.Stderr, "tubeless exec:", err)
	}
	if output != "" {
		fmt.Print(output)
	}
	os.Exit(code)
}

// listAndExit prints the applets for `tubeless exec --list`.
func listAndExit() {
	if err := runExecList(os.Stdout); err != nil {
		fmt.Fprintln(os.Stderr, "tubeless exec:", err)
		os.Exit(1)
	}
	os.Exit(0)
}

// execSession is one running `tubeless exec`.
type execSession struct {
	id       int
	name     string
	args     []string
	textFile string
	fd       int
	conn     net.Conn
	messages chan applet.Message
	winch    chan os.Signal
}

func execApplet(name string, args []string) (int, string, error) {
	if err := ensureCEFRuntime(os.Stderr); err != nil {
		return 1, "", fmt.Errorf("install the applet runtime: %w", err)
	}
	fd := int(os.Stdin.Fd())
	cols, rows, err := term.GetSize(fd)
	if err != nil {
		return 1, "", fmt.Errorf("read pane size: %w", err)
	}
	cols, rows = min(cols, screen.AppletMaxCols), min(rows, screen.AppletMaxRows)
	ln, sock, err := listenExecSocket()
	if err != nil {
		return 1, "", err
	}
	defer removeIfPresent(sock)
	defer ln.Close()

	saved, err := term.MakeRaw(fd)
	if err != nil {
		return 1, "", fmt.Errorf("raw mode: %w", err)
	}
	defer restoreExecPane(fd, saved)

	// Listen for pane resizes before the open request: tmux often
	// resizes a new pane (a split right after start) during the
	// handshake, and a missed resize leaves the page the wrong size.
	s := &execSession{id: rand.IntN(screen.AppletMaxID), fd: fd, name: name, args: args}
	s.textFile = appletTextFile()
	s.winch = make(chan os.Signal, 1)
	signal.Notify(s.winch, syscall.SIGWINCH)
	defer signal.Stop(s.winch)
	if err := s.sendOpen(name, args, sock, cols, rows); err != nil {
		return 1, "", err
	}
	paintPlaceholders(s.id, cols, rows)
	if err := s.accept(ln, sock); err != nil {
		return 1, "", err
	}
	defer s.conn.Close()
	defer s.unpublishPane()
	return s.run()
}

// execSocketDir holds the sockets windows dial back on.
func execSocketDir() string {
	return filepath.Join(execRuntimeDir(), "tubeless")
}

// listenExecSocket opens the socket the window dials back on.
func listenExecSocket() (net.Listener, string, error) {
	dir := execSocketDir()
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, "", fmt.Errorf("socket dir: %w", err)
	}
	sock := filepath.Join(dir, "exec-"+strconv.Itoa(os.Getpid())+".sock")
	if err := os.Remove(sock); err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, "", fmt.Errorf("remove stale socket: %w", err)
	}
	ln, err := net.Listen("unix", sock)
	if err != nil {
		return nil, "", fmt.Errorf("listen %s: %w", sock, err)
	}
	return ln, sock, nil
}

func execRuntimeDir() string {
	if dir := os.Getenv("XDG_RUNTIME_DIR"); dir != "" {
		return dir
	}
	return os.TempDir()
}

func restoreExecPane(fd int, saved *term.State) {
	fmt.Fprint(os.Stdout, execModesOff)
	if err := term.Restore(fd, saved); err != nil {
		fmt.Fprintln(os.Stderr, "tubeless exec: restore terminal:", err)
	}
}

func (s *execSession) sendOpen(name string, args []string, sock string, cols, rows int) error {
	cwd, err := os.Getwd()
	if err != nil {
		return fmt.Errorf("working directory: %w", err)
	}
	req := applet.Request{ID: s.id, Socket: sock, Name: name, Args: args, Cwd: cwd, Cols: cols, Rows: rows}
	osc, err := applet.EncodeRequest(req, os.Getenv("TMUX") != "")
	if err != nil {
		return err
	}
	_, err = fmt.Fprint(os.Stdout, execModesOn+osc)
	return err
}

// accept waits for the window to dial back, then for its first answer.
func (s *execSession) accept(ln net.Listener, sock string) error {
	if err := ln.(*net.UnixListener).SetDeadline(time.Now().Add(execConnectWait)); err != nil {
		return fmt.Errorf("socket deadline: %w", err)
	}
	conn, err := ln.Accept()
	if err != nil {
		return errors.New("no answer from the window. Inside tmux, set `allow-passthrough on`. " +
			"The window must also be tubeless built with applet support (make tubeless-cef)")
	}
	// One window per exec: no later request can reuse this socket.
	// Close already removes the socket file.
	ln.Close()
	removeIfPresent(sock)
	s.conn = conn
	s.messages = make(chan applet.Message, 16)
	go readExecMessages(conn, s.messages)
	return nil
}

// readExecMessages reads the window's messages until the connection
// ends. exec closes it itself when it quits; that is not an error.
func readExecMessages(conn net.Conn, out chan<- applet.Message) {
	err := applet.ReadMessages(conn, out)
	if err != nil && !errors.Is(err, net.ErrClosed) {
		fmt.Fprintln(os.Stderr, "tubeless exec:", err)
	}
}

// run serves the pane until the applet ends.
func (s *execSession) run() (int, string, error) {
	stdin := pumpExecStdin()
	for {
		select {
		case m, ok := <-s.messages:
			if !ok {
				return 1, "", errors.New("the window closed the applet")
			}
			if r, done := s.handleMessage(m); done {
				return r.code, r.output, r.err
			}
		case b, ok := <-stdin:
			if !ok || bytes.IndexByte(b, ctrlC) >= 0 {
				s.send(applet.Message{Type: applet.MsgClose})
				return 130, "", nil
			}
			s.forwardFocus(b)
		case <-s.winch:
			s.resize()
		}
	}
}

// execResult is how `tubeless exec` ends.
type execResult struct {
	code   int
	output string
	err    error
}

func (s *execSession) handleMessage(m applet.Message) (execResult, bool) {
	switch m.Type {
	case applet.MsgReady:
		s.send(applet.Message{Type: applet.MsgFocus, Focused: isPaneActive()})
		s.resize()
		s.publishPane()
	case applet.MsgText:
		s.writeText(m.Text)
	case applet.MsgExit:
		return execResult{code: m.Code, output: m.Output}, true
	case applet.MsgError:
		return execResult{code: 1, err: errors.New(m.Error)}, true
	}
	return execResult{}, false
}

// forwardFocus relays tmux's focus reports (mode 1004) for this pane.
func (s *execSession) forwardFocus(b []byte) {
	text := string(b)
	if strings.Contains(text, focusIn) {
		s.send(applet.Message{Type: applet.MsgFocus, Focused: true})
	}
	if strings.Contains(text, focusOut) {
		s.send(applet.Message{Type: applet.MsgFocus, Focused: false})
	}
}

func (s *execSession) resize() {
	cols, rows, err := term.GetSize(s.fd)
	if err != nil {
		fmt.Fprintln(os.Stderr, "tubeless exec: read pane size:", err)
		return
	}
	cols, rows = min(cols, screen.AppletMaxCols), min(rows, screen.AppletMaxRows)
	paintPlaceholders(s.id, cols, rows)
	s.send(applet.Message{Type: applet.MsgResize, Cols: cols, Rows: rows})
}

func (s *execSession) send(m applet.Message) {
	if err := applet.WriteMessage(s.conn, m); err != nil {
		fmt.Fprintln(os.Stderr, "tubeless exec:", err)
	}
}

// paintPlaceholders fills the pane with the applet's placeholder cells.
func paintPlaceholders(id, cols, rows int) {
	fg, bg := screen.AppletColors(id)
	var b strings.Builder
	fmt.Fprintf(&b, "\x1b[0m\x1b[38;5;%dm\x1b[48;5;%dm", fg, bg)
	for row := 0; row < rows; row++ {
		fmt.Fprintf(&b, "\x1b[%d;1H", row+1)
		for col := 0; col < cols; col++ {
			b.WriteRune(screen.AppletRune(col, row))
		}
	}
	b.WriteString("\x1b[0m")
	fmt.Fprint(os.Stdout, b.String())
}

// pumpExecStdin reads the pane's input on one goroutine for the whole
// process.
func pumpExecStdin() <-chan []byte {
	out := make(chan []byte, 16)
	go func() {
		defer close(out)
		buf := make([]byte, 4096)
		for {
			n, err := os.Stdin.Read(buf)
			if n > 0 {
				out <- append([]byte(nil), buf[:n]...)
			}
			if err != nil {
				return
			}
		}
	}()
	return out
}

// isPaneActive asks tmux whether this pane is the one with focus, for
// the focus state before tmux sends its first focus report. Outside
// tmux the pane is the full window, so it has focus.
func isPaneActive() bool {
	pane := os.Getenv("TMUX_PANE")
	if os.Getenv("TMUX") == "" || pane == "" {
		return true
	}
	out, err := exec.Command("tmux", "display", "-p", "-t", pane, "#{&&:#{pane_active},#{window_active}}").Output()
	if err != nil {
		fmt.Fprintln(os.Stderr, "tubeless exec: ask tmux for focus:", err)
		return true
	}
	return strings.TrimSpace(string(out)) == "1"
}

func removeIfPresent(path string) {
	if err := os.Remove(path); err != nil && !errors.Is(err, os.ErrNotExist) {
		fmt.Fprintln(os.Stderr, "tubeless exec: remove socket:", err)
	}
}
