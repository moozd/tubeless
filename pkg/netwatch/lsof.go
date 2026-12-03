package netwatch

import (
	"bufio"
	"fmt"
	"io"
	"net/netip"
	"strconv"
	"strings"
)

// parseLsof reads the macOS `lsof -nP -i -F pcnPT` output into
// sockets. Each process starts with p and c lines, then each of its
// sockets with an f line and P (protocol), n (addresses) and T (TCP
// info) lines:
//
//	p817
//	cMSTeams
//	f54
//	PTCP
//	n10.41.172.64:55631->52.123.240.83:443
//	TST=ESTABLISHED
//
// macOS 27 netstat no longer lists internet sockets, so lsof is the
// socket table. It sees only this user's processes. A socket that two
// processes share is listed once.
func parseLsof(r io.Reader) ([]socket, error) {
	p := lsofParser{seen: make(map[string]bool)}
	sc := bufio.NewScanner(r)
	for sc.Scan() {
		p.readLine(sc.Text())
	}
	p.flush()
	return p.sockets, sc.Err()
}

// lsofParser collects one socket's lines until the next f or p line.
type lsofParser struct {
	command string
	file    lsofFile
	sockets []socket
	seen    map[string]bool
}

type lsofFile struct {
	proto, name, state string
}

func (p *lsofParser) readLine(line string) {
	if line == "" {
		return
	}
	value := line[1:]
	switch line[0] {
	case 'p', 'f':
		p.flush()
	case 'c':
		p.command = value
	case 'P':
		p.file.proto = strings.ToLower(value)
	case 'n':
		p.file.name = value
	case 'T':
		if state, isState := strings.CutPrefix(value, "ST="); isState {
			p.file.state = state
		}
	}
}

// flush turns the collected socket lines into a socket.
func (p *lsofParser) flush() {
	file := p.file
	p.file = lsofFile{}
	if file.name == "" || (file.proto != "tcp" && file.proto != "udp") {
		return
	}
	s, err := newLsofSocket(file, p.command)
	if err != nil {
		logf("netwatch: skip lsof socket: %v", err)
		return
	}
	key := s.proto + " " + pairKey(s.local, s.remote)
	if !p.seen[key] {
		p.seen[key] = true
		p.sockets = append(p.sockets, s)
	}
}

func newLsofSocket(file lsofFile, command string) (socket, error) {
	localText, remoteText, hasRemote := strings.Cut(file.name, "->")
	local, err := parseLsofAddr(localText)
	if err != nil {
		return socket{}, err
	}
	s := socket{proto: file.proto, local: local, state: file.state, process: command}
	if !hasRemote {
		return s, nil
	}
	if s.remote, err = parseLsofAddr(remoteText); err != nil {
		return socket{}, err
	}
	if s.proto == "udp" {
		s.state = "ESTABLISHED"
	}
	return s, nil
}

// parseLsofAddr reads lsof's "10.0.0.2:443", "[fe80::1%en0]:5353",
// "*:22" or "*:*". A wildcard host is the unspecified address; a "*"
// port is port 0.
func parseLsofAddr(text string) (netip.AddrPort, error) {
	at := strings.LastIndexByte(text, ':')
	if at < 0 {
		return netip.AddrPort{}, fmt.Errorf("bad lsof address %q", text)
	}
	host := strings.Trim(text[:at], "[]")
	port, err := parseLsofPort(text[at+1:])
	if err != nil {
		return netip.AddrPort{}, fmt.Errorf("bad lsof address %q: %w", text, err)
	}
	if host == "*" {
		return netip.AddrPortFrom(netip.IPv6Unspecified(), port), nil
	}
	addr, err := netip.ParseAddr(host)
	if err != nil {
		return netip.AddrPort{}, fmt.Errorf("bad lsof host %q: %w", text, err)
	}
	return netip.AddrPortFrom(addr.WithZone(""), port), nil
}

func parseLsofPort(text string) (uint16, error) {
	if text == "*" {
		return 0, nil
	}
	port, err := strconv.ParseUint(text, 10, 16)
	return uint16(port), err
}

// pairKey names a connection by its two ends.
func pairKey(local, remote netip.AddrPort) string {
	l := netip.AddrPortFrom(local.Addr().Unmap().WithZone(""), local.Port())
	r := netip.AddrPortFrom(remote.Addr().Unmap().WithZone(""), remote.Port())
	return l.String() + "->" + r.String()
}
