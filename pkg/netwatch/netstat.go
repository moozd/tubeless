package netwatch

import (
	"bufio"
	"fmt"
	"io"
	"strconv"
	"strings"
)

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
