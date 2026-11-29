package netwatch

import (
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

var procNetTables = []struct{ file, proto string }{
	{"/proc/net/tcp", "tcp"}, {"/proc/net/tcp6", "tcp"},
	{"/proc/net/udp", "udp"}, {"/proc/net/udp6", "udp"},
}

// readSockets reads the socket tables of /proc/net and names the
// process of each socket this user can see.
func (w *Watcher) readSockets() ([]socket, error) {
	var all []socket
	for _, table := range procNetTables {
		sockets, err := readProcNet(table.file, table.proto)
		if err != nil {
			return nil, err
		}
		all = append(all, sockets...)
	}
	w.processes.name(all)
	return all, nil
}

func readProcNet(file, proto string) ([]socket, error) {
	f, err := os.Open(file)
	if os.IsNotExist(err) {
		return nil, nil // no IPv6 in this kernel
	}
	if err != nil {
		return nil, fmt.Errorf("read sockets: %w", err)
	}
	defer f.Close()
	sockets, err := parseProcNet(f, proto)
	if err != nil {
		return nil, fmt.Errorf("read %s: %w", file, err)
	}
	return sockets, nil
}

func readCounters() (rx, tx uint64, err error) {
	f, err := os.Open("/proc/net/dev")
	if err != nil {
		return 0, 0, fmt.Errorf("read traffic: %w", err)
	}
	defer f.Close()
	return parseProcNetDev(f)
}

// processCache maps socket inodes to the command that owns them. It
// scans /proc/*/fd again only when a socket it does not know appears.
type processCache struct {
	names map[uint64]string
}

func (c *processCache) name(sockets []socket) {
	if c.names == nil || hasUnknownInode(c.names, sockets) {
		c.names = scanSocketOwners()
		markSeen(c.names, sockets)
	}
	for i := range sockets {
		sockets[i].process = c.names[sockets[i].inode]
	}
}

func hasUnknownInode(names map[uint64]string, sockets []socket) bool {
	for _, s := range sockets {
		if _, ok := names[s.inode]; !ok && s.hasRemote() {
			return true
		}
	}
	return false
}

// markSeen keeps the sockets with no readable owner (another user's)
// with no name, so they do not cause a new scan.
func markSeen(names map[uint64]string, sockets []socket) {
	for _, s := range sockets {
		if _, ok := names[s.inode]; !ok {
			names[s.inode] = ""
		}
	}
}

// scanSocketOwners reads the socket links in /proc/<pid>/fd. Processes
// of other users are not readable; their sockets stay unnamed.
func scanSocketOwners() map[uint64]string {
	names := make(map[uint64]string)
	dirs, err := filepath.Glob("/proc/[0-9]*")
	if err != nil {
		panic(err) // only a bad pattern fails
	}
	for _, dir := range dirs {
		addSocketOwners(names, dir)
	}
	return names
}

func addSocketOwners(names map[uint64]string, dir string) {
	fds, err := os.ReadDir(filepath.Join(dir, "fd"))
	if err != nil {
		return // another user's process, or it ended
	}
	command := readComm(dir)
	for _, fd := range fds {
		link, err := os.Readlink(filepath.Join(dir, "fd", fd.Name()))
		if err != nil || !strings.HasPrefix(link, "socket:[") {
			continue
		}
		inode, err := strconv.ParseUint(strings.Trim(link[len("socket:"):], "[]"), 10, 64)
		if err == nil {
			names[inode] = command
		}
	}
}

// readComm is the command name of a process; empty when it ended.
func readComm(dir string) string {
	data, err := os.ReadFile(filepath.Join(dir, "comm"))
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(data))
}
