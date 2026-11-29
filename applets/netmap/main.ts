// netmap: the network connections of this computer on a world map.
//
//   tubeless exec netmap [--home LAT,LON]
//
// Each remote host is an arc from here to its place, with dashes that
// move in the direction of the connection: out from here, or in to a
// port that listens here. The map is tilted back and moves slowly.
// Places come from the DB-IP City Lite database; the first run
// downloads it (about 60 MB). Home is the place of the time zone,
// or --home.
//
// Keys: j/k select a host, g/G first/last, f all/out/in, p pause the
// motion, q quit.
import { feature, mesh } from 'topojson-client';
import type { GeometryCollection, Topology } from 'topojson-specification';
import world from 'world-atlas/countries-110m.json';
import './style.css';

type Filter = 'all' | 'out' | 'in';
type Ring = [number, number][];

// Host is every connection to one remote address, drawn as one arc.
interface Host {
	ip: string;
	conns: NetConn[];
	place?: NetPlace;
	direction: 'out' | 'in';
	alpha: number;
	isGone: boolean;
}

interface Point {
	x: number;
	y: number;
	depth: number;
}

const pollEvery = 1000;
const tilt = (52 * Math.PI) / 180;
const swayAngle = (6 * Math.PI) / 180;
const swayPeriod = 40000;
const camera = 3.2;
const latTop = 84;
const latBottom = -58;
const arcSteps = 48;
const dash = [6, 6];
// arcRoom is the height above the map the highest arc may reach.
const arcRoom = 0.25;

const canvas = tubeless.canvas;
const ctx = canvas.getContext('2d')!;
const list = el('div', 'list');
const status = el('div', 'status');
document.body.append(list, status);

const topology = world as unknown as Topology<{ countries: GeometryCollection; land: GeometryCollection }>;
const landRings = toRings(feature(topology, topology.objects.land));
const borderLines = mesh(topology, topology.objects.countries, (a, b) => a !== b).coordinates as Ring[];

const hosts = new Map<string, Host>();
let snapshot: NetSnapshot | undefined;
const home = parseHome(tubeless.args);
let filter: Filter = 'all';
let selected = 0;
let isPaused = false;
let motionTime = 0;
let lastFrame = performance.now();
let message = '';

function el(tag: string, className: string): HTMLDivElement {
	const node = document.createElement(tag) as HTMLDivElement;
	node.className = className;
	return node;
}

function parseHome(args: string[]): NetPlace | undefined {
	const at = args.indexOf('--home');
	if (at < 0) return undefined;
	const [lat, lon] = (args[at + 1] ?? '').split(',').map(Number);
	if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
		tubeless.exit(2, 'usage: tubeless exec netmap [--home LAT,LON]\n');
		return undefined;
	}
	return { lat, lon, city: 'home' };
}

// toRings flattens land polygons to rings of [lon, lat].
function toRings(collection: GeoJSON.FeatureCollection | GeoJSON.Feature): Ring[] {
	const features = 'features' in collection ? collection.features : [collection];
	return features.flatMap((f) => {
		const g = f.geometry;
		if (g.type === 'Polygon') return g.coordinates as Ring[];
		if (g.type === 'MultiPolygon') return g.coordinates.flat() as Ring[];
		return [];
	});
}

// Projection: the map is a plane, lon -180..180 to x -1..1, with north
// away from the viewer. It turns a little around its center (sway) and
// tilts back, with perspective.

function color(index: number): string {
	return tubeless.theme.palette[index] ?? tubeless.theme.fg;
}

function planeX(lon: number): number {
	return lon / 180;
}

function planeY(lat: number): number {
	const mid = (latTop + latBottom) / 2;
	return (lat - mid) / 180;
}

function sway(): number {
	return Math.sin((motionTime / swayPeriod) * 2 * Math.PI) * swayAngle;
}

// view fits the projected map into the pane, left of the list, with
// room above it for the arcs. It is computed once per frame.
let view = { scale: 1, x: 0, y: 0 };

