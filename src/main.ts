import {
	MarkdownView,
	normalizePath,
	Notice,
	Plugin,
	TAbstractFile,
	TFile,
	TFolder,
	WorkspaceLeaf,
} from "obsidian";
import { DEFAULT_SETTINGS, OpenAtBottomSettings, OpenAtBottomSettingTab } from "./settings";

/** Late corrections after the note is shown, in ms after it opens. */
const SCROLL_RETRY_DELAYS_MS = [1100, 1500];
/** Longest the note may stay hidden while it is moved to the bottom, in ms. */
const MAX_HIDDEN_MS = 1000;
/** Frames in a row the scroll position must stay unchanged before the note is shown. */
const STABLE_FRAMES_TO_REVEAL = 3;
/** Added to the view while it is being moved to the bottom; hides it without removing it from layout. */
const PENDING_CLASS = "open-at-bottom-pending";
/** Added while the note fades back in; must match the transition length in styles.css. */
const FADE_CLASS = "open-at-bottom-fade-in";
const FADE_MS = 150;
/** Any of these on the note means the user has taken over, so pending scrolls are dropped. */
const USER_INPUT_EVENTS = ["pointerdown", "keydown", "wheel", "touchstart"] as const;

function isMarkdownFile(file: TAbstractFile | null | undefined): file is TFile {
	return file instanceof TFile && file.extension === "md";
}

export default class OpenAtBottomPlugin extends Plugin {
	settings: OpenAtBottomSettings = { ...DEFAULT_SETTINGS };

	/** Last file seen in each leaf, so switching back to an already-open tab doesn't re-scroll it. */
	private lastPathByLeaf = new WeakMap<WorkspaceLeaf, string>();
	/** Cancel functions for scrolls still in progress, so unloading never leaves a note hidden. */
	private activeScrolls = new Set<() => void>();

	async onload(): Promise<void> {
		await this.loadSettings();

		// 1. Settings tab
		this.addSettingTab(new OpenAtBottomSettingTab(this.app, this));

		// 2. File Explorer / tab header context menu
		this.registerEvent(
			this.app.workspace.on("file-menu", (menu, file) => {
				if (!isMarkdownFile(file)) return;
				menu.addItem((item) =>
					item
						.setTitle("Open at bottom of page")
						.setIcon("arrow-down-to-line")
						.setChecked(this.isInList(file.path))
						.onClick(() => void this.toggleAndNotify(file)),
				);
			}),
		);

		// 3. Command palette
		this.addCommand({
			id: "toggle-current-file",
			// Obsidian shows the plugin name in front: "Open at Bottom: Toggle for current file".
			name: "Toggle for current file",
			checkCallback: (checking) => {
				const file = this.app.workspace.getActiveFile();
				if (!isMarkdownFile(file)) return false;
				if (!checking) void this.toggleAndNotify(file);
				return true;
			},
		});

		// Keep saved paths in sync with the vault
		this.registerEvent(
			this.app.vault.on("rename", (file, oldPath) => void this.handleRename(file, oldPath)),
		);
		this.registerEvent(this.app.vault.on("delete", (file) => void this.handleDelete(file)));

		// Core behavior: scroll to bottom when a matching file opens
		this.registerEvent(this.app.workspace.on("file-open", (file) => this.handleFileOpen(file)));
		// The note restored on startup may open before this listener exists.
		this.app.workspace.onLayoutReady(() => this.handleFileOpen(this.app.workspace.getActiveFile()));
	}

	// ---------- Settings persistence ----------

	async loadSettings(): Promise<void> {
		const data = ((await this.loadData()) ?? {}) as Partial<OpenAtBottomSettings>;
		const files = Array.isArray(data.files)
			? data.files.filter((p): p is string => typeof p === "string" && p.length > 0)
			: [];
		this.settings = {
			openAllAtBottom: data.openAllAtBottom === true,
			files: [...new Set(files.map((p) => normalizePath(p)))],
		};
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
	}

	// ---------- Saved-list helpers ----------

	isInList(path: string): boolean {
		return this.settings.files.includes(normalizePath(path));
	}

	async addFile(path: string): Promise<void> {
		const normalized = normalizePath(path);
		if (this.settings.files.includes(normalized)) return;
		this.settings.files.push(normalized);
		await this.saveSettings();
	}

