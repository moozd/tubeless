interface TubelessTheme {
	fg: string; bg: string; palette: string[]; cursor: string;
	selection: { fg: string; bg: string };
	font: { family: string; size: number };
	cell: { width: number; height: number };
	isDark: boolean;
}
interface NetPlace {
	city?: string; country?: string; countryCode?: string;
	lat: number; lon: number;
}
interface NetConn {
	proto: 'tcp' | 'udp';
	localIp: string; localPort: number;
	remoteIp: string; remotePort: number;
	state: string;
	direction: 'out' | 'in';
	process?: string;
	place?: NetPlace;
}
interface NetSnapshot {
	conns: NetConn[];
	// Bytes per second on all interfaces but loopback.
	rxRate: number; txRate: number;
	home?: NetPlace;
	geo: { state: 'ready' | 'downloading' | 'error'; progress?: number; error?: string };
	attribution: string;
}
interface Tubeless {
	name: string; args: string[]; cwd: string; theme: TubelessTheme;
	readonly canvas: HTMLCanvasElement;
	readFile(path: string): Promise<Uint8Array<ArrayBuffer>>;
	readText(path: string): Promise<string>;
	writeFile(path: string, data: Uint8Array | string): Promise<void>;
	// The network connections of this computer; needs network =
	// "connections" in applet.toml.
	net(): Promise<NetSnapshot>;
	// State an applet keeps across runs, by key; undefined when unset.
	loadState(key: string): Promise<unknown>;
	saveState(key: string, value: unknown): Promise<void>;
	// The text that programs reading the pane get; undefined gives back
	// the default, the text visible on the page.
	setText(text: string | undefined): void;
	exit(code?: number, output?: string): void;
	on(event: 'resize' | 'focus' | 'blur' | 'theme', fn: (theme?: TubelessTheme) => void): void;
}
declare const tubeless: Tubeless;
