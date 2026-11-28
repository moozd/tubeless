// pptx: a PowerPoint reader in a tubeless pane.
//
//   tubeless exec pptx <deck.pptx> [--slide N]
//
// Slides show one under the other, each scaled to fit the pane, in
// the terminal's font and colors. Text, images, groups and tables
// show; charts and diagrams show as a labelled box. The deck's own
// colors and fonts are dropped. Legacy .ppt files are not supported.
//
// Keys: j/k scroll, d/u half page, space/b full page, ]/[ next/
// previous slide, g/G first/last slide, / find, n/N next/previous,
// q quit (prints file:slide).
import { unzipSync } from 'fflate';
import './style.css';

declare global {
	interface Window {
		// Chromium's own find in page; not in the DOM typings.
		find(text: string, caseSensitive?: boolean, backwards?: boolean, wrap?: boolean): boolean;
	}
}

interface Options {
	file: string;
	slide: number;
}

interface Rel {
	target: string;
	type: string;
}

// Part is one XML file of the deck with its relationships.
interface Part {
	path: string;
	doc: Document;
	rels: Map<string, Rel>;
}

// Slide is a slide with the layout and master it inherits from.
interface Slide {
	part: Part;
	layout?: Part;
	master?: Part;
}

interface Box {
	x: number;
	y: number;
	w: number;
	h: number;
}

// Transform maps child coordinates of a group to slide coordinates.
interface Transform {
	dx: number;
	dy: number;
	sx: number;
	sy: number;
}

// TextStyle is what a text body inherits: the default font size in
// points, the autofit scale for all sizes, and whether its
// paragraphs have bullets by default.
interface TextStyle {
	size: number;
	scale: number;
	isBulleted: boolean;
}

type Archive = Record<string, Uint8Array>;

const relNs = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const emuPerPoint = 12700;
const slideGap = 8;
const identity: Transform = { dx: 0, dy: 0, sx: 1, sy: 1 };

// oleMagic starts a legacy binary Office file (.doc, .ppt, .xls).
const oleMagic = [0xd0, 0xcf, 0x11, 0xe0];

// An <img> decodes a blob by sniffing, except SVG: that needs its type.
const imageTypes: Record<string, string> = {
	svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
	gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', tif: 'image/tiff',
};

function parseArgs(args: string[]): Options {
	const opts: Options = { file: '', slide: 1 };
	for (let i = 0; i < args.length; i++) {
		switch (args[i]) {
		case '--slide':
			opts.slide = Number(args[++i]) || 1;
			break;
		default:
			opts.file = args[i];
		}
	}
	return opts;
}

const opts = parseArgs(tubeless.args);
const scroller = el('div', 'scroller');
const status = el('div', 'status');
const finder = document.createElement('input');
finder.className = 'finder';
document.body.append(scroller, status);

let archive: Archive = {};
let slideSize = { w: 960, h: 540 };
let frames: HTMLDivElement[] = [];
let query = '';
let message = '';

function el(tag: string, className: string): HTMLDivElement {
	const node = document.createElement(tag) as HTMLDivElement;
	node.className = className;
	return node;
}

function isLegacyOffice(data: Uint8Array): boolean {
	return oleMagic.every((b, i) => data[i] === b);
}

// XML helpers: the deck uses many namespace prefixes, so elements are
// found by their local name.

function child(node: Element | undefined, name: string): Element | undefined {
	return node ? [...node.children].find((c) => c.localName === name) : undefined;
}

function descendant(node: Element | undefined, name: string): Element | undefined {
	return node?.getElementsByTagNameNS('*', name)[0];
}

function emuAttr(node: Element | undefined, name: string): number {
	return Number(node?.getAttribute(name) ?? 0) / emuPerPoint;
}

function dirname(path: string): string {
	return path.slice(0, path.lastIndexOf('/') + 1);
}

function resolvePath(base: string, href: string): string {
	const url = new URL(href, `http://deck/${base}`);
	return decodeURIComponent(url.pathname.slice(1));
}

function readXml(path: string): Document {
	const data = archive[path];
	if (!data) throw new Error(`${path} is not in the deck`);
	const doc = new DOMParser().parseFromString(new TextDecoder().decode(data), 'application/xml');
	if (doc.querySelector('parsererror')) throw new Error(`${path} is not valid XML`);
	return doc;
}

