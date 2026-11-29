// netmap: the network connections of this computer on a world map.
//
//   tubeless exec netmap [--home LAT,LON]
//
// Each remote host is an arc from here to its place, with dashes that
// move in the direction of the connection: out from here, or in to a
// port that listens here. The map faces you, flat like a page. Hosts
// with no place (LAN, or not in the database) sit in a ring around
// home. Places come from the DB-IP City Lite database; the first run
// downloads it (about 60 MB). Home is the place of the time zone,
// or --home. The view zooms to fit home and all shown hosts, and
// eases to a new fit when hosts come or go.
//
// The map is drawn once per size or theme into its own layer; a frame
// copies that layer and draws only the arcs, at most 30 times a second.
//
// Keys: j/k select a host (its label shows), g/G first/last, f all/out/in,
// z fit hosts/full world, p pause the motion, q quit.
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
	// arc is the arc's points on screen, for the view in arcKey.
	arc: Point[];
	arcKey: string;
}

type Pen = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

interface Point {
	x: number;
	y: number;
}

// Bounds is a box on the plane, y up.
interface Bounds {
	left: number;
	right: number;
	top: number;
	bottom: number;
}

const pollEvery = 1000;
const latTop = 84;
const latBottom = -58;
const arcSteps = 32;
const frameEvery = 1000 / 30;
// Hosts with no place sit this many degrees around home.
const ringRadius = 7;
const dash = [6, 6];
// arcRoom is the height above the map the highest arc may reach.
const arcRoom = 0.08;
// A fit is at least minSpan wide and high (about 36 degrees), with
// zoomPad of its size added on each side.
const minSpan = 0.2;
const zoomPad = 0.12;
// zoomEase is the time in ms the view takes to go most of the way
// to a new fit.
const zoomEase = 250;

const canvas = tubeless.canvas;
const ctx = canvas.getContext('2d')!;
const status = el('div', 'status');
document.body.append(status);

const topology = world as unknown as Topology<{ countries: GeometryCollection; land: GeometryCollection }>;
const landRings = toRings(feature(topology, topology.objects.land));
const borderLines = mesh(topology, topology.objects.countries, (a, b) => a !== b).coordinates as Ring[];

const hosts = new Map<string, Host>();
let snapshot: NetSnapshot | undefined;
const home = parseHome(tubeless.args);
let filter: Filter = 'all';
let selected = 0;
let isPaused = false;
let isWorldView = false;
let shownBounds: Bounds | undefined;
let motionTime = 0;
let lastFrame = performance.now();
const mapLayer = new OffscreenCanvas(1, 1);
const mapPen = mapLayer.getContext('2d')!;
let mapKey = '';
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

// Projection: equirectangular, lon -180..180 to x -1..1, north up. An
// arc's height lifts it up on the page.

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

// view fits the map into the pane, with room above it for the arcs.
let view = { scale: 1, x: 0, y: 0 };

function project(lon: number, lat: number, height = 0): Point {
	return { x: view.x + planeX(lon) * view.scale, y: view.y - (planeY(lat) + height) * view.scale };
}

// mapBounds is the map itself; worldBounds adds the room for arcs.
function mapBounds(): Bounds {
	return { left: planeX(-180), right: planeX(180), top: planeY(latTop), bottom: planeY(latBottom) };
}

function worldBounds(): Bounds {
	return { ...mapBounds(), top: planeY(latTop) + arcRoom };
}

// fitView fits the box into the pane. The pane shows more than the box
// on one axis; the view moves so that this extra is map, not a gap.
function fitView(bounds: Bounds) {
	const width = canvas.width - 2 * margin();
	const height = canvas.height - statusHeight() - 2 * margin();
	const scale = Math.min(width / (bounds.right - bounds.left), height / (bounds.top - bounds.bottom));
	const map = mapBounds();
	const middleX = keepOnMap((bounds.left + bounds.right) / 2, width / scale / 2, map.left, map.right);
	const middleY = keepOnMap((bounds.top + bounds.bottom) / 2, height / scale / 2, map.bottom, map.top);
	view = { scale, x: margin() + width / 2 - middleX * scale, y: margin() + height / 2 + middleY * scale };
}

// keepOnMap moves the middle of a shown span of size 2 * half so that
// the span stays on the map; a span larger than the map is centered.
function keepOnMap(middle: number, half: number, low: number, high: number): number {
	if (2 * half >= high - low) return (low + high) / 2;
	return Math.min(Math.max(middle, low + half), high - half);
}

// Zoom

// targetBounds fits home, every shown host and the tops of their arcs.
function targetBounds(): Bounds {
	const from = origin();
	if (isWorldView || !from) return worldBounds();
	const points = visibleHosts().flatMap((host) => arcExtent(from, spot(host, from)));
	points.push({ x: planeX(from.lon), y: planeY(from.lat) });
	const xs = points.map((p) => p.x);
	const ys = points.map((p) => p.y);
	const [left, right] = widen(Math.min(...xs), Math.max(...xs));
	const [bottom, top] = widen(Math.min(...ys), Math.max(...ys));
	return clampToWorld({ left, right, top, bottom });
}