function project(lon: number, lat: number, height = 0): Point {
	const p = projectRaw(lon, lat, height);
	return { x: view.x + p.x * view.scale, y: view.y - p.y * view.scale, depth: p.depth };
}

function projectRaw(lon: number, lat: number, height: number): Point {
	const a = sway();
	const x0 = planeX(lon);
	const y0 = planeY(lat);
	const x = x0 * Math.cos(a) - y0 * Math.sin(a);
	const y = x0 * Math.sin(a) + y0 * Math.cos(a);
	const up = y * Math.cos(tilt) + height * Math.sin(tilt);
	const depth = y * Math.sin(tilt) - height * Math.cos(tilt);
	const scale = camera / (camera + depth);
	return { x: x * scale, y: up * scale, depth };
}

function fitView() {
	const corners = [[-180, latTop], [180, latTop], [180, latBottom], [-180, latBottom]]
		.map(([lon, lat]) => projectRaw(lon, lat, 0));
	const left = Math.min(...corners.map((c) => c.x));
	const right = Math.max(...corners.map((c) => c.x));
	const top = Math.max(...corners.map((c) => c.y)) + arcRoom;
	const bottom = Math.min(...corners.map((c) => c.y));
	const width = canvas.width - listWidth() - 2 * margin();
	const height = canvas.height - statusHeight() - 2 * margin();
	const scale = Math.min(width / (right - left), height / (top - bottom));
	view = {
		scale,
		x: margin() + width / 2 - ((left + right) / 2) * scale,
		y: margin() + height / 2 + ((top + bottom) / 2) * scale,
	};
}

function margin(): number {
	return (tubeless.theme.cell.height || 20) * devicePixelRatio;
}

function statusHeight(): number {
	return status.offsetHeight * devicePixelRatio;
}

function listWidth(): number {
	return list.offsetWidth * devicePixelRatio;
}

// Drawing

function frame(now: number) {
	const step = now - lastFrame;
	lastFrame = now;
	if (!isPaused) motionTime += step;
	ctx.setTransform(1, 0, 0, 1, 0, 0);
	ctx.clearRect(0, 0, canvas.width, canvas.height);
	fitView();
	drawMap();
	fadeHosts(step);
	drawArcs();
	requestAnimationFrame(frame);
}

function drawMap() {
	ctx.save();
	clipToMap();
	drawGraticule();
	ctx.beginPath();
	landRings.forEach((ring) => traceRing(ring, true));
	ctx.fillStyle = withAlpha(tubeless.theme.fg, 0.1);
	ctx.fill('evenodd');
	ctx.strokeStyle = withAlpha(tubeless.theme.fg, 0.45);
	ctx.lineWidth = devicePixelRatio;
	ctx.stroke();
	ctx.beginPath();
	borderLines.forEach((line) => traceRing(line, false));
	ctx.strokeStyle = withAlpha(tubeless.theme.fg, 0.18);
	ctx.stroke();
	ctx.restore();
}

// clipToMap keeps rings that wrap around the date line on the map.
function clipToMap() {
	const corners = [[-180, latTop], [180, latTop], [180, latBottom], [-180, latBottom]];
	ctx.beginPath();
	corners.forEach(([lon, lat], i) => {
		const p = project(lon, lat);
		if (i === 0) ctx.moveTo(p.x, p.y);
		else ctx.lineTo(p.x, p.y);
	});
	ctx.closePath();
	ctx.fillStyle = withAlpha(tubeless.theme.fg, 0.03);
	ctx.fill();
	ctx.clip();
}

function drawGraticule() {
	ctx.beginPath();
	for (let lon = -180; lon <= 180; lon += 30) {
		traceRing([[lon, latBottom], [lon, latTop]], false, 12);
	}
	for (let lat = -30; lat <= 60; lat += 30) {
		traceRing([[-180, lat], [180, lat]], false, 24);
	}
	ctx.strokeStyle = withAlpha(tubeless.theme.fg, 0.07);
	ctx.lineWidth = devicePixelRatio;
	ctx.stroke();
}

