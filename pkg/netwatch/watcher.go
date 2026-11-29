package netwatch

import (
	"log"
	"net/netip"
	"sync"
	"time"
)

// Snapshot is the network state at one moment.
type Snapshot struct {
	Conns []Conn `json:"conns"`
	// RxRate and TxRate are bytes per second on all interfaces but
	// loopback, since the snapshot before.
	RxRate      float64   `json:"rxRate"`
	TxRate      float64   `json:"txRate"`
	Home        *Place    `json:"home,omitempty"`
	Geo         GeoStatus `json:"geo"`
	Attribution string    `json:"attribution"`
}

// Watcher takes snapshots. It is safe for concurrent use.
type Watcher struct {
	geo *geoDB

	mu        sync.Mutex
	processes processCache
	home      *Place
	isHomeSet bool
	lastRx    uint64
	lastTx    uint64
	lastAt    time.Time
}

// New returns a watcher that keeps its geo database in geoDir. It does
// no work until the first snapshot.
func New(geoDir string) *Watcher {
	return &Watcher{geo: newGeoDB(geoDir)}
}

// Snapshot lists the connections now, with their places.
func (w *Watcher) Snapshot() (Snapshot, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	sockets, err := w.readSockets()
	if err != nil {
		return Snapshot{}, err
	}
	snap := Snapshot{Conns: connections(sockets), Geo: w.geo.Status(), Attribution: Attribution}
	for i := range snap.Conns {
		snap.Conns[i].Place = w.lookup(snap.Conns[i].RemoteIP)
	}
	snap.RxRate, snap.TxRate = w.rates()
	snap.Home = w.homeOnce()
	return snap, nil
}

// lookup is the place of a remote address, or nil.
func (w *Watcher) lookup(ip string) *Place {
	addr, err := netip.ParseAddr(ip)
	if err != nil {
		return nil
	}
	return w.geo.Lookup(addr)
}

func (w *Watcher) homeOnce() *Place {
	if !w.isHomeSet {
		w.isHomeSet = true
		w.home = homePlace()
	}
	return w.home
}

// rates are the bytes per second since the last call; the first call
// has no rate.
func (w *Watcher) rates() (rx, tx float64) {
	in, out, err := readCounters()
	if err != nil {
		logf("netwatch: %v", err)
		return 0, 0
	}
	now := time.Now()
	seconds := now.Sub(w.lastAt).Seconds()
	if !w.lastAt.IsZero() && seconds > 0 && in >= w.lastRx && out >= w.lastTx {
		rx, tx = float64(in-w.lastRx)/seconds, float64(out-w.lastTx)/seconds
	}
	w.lastRx, w.lastTx, w.lastAt = in, out, now
	return rx, tx
}

var logf = log.Printf
