package netwatch

import (
	"bytes"
	"fmt"
	"os/exec"
)

// processCache is empty on macOS: lsof names each socket's process
// in the same run that lists the sockets.
type processCache struct{}

// readSockets runs lsof for the socket table and the process of each
// socket (see parseLsof). lsof exits 1 when it cannot read some
// process, but the sockets it found are still good.
func (w *Watcher) readSockets() ([]socket, error) {
	out, err := exec.Command("lsof", "-nP", "-i", "-F", "pcnPT").Output()
	if err != nil && len(out) == 0 {
		return nil, fmt.Errorf("run lsof: %w", err)
	}
	return parseLsof(bytes.NewReader(out))
}

func readCounters() (rx, tx uint64, err error) {
	out, err := exec.Command("netstat", "-ib").Output()
	if err != nil {
		return 0, 0, fmt.Errorf("run netstat -ib: %w", err)
	}
	return parseNetstatBytes(bytes.NewReader(out))
}
