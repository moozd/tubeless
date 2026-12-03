// Package netwatch lists the network connections of this computer,
// with the place of each remote address and the traffic rate. It
// needs no root: on Linux it reads /proc, on macOS it runs lsof (and
// netstat -ib for the traffic rate). The netmap applet shows its snapshots on a world map.
package netwatch

import (
	"net/netip"
	"slices"
	"strconv"
)

// Direction tells who opened a connection.
type Direction string

const (
	// Out: this computer opened the connection.
	Out Direction = "out"
	// In: a remote host connected to a port this computer listens on.
	In Direction = "in"
)

// Conn is one connection to a remote host.
type Conn struct {
	Proto      string    `json:"proto"`
	LocalIP    string    `json:"localIp"`
	LocalPort  int       `json:"localPort"`
	RemoteIP   string    `json:"remoteIp"`
	RemotePort int       `json:"remotePort"`
	State      string    `json:"state"`
	Direction  Direction `json:"direction"`
	Process    string    `json:"process,omitempty"`
	Place      *Place    `json:"place,omitempty"`
}

// Place is where an address is, as the geo database knows it.
type Place struct {
	City        string  `json:"city,omitempty"`
	Country     string  `json:"country,omitempty"`
	CountryCode string  `json:"countryCode,omitempty"`
	Lat         float64 `json:"lat"`
	Lon         float64 `json:"lon"`
}

// socket is one row of the OS socket table.
type socket struct {
	proto  string
	local  netip.AddrPort
	remote netip.AddrPort
	state  string
	// inode identifies the socket on Linux, to find its process.
	inode   uint64
	process string
}

const stateListen = "LISTEN"

// isListening reports whether s waits for connections: a TCP socket
// in LISTEN, or a UDP socket with no remote end.
func (s socket) isListening() bool {
	if s.proto == "tcp" {
		return s.state == stateListen
	}
	return !s.remote.Addr().IsValid() || s.remote.Addr().IsUnspecified()
}

// hasRemote reports whether s talks to a host that is not this one.
func (s socket) hasRemote() bool {
	addr := s.remote.Addr()
	return addr.IsValid() && !addr.IsUnspecified() && !addr.IsLoopback() && s.remote.Port() != 0
}

// connections turns a socket table into connections to remote hosts.
// A connection is incoming when its local port is a port that listens
// for the same protocol. The list is never nil, so it encodes as [],
// not null, which the netmap applet cannot iterate.
func connections(sockets []socket) []Conn {
	listening := make(map[string]bool)
	for _, s := range sockets {
		if s.isListening() {
			listening[portKey(s.proto, s.local.Port())] = true
		}
	}
	conns := []Conn{}
	for _, s := range sockets {
		if s.isListening() || !s.hasRemote() {
			continue
		}
		conns = append(conns, newConn(s, listening[portKey(s.proto, s.local.Port())]))
	}
	slices.SortFunc(conns, compareConns)
	return conns
}

func newConn(s socket, isIncoming bool) Conn {
	dir := Out
	if isIncoming {
		dir = In
	}
	return Conn{
		Proto:      s.proto,
		LocalIP:    s.local.Addr().Unmap().String(),
		LocalPort:  int(s.local.Port()),
		RemoteIP:   s.remote.Addr().Unmap().String(),
		RemotePort: int(s.remote.Port()),
		State:      s.state,
		Direction:  dir,
		Process:    s.process,
	}
}

func portKey(proto string, port uint16) string {
	return proto + ":" + strconv.Itoa(int(port))
}

func compareConns(a, b Conn) int {
	if a.RemoteIP != b.RemoteIP {
		if a.RemoteIP < b.RemoteIP {
			return -1
		}
		return 1
	}
	return a.LocalPort - b.LocalPort
}