function readRels(path: string): Map<string, Rel> {
	const relsPath = `${dirname(path)}_rels/${path.slice(path.lastIndexOf('/') + 1)}.rels`;
	const rels = new Map<string, Rel>();
	if (!archive[relsPath]) return rels;
	for (const rel of readXml(relsPath).getElementsByTagNameNS('*', 'Relationship')) {
		const target = resolvePath(path, rel.getAttribute('Target') ?? '');
		rels.set(rel.getAttribute('Id') ?? '', { target, type: rel.getAttribute('Type') ?? '' });
	}
	return rels;
}

function readPart(path: string): Part {
	return { path, doc: readXml(path), rels: readRels(path) };
}

// relatedPart is the first part the given part links to with a
// relationship type that ends in kind, such as "/slideLayout".
function relatedPart(part: Part | undefined, kind: string): Part | undefined {
	const rel = [...(part?.rels.values() ?? [])].find((r) => r.type.endsWith(kind));
	return rel ? readPart(rel.target) : undefined;
}

// readSlides reads the slide size and the slides in deck order.
function readSlides(): Slide[] {
	const deck = readPart('ppt/presentation.xml');
	const size = descendant(deck.doc.documentElement, 'sldSz');
	slideSize = { w: emuAttr(size, 'cx') || 960, h: emuAttr(size, 'cy') || 540 };
	const ids = [...deck.doc.getElementsByTagNameNS('*', 'sldId')];
	return ids.map((id) => {
		const rel = deck.rels.get(id.getAttributeNS(relNs, 'id') ?? '');
		if (!rel) throw new Error('ppt/presentation.xml names a slide that is not there');
		const part = readPart(rel.target);
		const layout = relatedPart(part, '/slideLayout');
		return { part, layout, master: relatedPart(layout, '/slideMaster') };
	});
}

// Placeholders: a shape that fills a placeholder takes its position
// and text style from the layout, and the layout from the master.

function placeholder(shape: Element): Element | undefined {
	const props = [...shape.children].find((c) => c.localName.startsWith('nv'));
	return child(child(props, 'nvPr'), 'ph');
}

function placeholderType(ph: Element): string {
	const type = ph.getAttribute('type') ?? 'body';
	switch (type) {
	case 'ctrTitle':
		return 'title';
	case 'subTitle':
	case 'obj':
		return 'body';
	default:
		return type;
	}
}

// matchPlaceholder finds the shape in a layout or master that fills
// the same placeholder: by index first, by type second.
function matchPlaceholder(part: Part | undefined, ph: Element): Element | undefined {
	if (!part) return undefined;
	const shapes = [...part.doc.getElementsByTagNameNS('*', 'sp')];
	const idx = ph.getAttribute('idx');
	const byIdx = idx ? shapes.find((s) => placeholder(s)?.getAttribute('idx') === idx) : undefined;
	if (byIdx) return byIdx;
	const type = placeholderType(ph);
	return shapes.find((s) => {
		const other = placeholder(s);
		return other !== undefined && placeholderType(other) === type;
	});
}

// inherited is the shape itself, then the layout and master shapes
// that fill the same placeholder.
function inherited(shape: Element, slide: Slide): Element[] {
	const ph = placeholder(shape);
	if (!ph) return [shape];
	const fromLayout = matchPlaceholder(slide.layout, ph);
	const fromMaster = matchPlaceholder(slide.master, ph);
	return [shape, fromLayout, fromMaster].filter((s): s is Element => s !== undefined);
}

function ownXfrm(shape: Element): Element | undefined {
	return child(shape, 'xfrm') ?? child(child(shape, 'spPr'), 'xfrm');
}

function shapeBox(chain: Element[], t: Transform): Box | undefined {
	const xfrm = chain.map(ownXfrm).find((x) => x !== undefined);
	if (!xfrm) return undefined;
	const off = child(xfrm, 'off');
	const ext = child(xfrm, 'ext');
	return {
		x: t.dx + emuAttr(off, 'x') * t.sx,
		y: t.dy + emuAttr(off, 'y') * t.sy,
		w: emuAttr(ext, 'cx') * t.sx,
		h: emuAttr(ext, 'cy') * t.sy,
	};
}

function place(node: HTMLElement, box: Box): HTMLElement {
	Object.assign(node.style, {
		left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, height: `${box.h}px`,
	});
	return node;
}

// Shapes

function renderTree(tree: Element, slide: Slide, part: Part, t: Transform, isMasterTree: boolean): HTMLElement[] {
	return [...tree.children].flatMap((shape) => {
		if (isMasterTree && placeholder(shape)) return [];
		return renderShape(shape, slide, part, t, isMasterTree);
	});
}