// arcExtent is the end and the top of an arc, on the plane.
function arcExtent(from: NetPlace, to: NetPlace): Point[] {
	const end = { x: planeX(to.lon), y: planeY(to.lat) };
	const middle = { x: (planeX(from.lon) + end.x) / 2, y: (planeY(from.lat) + end.y) / 2 };
	return [end, { x: middle.x, y: middle.y + arcLift(from, to) }];
}

function widen(low: number, high: number): [number, number] {
	const half = Math.max((high - low) * (1 + 2 * zoomPad), minSpan) / 2;
	const middle = (low + high) / 2;
	return [middle - half, middle + half];
}

// clampToWorld moves a box back onto the world, and cuts it to the
// world where it is larger.
function clampToWorld(b: Bounds): Bounds {
	const w = worldBounds();
	const dx = Math.max(w.left - b.left, 0) - Math.max(b.right - w.right, 0);
	const dy = Math.max(w.bottom - b.bottom, 0) - Math.max(b.top - w.top, 0);
	return {
		left: Math.max(b.left + dx, w.left),
		right: Math.min(b.right + dx, w.right),
		top: Math.min(b.top + dy, w.top),
		bottom: Math.max(b.bottom + dy, w.bottom),
	};
}

// easeBounds moves the shown box toward the target, and snaps to it
// when close, so the view (and the map layer) stops changing.
function easeBounds(step: number): Bounds {
	const target = targetBounds();
	const from = shownBounds ?? target;
	const t = 1 - Math.exp(-step / zoomEase);
	const mix = (k: keyof Bounds) => from[k] + (target[k] - from[k]) * t;
	const next = { left: mix('left'), right: mix('right'), top: mix('top'), bottom: mix('bottom') };
	const isClose = (Object.keys(next) as (keyof Bounds)[]).every((k) => Math.abs(next[k] - target[k]) < 1e-4);
	shownBounds = isClose ? target : next;
	return shownBounds;
}

function viewKey(): string {
	return `${canvas.width}x${canvas.height}:${view.scale}:${view.x}:${view.y}`;
}

function margin(): number {
	return (tubeless.theme.cell.height || 20) * devicePixelRatio;
}

function statusHeight(): number {
	return status.offsetHeight * devicePixelRatio;
}

// Frames

function frame(now: number) {
	requestAnimationFrame(frame);
	const step = now - lastFrame;
	if (step < frameEvery) return;
	lastFrame = now;
	if (!isPaused) motionTime += step;
	fitView(easeBounds(step));
	ctx.setTransform(1, 0, 0, 1, 0, 0);
	ctx.clearRect(0, 0, canvas.width, canvas.height);
	ctx.drawImage(currentMapLayer(), 0, 0);
	fadeHosts(step);
	drawArcs();
}

// currentMapLayer draws the map again only when the pane size, the
// view or the theme changed. The layer is one canvas for the applet's
// life: a new canvas per zoom frame filled the memory faster than the
// garbage collector freed it.
function currentMapLayer(): OffscreenCanvas {
	const key = `${viewKey()}:${tubeless.theme.fg}`;
	if (key === mapKey) return mapLayer;
	mapKey = key;
	fitLayer();
	drawMap(mapPen);
	return mapLayer;
}

// fitLayer sizes the layer to the pane, and clears it.
function fitLayer() {
	if (mapLayer.width !== canvas.width || mapLayer.height !== canvas.height) {
		mapLayer.width = canvas.width;
		mapLayer.height = canvas.height;
		return;
	}
	mapPen.setTransform(1, 0, 0, 1, 0, 0);
	mapPen.clearRect(0, 0, mapLayer.width, mapLayer.height);
}

function drawMap(pen: Pen) {
	pen.save();
	clipToMap(pen);
	drawGraticule(pen);
	pen.beginPath();
	landRings.forEach((ring) => traceRing(pen, ring, true));
	pen.fillStyle = withAlpha(tubeless.theme.fg, 0.1);
	pen.fill('evenodd');
	pen.strokeStyle = withAlpha(tubeless.theme.fg, 0.45);
	pen.lineWidth = devicePixelRatio;
	pen.stroke();
	pen.beginPath();
	borderLines.forEach((line) => traceRing(pen, line, false));
	pen.strokeStyle = withAlpha(tubeless.theme.fg, 0.18);
	pen.stroke();
	pen.restore();
}