	async removeFile(path: string): Promise<void> {
		const normalized = normalizePath(path);
		const next = this.settings.files.filter((p) => p !== normalized);
		if (next.length === this.settings.files.length) return;
		this.settings.files = next;
		await this.saveSettings();
	}

	/** Toggles the file in the saved list and returns whether it is now in the list. */
	private async toggleAndNotify(file: TFile): Promise<void> {
		const enabled = !this.isInList(file.path);
		if (enabled) await this.addFile(file.path);
		else await this.removeFile(file.path);

		let message = enabled
			? `"${file.basename}" will open at the bottom of the page.`
			: `"${file.basename}" will no longer open at the bottom of the page.`;
		if (this.settings.openAllAtBottom) {
			message += " (Global mode is on, so all Markdown files currently open at the bottom.)";
		}
		new Notice(message);
	}

	// ---------- Vault sync ----------

	private async handleRename(file: TAbstractFile, oldPath: string): Promise<void> {
		const oldNorm = normalizePath(oldPath);
		const newNorm = normalizePath(file.path);
		const isFolder = file instanceof TFolder;
		// A note renamed to a non-.md extension is no longer eligible.
		const dropRenamed = file instanceof TFile && file.extension !== "md";

		let changed = false;
		const next: string[] = [];
		for (const p of this.settings.files) {
			if (p === oldNorm) {
				changed = true;
				if (!dropRenamed) next.push(newNorm);
			} else if (isFolder && p.startsWith(oldNorm + "/")) {
				changed = true;
				next.push(normalizePath(newNorm + p.slice(oldNorm.length)));
			} else {
				next.push(p);
			}
		}
		if (!changed) return;
		this.settings.files = [...new Set(next)];
		await this.saveSettings();
	}

	private async handleDelete(file: TAbstractFile): Promise<void> {
		const path = normalizePath(file.path);
		const next = this.settings.files.filter((p) => p !== path && !p.startsWith(path + "/"));
		if (next.length === this.settings.files.length) return;
		this.settings.files = next;
		await this.saveSettings();
	}

	// ---------- Scrolling ----------

	private shouldOpenAtBottom(file: TFile): boolean {
		return this.settings.openAllAtBottom || this.isInList(file.path);
	}

	private handleFileOpen(file: TFile | null): void {
		if (!isMarkdownFile(file)) return;
		const view = this.app.workspace.getActiveViewOfType(MarkdownView);
		if (!view || view.file !== file) return;

		const leaf = view.leaf;
		if (this.lastPathByLeaf.get(leaf) === file.path) return; // tab re-focused, not a fresh open
		this.lastPathByLeaf.set(leaf, file.path);

		if (!this.shouldOpenAtBottom(file)) return;
		if (this.hasNavigationTarget(leaf)) return;

		this.scheduleScroll(view, file);
	}

