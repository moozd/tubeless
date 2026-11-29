package netwatch

import (
	"bufio"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

// zoneTables list the time zones with their coordinates (public
// domain tz data). macOS may ship only the older zone.tab.
var zoneTables = []string{"/usr/share/zoneinfo/zone1970.tab", "/usr/share/zoneinfo/zone.tab"}

// homePlace is where this computer is, from its time zone: no address
// goes to any service. It is nil when the zone is not known.
func homePlace() *Place {
	zone := localZone()
	if zone == "" {
		return nil
	}
	for _, table := range zoneTables {
		if place, err := zonePlace(table, zone); err == nil {
			return place
		}
	}
	logf("netwatch: no coordinates for time zone %q", zone)
	return nil
}

// localZone is the name of the local time zone, such as
// "Europe/Amsterdam": from $TZ, or from where /etc/localtime points.
func localZone() string {
	if tz := strings.TrimPrefix(os.Getenv("TZ"), ":"); strings.Contains(tz, "/") {
		return tz
	}
	link, err := filepath.EvalSymlinks("/etc/localtime")
	if err != nil {
		logf("netwatch: local time zone: %v", err)
		return ""
	}
	_, zone, ok := strings.Cut(link, "zoneinfo/")
	if !ok {
		return ""
	}
	return zone
}

func zonePlace(table, zone string) (*Place, error) {
	f, err := os.Open(table)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		fields := strings.Split(sc.Text(), "\t")
		if len(fields) < 3 || fields[2] != zone {
			continue
		}
		return parseZoneCoords(fields[1], zone)
	}
	return nil, fmt.Errorf("%s has no %s", table, zone)
}

// parseZoneCoords reads ISO 6709 "+5222+00454" or "+522200+0045400".
func parseZoneCoords(text, city string) (*Place, error) {
	at := strings.IndexAny(text[1:], "+-") + 1
	if at <= 0 {
		return nil, fmt.Errorf("bad zone coordinates %q", text)
	}
	lat, errLat := parseDegrees(text[:at], 2)
	lon, errLon := parseDegrees(text[at:], 3)
	if errLat != nil || errLon != nil {
		return nil, fmt.Errorf("bad zone coordinates %q", text)
	}
	name := city[strings.LastIndexByte(city, '/')+1:]
	return &Place{City: strings.ReplaceAll(name, "_", " "), Lat: lat, Lon: lon}, nil
}

// parseDegrees reads ±DDMM[SS] (latitude, 2 degree digits) or
// ±DDDMM[SS] (longitude, 3).
func parseDegrees(text string, digits int) (float64, error) {
	sign, rest := 1.0, text[1:]
	if text[0] == '-' {
		sign = -1
	}
	if len(rest) < digits+2 {
		return 0, fmt.Errorf("short %q", text)
	}
	parts := []string{rest[:digits], rest[digits : digits+2], rest[digits+2:]}
	value := 0.0
	for i, part := range parts {
		if part == "" {
			continue
		}
		n, err := strconv.Atoi(part)
		if err != nil {
			return 0, err
		}
		value += float64(n) / []float64{1, 60, 3600}[i]
	}
	return sign * value, nil
}
