package netwatch

import (
	"bufio"
	"encoding/binary"
	"encoding/hex"
	"fmt"
	"io"
	"net/netip"
	"strconv"
	"strings"
)

// tcpStates are the state codes of /proc/net/tcp (include/net/tcp_states.h).
var tcpStates = map[string]string{
	"01": "ESTABLISHED", "02": "SYN_SENT", "03": "SYN_RECV",
	"04": "FIN_WAIT1", "05": "FIN_WAIT2", "06": "TIME_WAIT",
	"07": "CLOSE", "08": "CLOSE_WAIT", "09": "LAST_ACK",
	"0A": stateListen, "0B": "CLOSING",
}

// parseProcNet reads a /proc/net/{tcp,tcp6,udp,udp6} table. proto is
// "tcp" or "udp".
func parseProcNet(r io.Reader, proto string) ([]socket, error) {
	var sockets []socket
	sc := bufio.NewScanner(r)
	sc.Scan() // the header
	for sc.Scan() {
		s, err := parseProcNetLine(sc.Text(), proto)
		if err != nil {
			return nil, err
		}
		sockets = append(sockets, s)
	}
	return sockets, sc.Err()
}

// parseProcNetLine reads one row:
//
//	sl local_address rem_address st tx:rx tr:when retrnsmt uid timeout inode ...
func parseProcNetLine(line, proto string) (socket, error) {
	f := strings.Fields(line)
	if len(f) < 10 {
		return socket{}, fmt.Errorf("short /proc/net row: %q", line)
	}
	local, err := parseHexAddr(f[1])
	if err != nil {
		return socket{}, err
	}
	remote, err := parseHexAddr(f[2])
	if err != nil {
		return socket{}, err
	}
	inode, err := strconv.ParseUint(f[9], 10, 64)
	if err != nil {
		return socket{}, fmt.Errorf("bad inode in %q: %w", line, err)
	}
	return socket{proto: proto, local: local, remote: remote, state: procState(proto, f[3]), inode: inode}, nil
}

// procState names a state code. UDP has no states; a connected UDP
// socket shows as ESTABLISHED.
func procState(proto, code string) string {
	if proto == "tcp" {
		return tcpStates[code]
	}
	if code == "01" {
		return "ESTABLISHED"
	}
	return ""
}

// parseHexAddr reads "0100007F:0016": the address in host byte order,
// one 32-bit word at a time, and the port in hex.
func parseHexAddr(text string) (netip.AddrPort, error) {
	host, portText, ok := strings.Cut(text, ":")
	if !ok {
		return netip.AddrPort{}, fmt.Errorf("bad /proc/net address %q", text)
	}
	raw, err := hex.DecodeString(host)
	if err != nil || (len(raw) != 4 && len(raw) != 16) {
		return netip.AddrPort{}, fmt.Errorf("bad /proc/net address %q", text)
	}
	port, err := strconv.ParseUint(portText, 16, 16)
	if err != nil {
		return netip.AddrPort{}, fmt.Errorf("bad /proc/net port %q: %w", text, err)
	}
	for i := 0; i < len(raw); i += 4 {
		binary.BigEndian.PutUint32(raw[i:], binary.LittleEndian.Uint32(raw[i:]))
	}
	addr, _ := netip.AddrFromSlice(raw)
	return netip.AddrPortFrom(addr, uint16(port)), nil
}

// parseProcNetDev sums the received and sent bytes of every interface
// in /proc/net/dev, except loopback.
func parseProcNetDev(r io.Reader) (rx, tx uint64, err error) {
	sc := bufio.NewScanner(r)
	for sc.Scan() {
		name, counters, ok := strings.Cut(sc.Text(), ":")
		if !ok || strings.TrimSpace(name) == "lo" {
			continue
		}
		f := strings.Fields(counters)
		if len(f) < 9 {
			return 0, 0, fmt.Errorf("short /proc/net/dev row: %q", sc.Text())
		}
		in, errIn := strconv.ParseUint(f[0], 10, 64)
		out, errOut := strconv.ParseUint(f[8], 10, 64)
		if errIn != nil || errOut != nil {
			return 0, 0, fmt.Errorf("bad /proc/net/dev counters: %q", sc.Text())
		}
		rx, tx = rx+in, tx+out
	}
	return rx, tx, sc.Err()
}