// clipToMap keeps rings that wrap around the date line on the map.
function clipToMap(pen: Pen) {
	const a = project(-180, latTop);
	const b = project(180, latBottom);
	pen.beginPath();
	pen.rect(a.x, a.y, b.x - a.x, b.y - a.y);
	pen.fillStyle = withAlpha(tubeless.theme.fg, 0.03);
	pen.fill();
	pen.clip();
}

function drawGraticule(pen: Pen) {
	pen.beginPath();
	for (let lon = -180; lon <= 180; lon += 30) traceRing(pen, [[lon, latBottom], [lon, latTop]], false);
	for (let lat = -30; lat <= 60; lat += 30) traceRing(pen, [[-180, lat], [180, lat]], false);
	pen.strokeStyle = withAlpha(tubeless.theme.fg, 0.07);
	pen.lineWidth = devicePixelRatio;
	pen.stroke();
}

// traceRing adds a ring to the path. A ring that jumps across the date
// line continues past the map edge; the clip cuts it.
function traceRing(pen: Pen, ring: Ring, isClosed: boolean) {
	let lastLon = ring[0][0];
	let shift = 0;
	ring.forEach(([lon, lat], i) => {
		if (Math.abs(lon - lastLon) > 180) shift += lon < lastLon ? 360 : -360;
		lastLon = lon;
		const p = project(lon + shift, lat);
		if (i === 0) pen.moveTo(p.x, p.y);
		else pen.lineTo(p.x, p.y);
	});
	if (isClosed) pen.closePath();
}

function withAlpha(hex: string, alpha: number): string {
	const n = parseInt(hex.slice(1, 7), 16);
	return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

// Arcs

function hostColor(host: Host): string {
	return host.direction === 'out' ? color(6) : color(3);
}

function origin(): NetPlace | undefined {
	return home ?? snapshot?.home;
}

function drawArcs() {
	const from = origin();
	if (!from) return;
	const shown = visibleHosts();
	shown.forEach((host, i) => drawArc(from, host, i === selected));
	drawDot(from, tubeless.theme.fg, 1, 1.6);
	drawLabels(shown);
}

// spot is where a host shows: its place, or a point in the ring
// around home, the same for the same address at every frame.
function spot(host: Host, from: NetPlace): NetPlace {
	if (host.place) return host.place;
	const angle = (hashOf(host.ip) % 360) * (Math.PI / 180);
	return {
		lat: from.lat + Math.sin(angle) * ringRadius * 0.6,
		lon: from.lon + Math.cos(angle) * ringRadius,
	};
}

function hashOf(text: string): number {
	let hash = 0;
	for (const ch of text) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
	return hash;
}

// isLocalAddress reports private, shared (CGNAT), link-local and
// unique-local addresses, which have no place in the database.
function isLocalAddress(ip: string): boolean {
	return /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|f[cd]|fe[89ab])/i.test(ip);
}

// arcOf is the host's arc on screen. It is computed again only when the
// view or the host's place changed.
function arcOf(host: Host, from: NetPlace): Point[] {
	const to = spot(host, from);
	const key = `${viewKey()}:${from.lat},${from.lon}:${to.lat},${to.lon}`;
	if (host.arcKey === key) return host.arc;
	const lift = arcLift(from, to);
	host.arc = Array.from({ length: arcSteps + 1 }, (_, k) => {
		const t = k / arcSteps;
		const lon = from.lon + (to.lon - from.lon) * t;
		const lat = from.lat + (to.lat - from.lat) * t;
		return project(lon, lat, Math.sin(Math.PI * t) * lift);
	});
	host.arcKey = key;
	return host.arc;
}

function arcLift(from: NetPlace, to: NetPlace): number {
	const distance = Math.hypot(planeX(to.lon) - planeX(from.lon), planeY(to.lat) - planeY(from.lat));
	return 0.01 + distance * 0.12;
}

function drawArc(from: NetPlace, host: Host, isSelected: boolean) {
	const points = arcOf(host, from);
	const tint = hostColor(host);
	const width = (isSelected ? 2.2 : 1.2) * devicePixelRatio;
	ctx.save();
	ctx.globalAlpha = host.alpha * (isSelected ? 1 : 0.8);
	tracePoints(points);
	ctx.setLineDash([]);
	ctx.strokeStyle = withAlpha(tint, 0.15);
	ctx.lineWidth = width * 4;
	ctx.stroke();
	strokeDashes(host, tint, width);
	drawArrowHead(points, host, tint, width);
	ctx.restore();
	drawDot(spot(host, from), tint, host.alpha, isSelected ? 1.8 : 1.2);
}

function tracePoints(points: Point[]) {
	ctx.beginPath();
	points.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
}

