// docx: a Word document reader in a tubeless pane.
//
//   tubeless exec docx <file.docx>
//
// The document shows as plain text in the terminal's font and colors:
// headings, lists, tables, links and images stay, the Word layout and
// fonts do not. Legacy .doc files are not supported.
//
// Keys: j/k scroll, d/u half page, space/b full page, g/G top/bottom,
// / find, n/N next/previous, q quit (prints file:percent).
import mammoth from 'mammoth';
import DOMPurify from 'dompurify';
import './style.css';

declare global {
	interface Window {
		// Chromium's own find in page; not in the DOM typings.
		find(text: string, caseSensitive?: boolean, backwards?: boolean, wrap?: boolean): boolean;
	}
}

// oleMagic starts a legacy binary Office file (.doc, .ppt, .xls).
const oleMagic = [0xd0, 0xcf, 0x11, 0xe0];

const scroller = el('div', 'scroller');
const article = el('article', 'document');
const status = el('div', 'status');
const finder = document.createElement('input');
finder.className = 'finder';
scroller.append(article);
document.body.append(scroller, status);

const file = tubeless.args.find((a) => !a.startsWith('-')) ?? '';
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

async function open() {
	const data = await tubeless.readFile(file);
	if (isLegacyOffice(data)) {
		throw new Error('legacy .doc: convert it with `soffice --convert-to docx`');
	}
	const result = await mammoth.convertToHtml({ arrayBuffer: data.buffer });
	result.messages.forEach((m) => console.warn(`docx: ${m.message}`));
	article.innerHTML = DOMPurify.sanitize(result.value);
	updateStatus();
}

function percent(): number {
	const max = scroller.scrollHeight - scroller.clientHeight;
	return max > 0 ? Math.round((scroller.scrollTop / max) * 100) : 100;
}

function updateStatus() {
	status.textContent = ` ${file}  ${percent()}%  ${message}`;
}

article.addEventListener('click', (e) => {
	const link = (e.target as HTMLElement).closest('a');
	if (!link) return;
	e.preventDefault();
	followLink(link.getAttribute('href') ?? '');
});

// followLink scrolls to a bookmark in the document. Links out of the
// document only show in the status line.
function followLink(href: string) {
	if (!href.startsWith('#')) {
		message = `external link: ${href}`;
		updateStatus();
		return;
	}
	document.getElementById(decodeURI(href.slice(1)))?.scrollIntoView();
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
	'/': () => openFinder(),
	n: () => findNext(false),
	N: () => findNext(true),
	q: () => tubeless.exit(0, `${file}:${percent()}%\n`),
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

if (!file) {
	tubeless.exit(2, 'usage: tubeless exec docx <file.docx>\n');
} else {
	open().catch((err) => {
		console.error(err);
		message = `cannot open: ${err instanceof Error ? err.message : err}`;
		updateStatus();
	});
}