// traceRing adds a ring to the path. A ring that jumps across the date
// line continues past the map edge; the clip cuts it.
function traceRing(ring: Ring, isClosed: boolean, steps = 1) {
	let lastLon = ring[0][0];
	let shift = 0;
	ring.forEach(([lon, lat], i) => {
		if (Math.abs(lon - lastLon) > 180) shift += lon < lastLon ? 360 : -360;
		lastLon = lon;
		const segment = i === 0 ? [[lon, lat]] : interpolate(ring[i - 1], [lon, lat], steps);
		segment.forEach(([x, y], j) => {
			const p = project(x + shift, y);
			if (i === 0 && j === 0) ctx.moveTo(p.x, p.y);
			else ctx.lineTo(p.x, p.y);
		});
	});
	if (isClosed) ctx.closePath();
}

function interpolate(from: number[], to: number[], steps: number): number[][] {
	if (steps <= 1) return [to];
	return Array.from({ length: steps }, (_, k) => {
		const t = (k + 1) / steps;
		return [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t];
	});
}

function withAlpha(hex: string, alpha: number): string {
	const n = parseInt(hex.slice(1, 7), 16);
	return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

// Arcs

function hostColor(host: Host): string {
	return host.direction === 'out' ? color(6) : color(3);
}

function drawArcs() {
	const origin = home ?? snapshot?.home;
	if (!origin) return;
	const shown = visibleHosts();
	shown.forEach((host, i) => drawArc(origin, host, i === selected));
	drawDot(origin, tubeless.theme.fg, 1, 1.6);
}

function arcPoints(from: NetPlace, to: NetPlace): Point[] {
	const distance = Math.hypot(planeX(to.lon) - planeX(from.lon), planeY(to.lat) - planeY(from.lat));
	const lift = 0.04 + distance * 0.22;
	return Array.from({ length: arcSteps + 1 }, (_, k) => {
		const t = k / arcSteps;
		const lon = from.lon + (to.lon - from.lon) * t;
		const lat = from.lat + (to.lat - from.lat) * t;
		return project(lon, lat, Math.sin(Math.PI * t) * lift);
	});
}

function drawArc(origin: NetPlace, host: Host, isSelected: boolean) {
	if (!host.place) return;
	const points = arcPoints(origin, host.place);
	const tint = hostColor(host);
	const width = (isSelected ? 2.2 : 1.2) * devicePixelRatio;
	ctx.save();
	ctx.globalAlpha = host.alpha * (isSelected ? 1 : 0.75);
	strokeShadow(points, width);
	strokeDashes(points, host, tint, width);
	drawArrowHead(points, host, tint, width);
	ctx.restore();
	drawDot(host.place, tint, host.alpha, isSelected ? 1.8 : 1.2);
	if (isSelected) drawLabel(host, points[points.length - 1]);
}

// strokeShadow draws the arc's shadow on the map: the line under it.
function strokeShadow(points: Point[], width: number) {
	const first = points[0];
	const last = points[points.length - 1];
	ctx.beginPath();
	ctx.moveTo(first.x, first.y);
	ctx.lineTo(last.x, last.y);
	ctx.strokeStyle = withAlpha(tubeless.theme.fg, 0.08);
	ctx.lineWidth = width;
	ctx.setLineDash([]);
	ctx.stroke();
}

// strokeDashes moves the dashes away from home for outgoing hosts and
// toward home for incoming ones.
function strokeDashes(points: Point[], host: Host, tint: string, width: number) {
	ctx.beginPath();
	points.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
	const speed = motionTime * 0.03 * devicePixelRatio;
	ctx.setLineDash(dash.map((d) => d * devicePixelRatio));
	ctx.lineDashOffset = host.direction === 'out' ? -speed : speed;
	ctx.strokeStyle = tint;
	ctx.lineWidth = width;
	ctx.shadowColor = tint;
	ctx.shadowBlur = 6 * devicePixelRatio;
	ctx.stroke();
}

// drawArrowHead points at the end the connection goes to.
function drawArrowHead(points: Point[], host: Host, tint: string, width: number) {
	const isOut = host.direction === 'out';
	const tip = isOut ? points[points.length - 2] : points[2];
	const back = isOut ? points[points.length - 5] : points[5];
	const angle = Math.atan2(tip.y - back.y, tip.x - back.x);
	const size = 4 * width;
	ctx.setLineDash([]);
	ctx.beginPath();
	ctx.moveTo(tip.x, tip.y);
	ctx.lineTo(tip.x - size * Math.cos(angle - 0.45), tip.y - size * Math.sin(angle - 0.45));
	ctx.lineTo(tip.x - size * Math.cos(angle + 0.45), tip.y - size * Math.sin(angle + 0.45));
	ctx.closePath();
	ctx.fillStyle = tint;
	ctx.fill();
}

function drawDot(place: NetPlace, tint: string, alpha: number, size: number) {
	const p = project(place.lon, place.lat);
	const pulse = 1 + 0.35 * Math.sin(motionTime / 300 + place.lon);
	ctx.save();
	ctx.globalAlpha = alpha;
	ctx.beginPath();
	ctx.arc(p.x, p.y, size * pulse * 2 * devicePixelRatio, 0, 2 * Math.PI);
	ctx.fillStyle = tint;
	ctx.shadowColor = tint;
	ctx.shadowBlur = 8 * devicePixelRatio;
	ctx.fill();
	ctx.restore();
}

function drawLabel(host: Host, at: Point) {
	const size = (tubeless.theme.font.size || 14) * devicePixelRatio;
	ctx.font = `${size}px ${tubeless.theme.font.family}`;
	ctx.fillStyle = tubeless.theme.fg;
	ctx.fillText(`${host.ip}  ${placeName(host.place)}`, at.x + size * 0.8, at.y - size * 0.6);
}

// Hosts

function groupHosts(conns: NetConn[]) {
	const byIp = new Map<string, NetConn[]>();
	conns.forEach((c) => byIp.set(c.remoteIp, [...(byIp.get(c.remoteIp) ?? []), c]));
	hosts.forEach((host) => (host.isGone = !byIp.has(host.ip)));
	byIp.forEach((list, ip) => {
		const host = hosts.get(ip) ?? newHost(ip);
		host.conns = list;
		host.place = list.find((c) => c.place)?.place ?? host.place;
		host.direction = list.some((c) => c.direction === 'in') ? 'in' : 'out';
		host.isGone = false;
	});
}

function newHost(ip: string): Host {
	const host: Host = { ip, conns: [], direction: 'out', alpha: 0, isGone: false };
	hosts.set(ip, host);
	return host;
}

// fadeHosts fades new hosts in and closed ones out, then drops them.
function fadeHosts(step: number) {
	const delta = step / 600;
	hosts.forEach((host, ip) => {
		host.alpha = Math.min(Math.max(host.alpha + (host.isGone ? -delta : delta), 0), 1);
		if (host.isGone && host.alpha === 0) hosts.delete(ip);
	});
}

function visibleHosts(): Host[] {
	return [...hosts.values()]
		.filter((h) => filter === 'all' || h.direction === filter)
		.sort((a, b) => b.conns.length - a.conns.length || a.ip.localeCompare(b.ip));
}

function placeName(place?: NetPlace): string {
	if (!place) return 'unknown place';
	return [place.city, place.countryCode].filter(Boolean).join(', ');
}

// The list and the status line

function renderList() {
	const shown = visibleHosts();
	selected = Math.min(selected, Math.max(shown.length - 1, 0));
	list.replaceChildren(...shown.map((host, i) => hostRow(host, i === selected)));
	list.querySelector('.selected')?.scrollIntoView({ block: 'nearest' });
}

function hostRow(host: Host, isSelected: boolean): HTMLElement {
	const row = el('div', `row ${host.direction}`);
	row.classList.toggle('selected', isSelected);
	row.classList.toggle('gone', host.isGone);
	const arrow = host.direction === 'out' ? '↑' : '↓';
	const ports = [...new Set(host.conns.map((c) => c.remotePort))].slice(0, 3).join(',');
	const processes = [...new Set(host.conns.map((c) => c.process).filter(Boolean))].join(',');
	row.append(span('arrow', arrow), span('ip', host.ip), span('port', `:${ports}`));
	row.append(span('place', placeName(host.place)), span('process', processes));
	if (host.conns.length > 1) row.append(span('count', `×${host.conns.length}`));
	return row;
}

function span(className: string, text: string): HTMLSpanElement {
	const node = document.createElement('span');
	node.className = className;
	node.textContent = text;
	return node;
}

function formatRate(bytes: number): string {
	const units = ['B/s', 'kB/s', 'MB/s', 'GB/s'];
	let value = bytes;
	let unit = 0;
	while (value >= 1000 && unit < units.length - 1) {
		value /= 1000;
		unit++;
	}
	return `${value.toFixed(value < 10 && unit > 0 ? 1 : 0)} ${units[unit]}`;
}

function geoText(geo: NetSnapshot['geo']): string {
	switch (geo.state) {
	case 'downloading':
		return `downloading places ${Math.round((geo.progress ?? 0) * 100)}%`;
	case 'error':
		return `no places: ${geo.error}`;
	default:
		return '';
	}
}

function updateStatus() {
	if (!snapshot) return;
	const where = home ?? snapshot.home;
	const parts = [
		` netmap  ${visibleHosts().length} hosts  ${snapshot.conns.length} conns`,
		`↓ ${formatRate(snapshot.rxRate)}  ↑ ${formatRate(snapshot.txRate)}`,
		`from ${where?.city ?? 'unknown (use --home)'}`,
		filter === 'all' ? '' : `only ${filter}`,
		isPaused ? 'paused' : '',
		geoText(snapshot.geo) || message,
		snapshot.attribution,
	];
	status.textContent = parts.filter(Boolean).join('  │  ');
}

// textView is what agents and other pane readers get.
function textView(): string {
	const rows = visibleHosts().map((h) => {
		const dir = h.direction === 'out' ? 'out' : 'in ';
		const ports = h.conns.map((c) => `${c.proto}/${c.remotePort}`).join(' ');
		const processes = [...new Set(h.conns.map((c) => c.process).filter(Boolean))].join(',');
		return `${dir} ${h.ip} ${placeName(h.place)} ${ports} ${processes}`.trim();
	});
	return [status.textContent ?? '', ...rows].join('\n');
}

async function poll() {
	try {
		snapshot = await tubeless.net();
		message = '';
		groupHosts(snapshot.conns);
	} catch (err) {
		console.error('netmap:', err);
		message = `cannot list connections: ${err instanceof Error ? err.message : err}`;
	}
	renderList();
	updateStatus();
	tubeless.setText(textView());
}

const keys: Record<string, () => void> = {
	j: () => (selected = Math.min(selected + 1, visibleHosts().length - 1)),
	k: () => (selected = Math.max(selected - 1, 0)),
	ArrowDown: () => (selected = Math.min(selected + 1, visibleHosts().length - 1)),
	ArrowUp: () => (selected = Math.max(selected - 1, 0)),
	g: () => (selected = 0),
	G: () => (selected = visibleHosts().length - 1),
	f: () => (filter = filter === 'all' ? 'out' : filter === 'out' ? 'in' : 'all'),
	p: () => (isPaused = !isPaused),
	q: () => tubeless.exit(0, ''),
};

addEventListener('keydown', (e) => {
	if (e.ctrlKey || e.metaKey || e.altKey) return;
	const action = keys[e.key];
	if (!action) return;
	e.preventDefault();
	action();
	renderList();
	updateStatus();
});

poll();
setInterval(poll, pollEvery);
requestAnimationFrame(frame);