function renderShape(shape: Element, slide: Slide, part: Part, t: Transform, isMasterTree: boolean): HTMLElement[] {
	switch (shape.localName) {
	case 'sp':
		return renderText(shape, slide, t);
	case 'pic':
		return renderPicture(shape, part, t);
	case 'grpSp':
		return renderGroup(shape, slide, part, t, isMasterTree);
	case 'graphicFrame':
		return renderFrame(shape, t);
	default:
		return [];
	}
}

// groupTransform maps the group's child space onto its box.
function groupTransform(group: Element, t: Transform): Transform {
	const xfrm = child(child(group, 'grpSpPr'), 'xfrm');
	if (!xfrm) return t;
	const [off, ext] = [child(xfrm, 'off'), child(xfrm, 'ext')];
	const [chOff, chExt] = [child(xfrm, 'chOff'), child(xfrm, 'chExt')];
	const sx = emuAttr(ext, 'cx') / (emuAttr(chExt, 'cx') || emuAttr(ext, 'cx') || 1);
	const sy = emuAttr(ext, 'cy') / (emuAttr(chExt, 'cy') || emuAttr(ext, 'cy') || 1);
	return {
		dx: t.dx + (emuAttr(off, 'x') - emuAttr(chOff, 'x') * sx) * t.sx,
		dy: t.dy + (emuAttr(off, 'y') - emuAttr(chOff, 'y') * sy) * t.sy,
		sx: sx * t.sx,
		sy: sy * t.sy,
	};
}

function renderGroup(group: Element, slide: Slide, part: Part, t: Transform, isMasterTree: boolean): HTMLElement[] {
	return renderTree(group, slide, part, groupTransform(group, t), isMasterTree);
}

function renderPicture(pic: Element, part: Part, t: Transform): HTMLElement[] {
	const box = shapeBox([pic], t);
	const blip = descendant(child(pic, 'blipFill'), 'blip');
	const rel = part.rels.get(blip?.getAttributeNS(relNs, 'embed') ?? '');
	if (!box || !rel) return [];
	const ext = rel.target.slice(rel.target.lastIndexOf('.') + 1).toLowerCase();
	const data = archive[rel.target];
	if (!data || !imageTypes[ext]) return [labelBox(box, `image: ${rel.target.slice(rel.target.lastIndexOf('/') + 1)}`)];
	const img = document.createElement('img');
	img.className = 'picture';
	img.src = URL.createObjectURL(new Blob([data as Uint8Array<ArrayBuffer>], { type: imageTypes[ext] }));
	return [place(img, box)];
}

function labelBox(box: Box, label: string): HTMLElement {
	const node = el('div', 'unsupported');
	node.textContent = `[${label}]`;
	return place(node, box);
}

// renderFrame draws a table; charts and diagrams get a labelled box.
function renderFrame(frame: Element, t: Transform): HTMLElement[] {
	const box = shapeBox([frame], t);
	if (!box) return [];
	const table = descendant(frame, 'tbl');
	if (!table) return [labelBox(box, frameKind(frame))];
	return [place(newTable(table), box)];
}

function frameKind(frame: Element): string {
	const uri = descendant(frame, 'graphicData')?.getAttribute('uri') ?? '';
	if (uri.endsWith('/chart')) return 'chart';
	if (uri.endsWith('/diagram')) return 'diagram';
	return 'object';
}

function newTable(source: Element): HTMLElement {
	const table = document.createElement('table');
	table.className = 'table';
	for (const row of source.getElementsByTagNameNS('*', 'tr')) {
		const tr = table.insertRow();
		for (const cell of [...row.children].filter((c) => c.localName === 'tc')) {
			const td = tr.insertCell();
			td.append(...paragraphs(child(cell, 'txBody'), { size: 16, scale: 1, isBulleted: false }));
		}
	}
	return table;
}

// Text

function renderText(shape: Element, slide: Slide, t: Transform): HTMLElement[] {
	const chain = inherited(shape, slide);
	const box = shapeBox(chain, t);
	const body = child(shape, 'txBody');
	if (!box || !body?.textContent?.trim()) return [];
	const node = el('div', 'text');
	const ph = placeholder(shape);
	node.classList.toggle('title', ph !== undefined && placeholderType(ph) === 'title');
	node.style.justifyContent = verticalAnchor(chain, ph);
	node.append(...paragraphs(body, textStyle(ph, body)));
	return [place(node, box)];
}