// strokeDashes strokes the path traced last. The dashes move away from
// home for outgoing hosts and toward home for incoming ones.
function strokeDashes(host: Host, tint: string, width: number) {
	const speed = motionTime * 0.03 * devicePixelRatio;
	ctx.setLineDash(dash.map((d) => d * devicePixelRatio));
	ctx.lineDashOffset = host.direction === 'out' ? -speed : speed;
	ctx.strokeStyle = tint;
	ctx.lineWidth = width;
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

// drawDot draws a point with a soft halo: a wide faint circle under a
// small bright one (cheaper than a canvas shadow).
function drawDot(place: NetPlace, tint: string, alpha: number, size: number) {
	const p = project(place.lon, place.lat);
	const radius = size * 2 * devicePixelRatio;
	const pulse = 1 + 0.5 * Math.sin(motionTime / 300 + place.lon);
	ctx.save();
	ctx.fillStyle = tint;
	ctx.globalAlpha = alpha * 0.25;
	ctx.beginPath();
	ctx.arc(p.x, p.y, radius * 2 * pulse, 0, 2 * Math.PI);
	ctx.fill();
	ctx.globalAlpha = alpha;
	ctx.beginPath();
	ctx.arc(p.x, p.y, radius, 0, 2 * Math.PI);
	ctx.fill();
	ctx.restore();
}

// Labels: one per spot, with the number of connections there. The
// selected host's label shows its address and comes first, so it is
// never hidden; a label that would cover one already drawn is left out.

interface Label {
	text: string;
	at: Point;
	isSelected: boolean;
}

function drawLabels(shown: Host[]) {
	const from = origin();
	if (!from) return;
	const size = (tubeless.theme.font.size || 14) * devicePixelRatio * 0.85;
	ctx.font = `${size}px ${tubeless.theme.font.family}`;
	const taken: DOMRect[] = [];
	labelsOf(shown, from).forEach((label) => drawLabel(label, size, taken));
}

function labelsOf(shown: Host[], from: NetPlace): Label[] {
	const bySpot = new Map<string, { host: Host; count: number; isSelected: boolean }>();
	shown.forEach((host, i) => {
		const at = spot(host, from);
		const key = `${at.lat.toFixed(1)},${at.lon.toFixed(1)}`;
		const entry = bySpot.get(key) ?? { host, count: 0, isSelected: false };
		entry.count += host.conns.length;
		entry.isSelected ||= i === selected;
		if (i === selected) entry.host = host;
		bySpot.set(key, entry);
	});
	return [...bySpot.values()]
		.map(({ host, count, isSelected }) => ({
			text: labelText(host, count, isSelected),
			at: project(spot(host, from).lon, spot(host, from).lat),
			isSelected,
		}))
		.sort((a, b) => Number(b.isSelected) - Number(a.isSelected));
}

function labelText(host: Host, count: number, isSelected: boolean): string {
	const where = hostPlaceName(host);
	const times = count > 1 ? ` \u00d7${count}` : '';
	return isSelected ? `${host.ip}  ${where}${times}` : `${where}${times}`;
}

function drawLabel(label: Label, size: number, taken: DOMRect[]) {
	const width = ctx.measureText(label.text).width;
	const isRoomRight = label.at.x + size + width < canvas.width;
	const x = isRoomRight ? label.at.x + size : label.at.x - size - width;
	const box = new DOMRect(x, label.at.y - size * 1.6, width, size * 1.2);
	if (!label.isSelected && taken.some((t) => overlaps(t, box))) return;
	taken.push(box);
	ctx.globalAlpha = label.isSelected ? 1 : 0.65;
	ctx.fillStyle = tubeless.theme.fg;
	ctx.fillText(label.text, x, label.at.y - size * 0.6);
	ctx.globalAlpha = 1;
}

function overlaps(a: DOMRect, b: DOMRect): boolean {
	return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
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
	const host: Host = { ip, conns: [], direction: 'out', alpha: 0, isGone: false, arc: [], arcKey: '' };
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

// hostPlaceName names where a host is, also when it has no place.
function hostPlaceName(host: Host): string {
	if (host.place) return placeName(host.place);
	return isLocalAddress(host.ip) ? 'LAN' : 'unknown place';
}

function placeName(place?: NetPlace): string {
	if (!place) return 'unknown place';
	return [place.city, place.countryCode].filter(Boolean).join(', ');
}

// The status line

function clampSelection() {
	selected = Math.min(selected, Math.max(visibleHosts().length - 1, 0));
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
		isWorldView ? 'world' : '',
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
		return `${dir} ${h.ip} ${hostPlaceName(h)} ${ports} ${processes}`.trim();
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
	clampSelection();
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
	z: () => (isWorldView = !isWorldView),
	q: () => tubeless.exit(0, ''),
};

addEventListener('keydown', (e) => {
	if (e.ctrlKey || e.metaKey || e.altKey) return;
	const action = keys[e.key];
	if (!action) return;
	e.preventDefault();
	action();
	clampSelection();
	updateStatus();
});

poll();
setInterval(poll, pollEvery);
requestAnimationFrame(frame);
