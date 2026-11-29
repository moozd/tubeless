package netwatch

import (
	"bytes"
	"fmt"
	"os/exec"
	"time"
)

// ownersEvery limits how often lsof runs: it is slow on macOS.
const ownersEvery = 5 * time.Second

// readSockets runs netstat for the socket table, and lsof for the
// process of each socket this user owns.
func (w *Watcher) readSockets() ([]socket, error) {
	out, err := exec.Command("netstat", "-an").Output()
	if err != nil {
		return nil, fmt.Errorf("run netstat: %w", err)
	}
	sockets, err := parseNetstat(bytes.NewReader(out))
	if err != nil {
		return nil, err
	}
	w.processes.name(sockets)
	return sockets, nil
}

func readCounters() (rx, tx uint64, err error) {
	out, err := exec.Command("netstat", "-ib").Output()
	if err != nil {
		return 0, 0, fmt.Errorf("run netstat -ib: %w", err)
	}
	return parseNetstatBytes(bytes.NewReader(out))
}

// processCache keeps the last lsof result for ownersEvery.
type processCache struct {
	owners map[string]string
	at     time.Time
}

func (c *processCache) name(sockets []socket) {
	if time.Since(c.at) > ownersEvery {
		c.refresh()
	}
	for i := range sockets {
		sockets[i].process = c.owners[pairKey(sockets[i].local, sockets[i].remote)]
	}
}

func (c *processCache) refresh() {
	c.at = time.Now()
	out, err := exec.Command("lsof", "-nP", "-i", "-F", "cn").Output()
	if err != nil && len(out) == 0 {
		logf("netwatch: run lsof: %v", err)
		return
	}
	c.owners = parseLsof(bytes.NewReader(out))
}