function textStyle(ph: Element | undefined, body: Element): TextStyle {
	const autofit = child(child(body, 'bodyPr'), 'normAutofit');
	const scale = Number(autofit?.getAttribute('fontScale') ?? 100000) / 100000;
	if (!ph) return { size: 18, scale, isBulleted: false };
	switch (placeholderType(ph)) {
	case 'title':
		return { size: 40, scale, isBulleted: false };
	case 'body':
		return { size: 24, scale, isBulleted: ph.getAttribute('type') !== 'subTitle' };
	default:
		return { size: 14, scale, isBulleted: false };
	}
}

function verticalAnchor(chain: Element[], ph: Element | undefined): string {
	const anchor = chain.map((s) => child(child(s, 'txBody'), 'bodyPr')?.getAttribute('anchor'))
		.find((a) => a);
	switch (anchor ?? (ph && placeholderType(ph) === 'title' ? 'ctr' : 't')) {
	case 'ctr':
		return 'center';
	case 'b':
		return 'flex-end';
	default:
		return 'flex-start';
	}
}

function paragraphs(body: Element | undefined, style: TextStyle): HTMLElement[] {
	const counters: number[] = [];
	return [...(body?.children ?? [])]
		.filter((p) => p.localName === 'p')
		.map((p) => newParagraph(p, style, counters));
}

const alignments: Record<string, string> = { l: 'left', ctr: 'center', r: 'right', just: 'justify' };

function newParagraph(p: Element, style: TextStyle, counters: number[]): HTMLElement {
	const props = child(p, 'pPr');
	const level = Number(props?.getAttribute('lvl') ?? 0);
	const node = el('div', 'paragraph');
	node.style.textAlign = alignments[props?.getAttribute('algn') ?? ''] ?? '';
	node.style.paddingLeft = `${level * 2}em`;
	node.style.fontSize = `${paragraphSize(p, style)}px`;
	const bullet = bulletText(props, style, level, counters);
	if (bullet) node.append(newSpan('bullet', bullet));
	node.append(...[...p.children].flatMap((c) => newRun(c, style)));
	if (!p.textContent) node.append('​');
	return node;
}

// paragraphSize is the size of the first run, or of the paragraph end
// mark for an empty paragraph.
function paragraphSize(p: Element, style: TextStyle): number {
	const first = descendant(p, 'rPr') ?? child(p, 'endParaRPr');
	const size = Number(first?.getAttribute('sz') ?? 0) / 100;
	return (size || style.size) * style.scale;
}

function bulletText(props: Element | undefined, style: TextStyle, level: number, counters: number[]): string {
	counters.length = level + 1;
	if (child(props, 'buNone')) return '';
	if (child(props, 'buAutoNum')) {
		counters[level] = (counters[level] ?? 0) + 1;
		return `${counters[level]}. `;
	}
	// buChar is often a symbol font glyph; a plain bullet reads the same.
	const isBullet = child(props, 'buChar') !== undefined || style.isBulleted;
	return isBullet ? '• ' : '';
}

function newSpan(className: string, text: string): HTMLSpanElement {
	const span = document.createElement('span');
	span.className = className;
	span.textContent = text;
	return span;
}

function newRun(run: Element, style: TextStyle): (HTMLElement | string)[] {
	switch (run.localName) {
	case 'r':
	case 'fld':
		return [styledRun(run, style)];
	case 'br':
		return [document.createElement('br')];
	default:
		return [];
	}
}

function styledRun(run: Element, style: TextStyle): HTMLSpanElement {
	const props = child(run, 'rPr');
	const span = newSpan('run', child(run, 't')?.textContent ?? '');
	const size = Number(props?.getAttribute('sz') ?? 0) / 100;
	if (size) span.style.fontSize = `${size * style.scale}px`;
	span.classList.toggle('bold', props?.getAttribute('b') === '1');
	span.classList.toggle('italic', props?.getAttribute('i') === '1');
	span.classList.toggle('underline', (props?.getAttribute('u') ?? 'none') !== 'none');
	return span;
}

// Slides

function renderSlide(slide: Slide, index: number): HTMLDivElement {
	const frame = el('div', 'frame');
	frame.dataset.index = String(index + 1);
	const page = el('div', 'slide');
	page.style.width = `${slideSize.w}px`;
	page.style.height = `${slideSize.h}px`;
	for (const [part, isMasterTree] of layers(slide)) {
		const tree = descendant(part.doc.documentElement, 'spTree');
		if (tree) page.append(...renderTree(tree, slide, part, identity, isMasterTree));
	}
	frame.append(page, newSpan('number', String(index + 1)));
	return frame;
}