	/**
	 * Obsidian loads the note's text and applies its own view state (cursor, scroll) after
	 * `file-open` fires, and CodeMirror only estimates the height of lines it hasn't drawn yet.
	 * A single immediate scroll is therefore often undone or lands short. So the note is kept
	 * hidden and moved to the bottom every frame until its scroll position stops changing, then
	 * faded in. Everything stops as soon as the user clicks, types or scrolls.
	 */
	private scheduleScroll(view: MarkdownView, file: TFile): void {
		const target = view.containerEl;
		const content = view.contentEl;
		let cancelled = false;
		let revealed = false;
		const timers: number[] = [];

		// Keep the note invisible (but laid out, so measurements still work) until it is at the
		// bottom, so the user never sees the top of the note followed by a jump.
		const reveal = (): void => {
			if (revealed) return;
			revealed = true;
			content.addClass(FADE_CLASS);
			content.removeClass(PENDING_CLASS);
			// Not in `timers`: it must still run when the scroll is stopped early.
			window.setTimeout(() => content.removeClass(FADE_CLASS), FADE_MS + 50);
		};
		let frameId = 0;
		const stop = (): void => {
			if (cancelled) return;
			cancelled = true;
			window.cancelAnimationFrame(frameId);
			for (const id of timers) window.clearTimeout(id);
			for (const type of USER_INPUT_EVENTS) target.removeEventListener(type, stop, true);
			reveal();
			this.activeScrolls.delete(stop);
		};
		const attempt = (): boolean => {
			if (cancelled) return false;
			if (view.file !== file || this.hasNavigationTarget(view.leaf)) {
				stop();
				return false;
			}
			// Scrolling the previous note's text is wasted work and moves its cursor.
			if (contentReady()) this.scrollToBottom(view);
			return true;
		};

		this.activeScrolls.add(stop);
		// A fade left over from an earlier open would make the note fade out instead of vanishing.
		content.removeClass(FADE_CLASS);
		content.addClass(PENDING_CLASS);
		for (const type of USER_INPUT_EVENTS) {
			target.addEventListener(type, stop, { capture: true, passive: true });
		}

		// When a note opens in a tab that was showing another note, `file-open` fires while the
		// editor still holds the previous note's text, sometimes for over half a second. Wait until
		// the editor's text is the size of this file on disk; otherwise the old note would be
		// scrolled and shown instead. (Reading the file to compare was too slow for large notes.)
		const encoder = new TextEncoder();
		const contentReady = (): boolean => {
			if (view.getMode() === "preview") return true;
			const editor = view.editor;
			const bytes = encoder.encode(editor.getValue()).length;
			const size = file.stat.size;
			const crlfExtra = editor.lineCount() - 1; // the editor turns \r\n into \n
			const bom = 3; // a UTF-8 byte-order mark the editor doesn't show
			return (
				bytes === size ||
				bytes + crlfExtra === size ||
				bytes + bom === size ||
				bytes + crlfExtra + bom === size
			);
		};

		// First try right away, before the browser paints the note at the top.
		attempt();

		// Then, every frame: read where the previous move landed, move to the bottom again, and show
		// the note once the text is loaded and the position has held still for a few frames in a row.
		let lastScroll: number | null = null;
		let stableFrames = 0;
		const onFrame = (): void => {
			if (cancelled) return;
			const scroll = contentReady() ? this.getScrollPosition(view) : null;
			if (scroll !== null && lastScroll !== null && Math.abs(scroll - lastScroll) < 1) {
				stableFrames++;
			} else {
				stableFrames = 0;
			}
			lastScroll = scroll;
			if (!attempt()) return;
			if (stableFrames >= STABLE_FRAMES_TO_REVEAL) {
				reveal();
				return;
			}
			frameId = window.requestAnimationFrame(onFrame);
		};
		frameId = window.requestAnimationFrame(onFrame);

		// Safety net: never keep the note hidden longer than this, even if it never settles.
		timers.push(
			window.setTimeout(() => {
				window.cancelAnimationFrame(frameId);
				reveal();
			}, MAX_HIDDEN_MS),
		);

		// Late corrections, in case images or embeds change the note's height after it shows.
		// When nothing has moved these leave the view where it is.
		SCROLL_RETRY_DELAYS_MS.forEach((delay, i) => {
			timers.push(
				window.setTimeout(() => {
					if (!attempt()) return;
					if (i === SCROLL_RETRY_DELAYS_MS.length - 1) stop();
				}, delay),
			);
		});
	}

	onunload(): void {
		// Cancel pending scrolls and un-hide any note still waiting to be revealed.
		for (const stopScroll of [...this.activeScrolls]) stopScroll();
	}

	/** True when the leaf was opened at a specific heading/block/line (e.g. [[Note#Heading]]). */
	private hasNavigationTarget(leaf: WorkspaceLeaf): boolean {
		const state = leaf.getEphemeralState() as Record<string, unknown> | null | undefined;
		if (!state) return false;
		return state.subpath != null || state.line != null || state.eState != null;
	}

	/** Current vertical scroll position of the note, from Obsidian's own API. */
	private getScrollPosition(view: MarkdownView): number {
		if (view.getMode() === "preview") return view.previewMode.getScroll();
		return view.editor.getScrollInfo().top;
	}

	private scrollToBottom(view: MarkdownView): void {
		if (view.getMode() === "preview") {
			view.previewMode.applyScroll(Infinity);
			return;
		}
		const editor = view.editor;
		const pos = { line: editor.lastLine(), ch: 0 };
		editor.setCursor(pos);
		editor.scrollIntoView({ from: pos, to: pos }, true);
	}
}
