package netwatch

import (
	"net/netip"
	"strings"
	"testing"
)

const procTCP = `  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode
   0: 00000000:0016 00000000:0000 0A 00000000:00000000 00:00000000 00000000     0        0 14470 1 0 100 0 0 10 0
   1: 0A00000A:0016 0F0F0F0F:D431 01 00000000:00000000 02:00000000 00000000     0        0 20001 1 0 20 4 30 10 -1
   2: 0A00000A:9C40 22B85A8C:01BB 01 00000000:00000000 02:00000000 00000000  1000        0 20002 1 0 20 4 30 10 -1
   3: 0100007F:1F90 0100007F:9C41 01 00000000:00000000 00:00000000 00000000  1000        0 20003 1 0 20 4 30 10 -1
`

func TestProcNetDirections(t *testing.T) {
	sockets, err := parseProcNet(strings.NewReader(procTCP), "tcp")
	if err != nil {
		t.Fatal(err)
	}
	conns := connections(sockets)
	if len(conns) != 2 {
		t.Fatalf("conns = %+v, want 2 (no listener, no loopback)", conns)
	}
	in, out := byRemote(conns)["15.15.15.15"], byRemote(conns)["140.90.184.34"]
	if in.RemoteIP != "15.15.15.15" || in.LocalPort != 22 || in.Direction != In {
		t.Fatalf("incoming ssh = %+v", in)
	}
	if out.RemoteIP != "140.90.184.34" || out.RemotePort != 443 || out.Direction != Out || out.State != "ESTABLISHED" {
		t.Fatalf("outgoing https = %+v", out)
	}
}

func TestProcNetIPv6(t *testing.T) {
	// 2001:db8::1 port 443, as the kernel prints it.
	line := "0: 00000000000000000000000001000000:9C40 B80D0120000000000000000001000000:01BB 01 0:0 0:0 0 1000 0 7 1"
	s, err := parseProcNetLine(line, "tcp")
	if err != nil {
		t.Fatal(err)
	}
	if got := s.remote.String(); got != "[2001:db8::1]:443" {
		t.Fatalf("remote = %s", got)
	}
}

func TestProcNetDev(t *testing.T) {
	dev := `Inter-|   Receive                            |  Transmit
 face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed
    lo: 9000 10 0 0 0 0 0 0 9000 10 0 0 0 0 0 0
  eth0: 1000 10 0 0 0 0 0 0 200 10 0 0 0 0 0 0
 wlan0: 30 1 0 0 0 0 0 0 4 1 0 0 0 0 0 0
`
	rx, tx, err := parseProcNetDev(strings.NewReader(dev))
	if err != nil || rx != 1030 || tx != 204 {
		t.Fatalf("rx, tx = %d, %d, %v", rx, tx, err)
	}
}

const netstatAN = `Active Internet connections (including servers)
Proto Recv-Q Send-Q  Local Address          Foreign Address        (state)      rhiwat  shiwat    pid   epid
tcp4       0      0  192.168.1.10.52344     140.82.112.25.443      ESTABLISHED  131072  131768   1234      0
tcp4       0      0  192.168.1.10.22        203.0.113.7.50001      ESTABLISHED  131072  131768    100      0
tcp4       0      0  *.22                   *.*                    LISTEN       131072  131072    100      0
tcp6       0      0  fe80::1%lo0.8080       *.*                    LISTEN       131072  131072    200      0
udp4       0      0  *.5353                 *.*                                 786896    9216    300      0
udp4       0      0  192.168.1.10.61000     8.8.8.8.53                          786896    9216    400      0
Active LOCAL (UNIX) domain sockets
`

func TestNetstatDirections(t *testing.T) {
	sockets, err := parseNetstat(strings.NewReader(netstatAN))
	if err != nil {
		t.Fatal(err)
	}
	conns := connections(sockets)
	if len(conns) != 3 {
		t.Fatalf("conns = %+v, want 3", conns)
	}
	byIP := byRemote(conns)
	if c := byIP["203.0.113.7"]; c.Direction != In || c.LocalPort != 22 {
		t.Fatalf("incoming ssh = %+v", c)
	}
	if c := byIP["140.82.112.25"]; c.Direction != Out || c.State != "ESTABLISHED" {
		t.Fatalf("outgoing https = %+v", c)
	}
	if c := byIP["8.8.8.8"]; c.Proto != "udp" || c.Direction != Out || c.RemotePort != 53 {
		t.Fatalf("dns = %+v", c)
	}
}

func TestNetstatBytes(t *testing.T) {
	ib := `Name       Mtu   Network       Address            Ipkts Ierrs     Ibytes    Opkts Oerrs     Obytes  Coll
lo0        16384 <Link#1>                         9000     0    9000000     9000     0    9000000     0
lo0        16384 127           127.0.0.1           9000     -    9000000     9000     -    9000000     -
en0        1500  <Link#6>    aa:bb:cc:dd:ee:ff   100     0       1000      50     0        200     0
en0        1500  192.168.1     192.168.1.10        100     -       1000      50     -        200     -
utun0      1380  <Link#14>                           2     0         30       1     0          4     0
`
	rx, tx, err := parseNetstatBytes(strings.NewReader(ib))
	if err != nil || rx != 1030 || tx != 204 {
		t.Fatalf("rx, tx = %d, %d, %v", rx, tx, err)
	}
}

func TestLsofOwners(t *testing.T) {
	out := "p1234\ncGoogle Chrome\nf42\nn192.168.1.10:52344->140.82.112.25:443\np99\ncssh\nf3\nn[2001:db8::2]:5000->[2001:db8::1]:22\nf4\nn*:22\n"
	owners := parseLsof(strings.NewReader(out))
	if got := owners["192.168.1.10:52344->140.82.112.25:443"]; got != "Google Chrome" {
		t.Fatalf("chrome = %q (%v)", got, owners)
	}
	if got := owners["[2001:db8::2]:5000->[2001:db8::1]:22"]; got != "ssh" {
		t.Fatalf("ssh = %q (%v)", got, owners)
	}
}

func byRemote(conns []Conn) map[string]Conn {
	m := make(map[string]Conn)
	for _, c := range conns {
		m[c.RemoteIP] = c
	}
	return m
}

func TestZoneCoords(t *testing.T) {
	p, err := parseZoneCoords("+5222+00454", "Europe/Amsterdam")
	if err != nil || p.City != "Amsterdam" || p.Lat < 52.36 || p.Lat > 52.37 || p.Lon < 4.89 || p.Lon > 4.91 {
		t.Fatalf("amsterdam = %+v, %v", p, err)
	}
	p, err = parseZoneCoords("-404124-0740401", "America/New_York")
	if err != nil || p.City != "New York" || p.Lat > -40.68 || p.Lon > -74.06 {
		t.Fatalf("seconds = %+v, %v", p, err)
	}
}

func TestOnlyPublicAddressesHavePlaces(t *testing.T) {
	for _, ip := range []string{"10.0.0.1", "192.168.1.1", "100.64.1.1", "fe80::1", "fd00::1", "127.0.0.1"} {
		if isPublic(netip.MustParseAddr(ip)) {
			t.Fatalf("%s is public", ip)
		}
	}
	if !isPublic(netip.MustParseAddr("140.82.112.25")) {
		t.Fatal("140.82.112.25 is not public")
	}
}