// layers is the master, the layout and the slide, bottom first. A
// slide or layout can hide the shapes below it.
function layers(slide: Slide): [Part, boolean][] {
	const isShown = (p?: Part) => p?.doc.documentElement.getAttribute('showMasterSp') !== '0';
	const result: [Part, boolean][] = [];
	if (slide.master && isShown(slide.part) && isShown(slide.layout)) result.push([slide.master, true]);
	if (slide.layout && isShown(slide.part)) result.push([slide.layout, true]);
	result.push([slide.part, false]);
	return result;
}

// layout scales every slide so a full slide fits in the pane. The
// slide shown stays in view.
function layout() {
	const slide = currentSlide();
	const width = scroller.clientWidth - 2 * slideGap;
	const height = scroller.clientHeight - 2 * slideGap;
	const scale = Math.min(width / slideSize.w, height / slideSize.h);
	for (const frame of frames) {
		frame.style.width = `${slideSize.w * scale}px`;
		frame.style.height = `${slideSize.h * scale}px`;
		(frame.firstElementChild as HTMLElement).style.transform = `scale(${scale})`;
	}
	goToSlide(slide);
}

async function open() {
	const data = await tubeless.readFile(opts.file);
	if (isLegacyOffice(data)) {
		throw new Error('legacy .ppt: convert it with `soffice --convert-to pptx`');
	}
	archive = unzipSync(data);
	frames = readSlides().map(renderSlide);
	scroller.append(...frames);
	layout();
	goToSlide(opts.slide);
}

// currentSlide is the last slide that starts at or above the top of
// the pane, from 1. At the end of the deck it is the last slide.
function currentSlide(): number {
	if (scroller.scrollTop >= scroller.scrollHeight - scroller.clientHeight - 1) return frames.length;
	const top = scroller.scrollTop + slideGap + 1;
	return Math.max(frames.filter((f) => f.offsetTop <= top).length, 1);
}

function goToSlide(n: number) {
	const frame = frames[Math.min(Math.max(n, 1), frames.length) - 1];
	if (frame) scroller.scrollTop = frame.offsetTop - slideGap;
	updateStatus();
}

function updateStatus() {
	status.textContent = ` ${opts.file}  ${currentSlide()}/${frames.length}  ${message}`;
}

function cellHeight(): number {
	return tubeless.theme.cell.height || 20;
}

function findNext(isBackwards: boolean) {
	if (!query) return;
	const isFound = window.find(query, false, isBackwards, true);
	message = isFound ? '' : `no match: ${query}`;
	updateStatus();
}

const keys: Record<string, () => void> = {
	j: () => scroller.scrollBy(0, 3 * cellHeight()),
	k: () => scroller.scrollBy(0, -3 * cellHeight()),
	ArrowDown: () => scroller.scrollBy(0, 3 * cellHeight()),
	ArrowUp: () => scroller.scrollBy(0, -3 * cellHeight()),
	d: () => scroller.scrollBy(0, innerHeight / 2),
	u: () => scroller.scrollBy(0, -innerHeight / 2),
	' ': () => goToSlide(currentSlide() + 1),
	b: () => goToSlide(currentSlide() - 1),
	PageDown: () => goToSlide(currentSlide() + 1),
	PageUp: () => goToSlide(currentSlide() - 1),
	']': () => goToSlide(currentSlide() + 1),
	'[': () => goToSlide(currentSlide() - 1),
	g: () => goToSlide(1),
	G: () => goToSlide(frames.length),
	'/': () => openFinder(),
	n: () => findNext(false),
	N: () => findNext(true),
	q: () => tubeless.exit(0, `${opts.file}:${currentSlide()}\n`),
};

addEventListener('keydown', (e) => {
	if (document.activeElement === finder || e.ctrlKey || e.metaKey || e.altKey) return;
	const action = keys[e.key];
	if (!action) return;
	e.preventDefault();
	action();
});

function openFinder() {
	finder.value = '';
	status.replaceChildren('/', finder);
	finder.focus();
}

finder.addEventListener('keydown', (e) => {
	if (e.key !== 'Enter' && e.key !== 'Escape') return;
	e.preventDefault();
	if (e.key === 'Enter') query = finder.value;
	finder.blur();
	updateStatus();
	if (e.key === 'Enter') findNext(false);
});

scroller.addEventListener('scroll', updateStatus);
tubeless.on('resize', layout);

if (!opts.file) {
	tubeless.exit(2, 'usage: tubeless exec pptx <deck.pptx> [--slide N]\n');
} else {
	open().catch((err) => {
		console.error(err);
		message = `cannot open: ${err instanceof Error ? err.message : err}`;
		updateStatus();
	});
}
