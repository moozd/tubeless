// epub: an e-book reader in a tubeless pane.
//
//   tubeless exec epub <book.epub> [--chapter N]
//
// All chapters show as one long page in the terminal's font and
// colors. The book's own styles are dropped; images and links in the
// book stay.
//
// Keys: j/k scroll, d/u half page, space/b full page, g/G start/end,
// ]/[ next/previous chapter, / find, n/N next/previous, q quit
// (prints file:chapter).
import { unzipSync } from 'fflate';
import DOMPurify from 'dompurify';
import './style.css';

declare global {
	interface Window {
		// Chromium's own find in page; not in the DOM typings.
		find(text: string, caseSensitive?: boolean, backwards?: boolean, wrap?: boolean): boolean;
	}
}

interface Options {
	file: string;
	chapter: number;
}

interface Book {
	title: string;
	chapters: string[];
	types: Map<string, string>;
}

type Archive = Record<string, Uint8Array>;

const xlinkNs = 'http://www.w3.org/1999/xlink';

function parseArgs(args: string[]): Options {
	const opts: Options = { file: '', chapter: 1 };
	for (let i = 0; i < args.length; i++) {
		switch (args[i]) {
		case '--chapter':
			opts.chapter = Number(args[++i]) || 1;
			break;
		default:
			opts.file = args[i];
		}
	}
	return opts;
}

const opts = parseArgs(tubeless.args);
const scroller = el('div', 'scroller');
const article = el('article', 'book');
const status = el('div', 'status');
const finder = document.createElement('input');
finder.className = 'finder';
scroller.append(article);
document.body.append(scroller, status);

let archive: Archive = {};
let book: Book = { title: '', chapters: [], types: new Map() };
let query = '';
let message = '';

function el(tag: string, className: string): HTMLDivElement {
	const node = document.createElement(tag) as HTMLDivElement;
	node.className = className;
	return node;
}

function readEntry(path: string): Uint8Array {
	const data = archive[path];
	if (!data) throw new Error(`${path} is not in the book`);
	return data;
}

function parseXml(path: string): Document {
	const text = new TextDecoder().decode(readEntry(path));
	const doc = new DOMParser().parseFromString(text, 'application/xml');
	if (doc.querySelector('parsererror')) throw new Error(`${path} is not valid XML`);
	return doc;
}

// resolvePath is the archive path of href, relative to the entry at
// base. Archive paths have no leading slash.
function resolvePath(base: string, href: string): string {
	const url = new URL(href, `http://book/${base}`);
	return decodeURIComponent(url.pathname.slice(1));
}

function rootfilePath(): string {
	const container = parseXml('META-INF/container.xml');
	const path = container.querySelector('rootfile')?.getAttribute('full-path');
	if (!path) throw new Error('META-INF/container.xml names no rootfile');
	return path;
}

// readBook reads the package document: the title, the reading order
// of the chapters, and the media type of every file.
function readBook(): Book {
	const opfPath = rootfilePath();
	const opf = parseXml(opfPath);
	const hrefs = new Map<string, string>();
	const types = new Map<string, string>();
	for (const item of opf.querySelectorAll('manifest > item')) {
		const path = resolvePath(opfPath, item.getAttribute('href') ?? '');
		hrefs.set(item.getAttribute('id') ?? '', path);
		types.set(path, item.getAttribute('media-type') ?? '');
	}
	const chapters = [...opf.querySelectorAll('spine > itemref')]
		.map((ref) => hrefs.get(ref.getAttribute('idref') ?? ''))
		.filter((path): path is string => path !== undefined);
	const title = opf.getElementsByTagNameNS('*', 'title')[0]?.textContent ?? '';
	return { title, chapters, types };
}

// parseChapter reads a chapter as XHTML. Chapters with HTML entities
// such as &nbsp; are not valid XML, and chapters with no XHTML
// namespace have no body; they parse as HTML.
function parseChapter(path: string): Document {
	const text = new TextDecoder().decode(readEntry(path));
	const doc = new DOMParser().parseFromString(text, 'application/xhtml+xml');
	if (!doc.querySelector('parsererror') && doc.body) return doc;
	return new DOMParser().parseFromString(text, 'text/html');
}

function newSection(index: number): HTMLElement {
	const path = book.chapters[index];
	const body = parseChapter(path).body ?? document.createElement('body');
	const section = document.createElement('section');
	section.id = chapterId(index);
	section.dataset.index = String(index);
	section.append(DOMPurify.sanitize(body.innerHTML, {
		RETURN_DOM_FRAGMENT: true,
		FORBID_TAGS: ['style', 'link'],
		FORBID_ATTR: ['style'],
	}));
	rewriteIds(section, index);
	rewriteImages(section, path);
	rewriteLinks(section, path);
	return section;
}

function chapterId(index: number): string {
	return `chapter-${index}`;
}

