package netwatch

import (
	"bufio"
	"fmt"
	"io"
	"net/netip"
	"strconv"
	"strings"
)

// parseNetstat reads the macOS `netstat -an` socket table:
//
//	Proto Recv-Q Send-Q  Local Address    Foreign Address   (state) ...
//	tcp4       0      0  192.168.1.10.52344  140.82.112.25.443  ESTABLISHED
//	udp4       0      0  *.5353           *.*
//
// UDP rows have no state, so the column after the addresses can be a
// number of `-v` output.
func parseNetstat(r io.Reader) ([]socket, error) {
	var sockets []socket
	sc := bufio.NewScanner(r)
	for sc.Scan() {
		f := strings.Fields(sc.Text())
		if len(f) < 5 || !isNetstatProto(f[0]) {
			continue
		}
		s, err := parseNetstatRow(f)
		if err != nil {
			return nil, err
		}
		sockets = append(sockets, s)
	}
	return sockets, sc.Err()
}

func isNetstatProto(field string) bool {
	return strings.HasPrefix(field, "tcp") || strings.HasPrefix(field, "udp")
}

func parseNetstatRow(f []string) (socket, error) {
	local, err := parseDottedAddr(f[3])
	if err != nil {
		return socket{}, err
	}
	remote, err := parseDottedAddr(f[4])
	if err != nil {
		return socket{}, err
	}
	s := socket{proto: f[0][:3], local: local, remote: remote}
	if s.proto == "tcp" && len(f) > 5 {
		s.state = f[5]
	}
	if s.proto == "udp" && s.hasRemote() {
		s.state = "ESTABLISHED"
	}
	return s, nil
}

// parseDottedAddr reads netstat's "addr.port": "10.0.0.2.443",
// "fe80::1%en0.5353", "*.22" or "*.*". A wildcard is the unspecified
// address; a "*" port is port 0.
func parseDottedAddr(text string) (netip.AddrPort, error) {
	at := strings.LastIndexByte(text, '.')
	if at < 0 {
		return netip.AddrPort{}, fmt.Errorf("bad netstat address %q", text)
	}
	host, portText := text[:at], text[at+1:]
	port := uint64(0)
	if portText != "*" {
		p, err := strconv.ParseUint(portText, 10, 16)
		if err != nil {
			return netip.AddrPort{}, fmt.Errorf("bad netstat port %q: %w", text, err)
		}
		port = p
	}
	addr, err := parseNetstatHost(host)
	if err != nil {
		return netip.AddrPort{}, err
	}
	return netip.AddrPortFrom(addr, uint16(port)), nil
}

func parseNetstatHost(host string) (netip.Addr, error) {
	if host == "*" {
		return netip.IPv6Unspecified(), nil
	}
	addr, err := netip.ParseAddr(host)
	if err != nil {
		return netip.Addr{}, fmt.Errorf("bad netstat host %q: %w", host, err)
	}
	return addr.WithZone(""), nil
}

// parseNetstatBytes sums the received and sent bytes of every
// interface in the macOS `netstat -ib` table, except loopback. Each
// interface has one <Link#N> row; its last columns are
//
//	Ipkts Ierrs Ibytes Opkts Oerrs Obytes Coll
func parseNetstatBytes(r io.Reader) (rx, tx uint64, err error) {
	sc := bufio.NewScanner(r)
	for sc.Scan() {
		f := strings.Fields(sc.Text())
		if len(f) < 9 || !strings.HasPrefix(f[2], "<Link#") || strings.HasPrefix(f[0], "lo") {
			continue
		}
		in, errIn := strconv.ParseUint(f[len(f)-5], 10, 64)
		out, errOut := strconv.ParseUint(f[len(f)-2], 10, 64)
		if errIn != nil || errOut != nil {
			return 0, 0, fmt.Errorf("bad netstat -ib counters: %q", sc.Text())
		}
		rx, tx = rx+in, tx+out
	}
	return rx, tx, sc.Err()
}

// parseLsof reads `lsof -nP -i -F cn` output into a map from the
// "local->remote" address pair to the command that owns the socket:
//
//	p1234
//	cGoogle Chrome
//	f42
//	n192.168.1.10:52344->140.82.112.25:443
func parseLsof(r io.Reader) map[string]string {
	owners := make(map[string]string)
	command := ""
	sc := bufio.NewScanner(r)
	for sc.Scan() {
		line := sc.Text()
		if line == "" {
			continue
		}
		switch line[0] {
		case 'c':
			command = line[1:]
		case 'n':
			owners[lsofKey(line[1:])] = command
		}
	}
	return owners
}

// lsofKey makes "[::1]:80->[::2]:9" and "1.2.3.4:5->6.7.8.9:10"
// comparable with pairKey.
func lsofKey(name string) string {
	local, remote, ok := strings.Cut(name, "->")
	if !ok {
		return ""
	}
	l, errL := netip.ParseAddrPort(local)
	r, errR := netip.ParseAddrPort(remote)
	if errL != nil || errR != nil {
		return ""
	}
	return pairKey(l, r)
}

// pairKey names a connection by its two ends.
func pairKey(local, remote netip.AddrPort) string {
	l := netip.AddrPortFrom(local.Addr().Unmap().WithZone(""), local.Port())
	r := netip.AddrPortFrom(remote.Addr().Unmap().WithZone(""), remote.Port())
	return l.String() + "->" + r.String()
}
