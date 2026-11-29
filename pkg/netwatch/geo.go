package netwatch

import (
	"compress/gzip"
	"fmt"
	"io"
	"net/http"
	"net/netip"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/oschwald/maxminddb-golang/v2"
)

// Attribution must show wherever the geo data shows (CC BY 4.0).
const Attribution = "IP geolocation by DB-IP (db-ip.com)"

const (
	geoFile    = "dbip-city-lite.mmdb"
	geoVersion = "VERSION"
	geoURL     = "https://download.db-ip.com/free/dbip-city-lite-%s.mmdb.gz"
)

var httpClient = &http.Client{Timeout: 15 * time.Minute}

// GeoStatus tells the page whether places are available yet.
type GeoStatus struct {
	// State is "ready", "downloading" or "error".
	State string `json:"state"`
	// Progress is the part of the download done, from 0 to 1.
	Progress float64 `json:"progress,omitempty"`
	Error    string  `json:"error,omitempty"`
}

// geoDB finds the place of an address in the DB-IP City Lite
// database. The first lookup downloads the database (about 60 MB) in
// the background; a new monthly edition replaces it the same way.
type geoDB struct {
	dir string

	mu       sync.Mutex
	reader   *maxminddb.Reader
	places   map[netip.Addr]*Place
	status   GeoStatus
	isLoaded bool
}

func newGeoDB(dir string) *geoDB {
	return &geoDB{dir: dir, places: make(map[netip.Addr]*Place)}
}

// Status opens the database on the first call, and starts a download
// when it is missing or old.
func (g *geoDB) Status() GeoStatus {
	g.mu.Lock()
	defer g.mu.Unlock()
	if !g.isLoaded {
		g.isLoaded = true
		g.openLocked()
		g.updateLocked()
	}
	return g.status
}

func (g *geoDB) openLocked() {
	reader, err := maxminddb.Open(filepath.Join(g.dir, geoFile))
	if os.IsNotExist(err) {
		return
	}
	if err != nil {
		logf("netwatch: open geo database: %v", err)
		return
	}
	g.reader = reader
	g.places = make(map[netip.Addr]*Place)
	g.status = GeoStatus{State: "ready"}
}

// updateLocked starts a download when there is no database, or when a
// newer monthly edition is out (DB-IP publishes on the 1st).
func (g *geoDB) updateLocked() {
	month := time.Now().UTC().Format("2006-01")
	if g.reader != nil && (g.version() == month || time.Now().UTC().Day() < 3) {
		return
	}
	if g.reader == nil {
		g.status = GeoStatus{State: "downloading"}
	}
	go g.download(month)
}

func (g *geoDB) version() string {
	data, err := os.ReadFile(filepath.Join(g.dir, geoVersion))
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(data))
}

// download fetches an edition: this month's, or last month's when this
// month's is not out yet.
func (g *geoDB) download(month string) {
	err := g.fetch(month)
	if err != nil {
		last := time.Now().UTC().AddDate(0, -1, 0).Format("2006-01")
		logf("netwatch: geo database %s: %v; trying %s", month, err, last)
		month, err = last, g.fetch(last)
	}
	g.mu.Lock()
	defer g.mu.Unlock()
	if err != nil {
		logf("netwatch: download geo database: %v", err)
		if g.reader == nil {
			g.status = GeoStatus{State: "error", Error: err.Error()}
		}
		return
	}
	if g.reader != nil {
		g.reader.Close()
	}
	g.openLocked()
	logf("netwatch: geo database %s ready", month)
}

func (g *geoDB) fetch(month string) error {
	resp, err := httpClient.Get(fmt.Sprintf(geoURL, month))
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("%s", resp.Status)
	}
	body := &progressReader{r: resp.Body, total: resp.ContentLength, report: g.setProgress}
	unzipped, err := gzip.NewReader(body)
	if err != nil {
		return fmt.Errorf("unzip: %w", err)
	}
	if err := g.save(unzipped); err != nil {
		return err
	}
	return os.WriteFile(filepath.Join(g.dir, geoVersion), []byte(month+"\n"), 0o644)
}

// save writes the database next to the old one and renames it over,
// so an open reader never sees half a file.
func (g *geoDB) save(r io.Reader) error {
	if err := os.MkdirAll(g.dir, 0o755); err != nil {
		return fmt.Errorf("geo folder: %w", err)
	}
	tmp, err := os.CreateTemp(g.dir, ".download-*")
	if err != nil {
		return fmt.Errorf("geo download file: %w", err)
	}
	defer os.Remove(tmp.Name())
	if _, err := io.Copy(tmp, r); err != nil {
		tmp.Close()
		return fmt.Errorf("download: %w", err)
	}
	if err := tmp.Close(); err != nil {
		return fmt.Errorf("download: %w", err)
	}
	return os.Rename(tmp.Name(), filepath.Join(g.dir, geoFile))
}

func (g *geoDB) setProgress(done float64) {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.status.State == "downloading" {
		g.status.Progress = done
	}
}

// Lookup is the place of addr, or nil for private addresses and
// addresses the database does not know.
func (g *geoDB) Lookup(addr netip.Addr) *Place {
	addr = addr.Unmap()
	if !isPublic(addr) {
		return nil
	}
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.reader == nil {
		return nil
	}
	if place, ok := g.places[addr]; ok {
		return place
	}
	place := g.lookupLocked(addr)
	g.places[addr] = place
	return place
}

// cityRecord is the part of a DB-IP City Lite record we show.
type cityRecord struct {
	City struct {
		Names map[string]string `maxminddb:"names"`
	} `maxminddb:"city"`
	Country struct {
		ISOCode string            `maxminddb:"iso_code"`
		Names   map[string]string `maxminddb:"names"`
	} `maxminddb:"country"`
	Location struct {
		Latitude  float64 `maxminddb:"latitude"`
		Longitude float64 `maxminddb:"longitude"`
	} `maxminddb:"location"`
}

func (g *geoDB) lookupLocked(addr netip.Addr) *Place {
	var rec cityRecord
	result := g.reader.Lookup(addr)
	if !result.Found() {
		return nil
	}
	if err := result.Decode(&rec); err != nil {
		logf("netwatch: geo lookup %s: %v", addr, err)
		return nil
	}
	return &Place{
		City:        rec.City.Names["en"],
		Country:     rec.Country.Names["en"],
		CountryCode: rec.Country.ISOCode,
		Lat:         rec.Location.Latitude,
		Lon:         rec.Location.Longitude,
	}
}

func isPublic(addr netip.Addr) bool {
	return addr.IsGlobalUnicast() && !addr.IsPrivate() && !isSharedAddress(addr)
}

// sharedAddresses is carrier-grade NAT space (RFC 6598): not public.
var sharedAddresses = netip.MustParsePrefix("100.64.0.0/10")

func isSharedAddress(addr netip.Addr) bool {
	return sharedAddresses.Contains(addr)
}

// progressReader reports how much of a download is done.
type progressReader struct {
	r      io.Reader
	total  int64
	done   int64
	report func(float64)
}

func (p *progressReader) Read(b []byte) (int, error) {
	n, err := p.r.Read(b)
	p.done += int64(n)
	if p.total > 0 {
		p.report(float64(p.done) / float64(p.total))
	}
	return n, err
}