// rewriteIds makes ids unique across chapters, so links can point
// into one page that holds them all.
function rewriteIds(section: HTMLElement, index: number) {
	section.querySelectorAll('[id]').forEach((node) => {
		node.id = `${chapterId(index)}-${node.id}`;
	});
}

function rewriteImages(section: HTMLElement, path: string) {
	section.querySelectorAll('img[src]').forEach((img) => {
		img.setAttribute('src', imageUrl(path, img.getAttribute('src') ?? ''));
	});
	section.querySelectorAll('image').forEach((img) => {
		const href = img.getAttributeNS(xlinkNs, 'href') ?? img.getAttribute('href') ?? '';
		img.removeAttributeNS(xlinkNs, 'href');
		img.setAttribute('href', imageUrl(path, href));
	});
}

// imageUrl is a blob URL for an image in the book. A missing image
// keeps its own URL: the page has no access to it, so it shows as a
// broken image.
function imageUrl(base: string, src: string): string {
	if (isExternal(src)) return src;
	const path = resolvePath(base, src);
	const data = archive[path];
	if (!data) {
		console.error(`epub: missing image ${path}`);
		return src;
	}
	const blob = new Blob([data as Uint8Array<ArrayBuffer>], { type: book.types.get(path) ?? '' });
	return URL.createObjectURL(blob);
}

function rewriteLinks(section: HTMLElement, path: string) {
	section.querySelectorAll('a[href]').forEach((link) => {
		const href = link.getAttribute('href') ?? '';
		if (isExternal(href)) return;
		link.setAttribute('href', `#${anchorFor(path, href)}`);
	});
}

function isExternal(href: string): boolean {
	return /^[a-z][a-z0-9+.-]*:/i.test(href);
}

// anchorFor is the id in this page that a link in the book points at.
function anchorFor(base: string, href: string): string {
	const [file, fragment] = href.split('#');
	const target = file ? resolvePath(base, file) : base;
	const index = book.chapters.indexOf(target);
	if (index < 0) return '';
	if (!fragment) return chapterId(index);
	return `${chapterId(index)}-${decodeURIComponent(fragment)}`;
}

async function open() {
	const data = await tubeless.readFile(opts.file);
	archive = unzipSync(data);
	book = readBook();
	book.chapters.forEach((_, i) => article.append(newSection(i)));
	document.title = book.title;
	goToChapter(opts.chapter);
}

function sections(): HTMLElement[] {
	return [...article.querySelectorAll<HTMLElement>(':scope > section')];
}

// currentChapter is the last chapter that starts at or above the top
// of the pane, from 1. At the end of the book it is the last chapter,
// as a short one can not scroll to the top.
function currentChapter(): number {
	const all = sections();
	if (isAtEnd()) return all.length;
	const top = scroller.scrollTop + cellHeight();
	return Math.max(all.filter((s) => s.offsetTop <= top).length, 1);
}

function isAtEnd(): boolean {
	return scroller.scrollTop >= scroller.scrollHeight - scroller.clientHeight - 1;
}

function goToChapter(n: number) {
	const all = sections();
	const section = all[Math.min(Math.max(n, 1), all.length) - 1];
	if (section) scroller.scrollTop = section.offsetTop;
	updateStatus();
}

function updateStatus() {
	const where = `${currentChapter()}/${book.chapters.length}`;
	status.textContent = ` ${book.title || opts.file}  ${where}  ${message}`;
}

article.addEventListener('click', (e) => {
	const link = (e.target as HTMLElement).closest('a');
	if (!link) return;
	e.preventDefault();
	followLink(link.getAttribute('href') ?? '');
});

function followLink(href: string) {
	if (isExternal(href)) {
		message = `external link: ${href}`;
		updateStatus();
		return;
	}
	document.getElementById(href.slice(1))?.scrollIntoView();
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
	' ': () => scroller.scrollBy(0, innerHeight - 2 * cellHeight()),
	b: () => scroller.scrollBy(0, -(innerHeight - 2 * cellHeight())),
	PageDown: () => scroller.scrollBy(0, innerHeight - 2 * cellHeight()),
	PageUp: () => scroller.scrollBy(0, -(innerHeight - 2 * cellHeight())),
	g: () => (scroller.scrollTop = 0),
	G: () => (scroller.scrollTop = scroller.scrollHeight),
	']': () => goToChapter(currentChapter() + 1),
	'[': () => goToChapter(currentChapter() - 1),
	'/': () => openFinder(),
	n: () => findNext(false),
	N: () => findNext(true),
	q: () => tubeless.exit(0, `${opts.file}:${currentChapter()}\n`),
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

if (!opts.file) {
	tubeless.exit(2, 'usage: tubeless exec epub <book.epub> [--chapter N]\n');
} else {
	open().catch((err) => {
		console.error(err);
		message = `cannot open: ${err instanceof Error ? err.message : err}`;
		updateStatus();
	});
}
