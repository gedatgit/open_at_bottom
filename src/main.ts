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

/** When to (re)apply the scroll after a note opens, in ms. */
const SCROLL_RETRY_DELAYS_MS = [100, 200, 400];
/** Longest the note may stay hidden while it is moved to the bottom, in ms. */
const MAX_HIDDEN_MS = 150;
/** Added to the view while it is being moved to the bottom; hides it without removing it from layout. */
const PENDING_CLASS = "open-at-bottom-pending";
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
			name: "Toggle open at bottom for current file",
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
	 * A single immediate scroll is therefore often undone or lands short, so retry a few times
	 * while the note settles, and stop as soon as the user clicks, types or scrolls.
	 */
	private scheduleScroll(view: MarkdownView, file: TFile): void {
		const target = view.containerEl;
		const content = view.contentEl;
		let cancelled = false;
		const timers: number[] = [];

		// Keep the note invisible (but laid out, so measurements still work) until it is at the
		// bottom, so the user never sees the top of the note followed by a jump.
		const reveal = (): void => content.removeClass(PENDING_CLASS);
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
			this.scrollToBottom(view);
			return true;
		};

		this.activeScrolls.add(stop);
		content.addClass(PENDING_CLASS);
		for (const type of USER_INPUT_EVENTS) target.addEventListener(type, stop, { capture: true, passive: true });

		// True once the note's text is in the editor (before that, "the bottom" is line 0).
		const contentReady = (): boolean => {
			if (view.getMode() === "preview") return true;
			const editor = view.editor;
			return file.stat.size === 0 || editor.lastLine() > 0 || editor.getLine(0).length > 0;
		};

		// First try right away, before the browser paints the note at the top.
		attempt();

		// Then re-apply every frame until the text is loaded and the scroll has been drawn for one
		// frame, and show the note at that point: usually within 1–2 frames instead of a fixed wait.
		let readyFrames = 0;
		const onFrame = (): void => {
			if (!attempt()) return;
			if (contentReady() && ++readyFrames >= 2) {
				reveal();
				return;
			}
			frameId = window.requestAnimationFrame(onFrame);
		};
		frameId = window.requestAnimationFrame(onFrame);

		// Safety net: never keep the note hidden longer than this, even if it never reports ready.
		timers.push(window.setTimeout(reveal, MAX_HIDDEN_MS));

		// Late corrections, visible, in case Obsidian or CodeMirror shifts the view after it shows.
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
		for (const stop of [...this.activeScrolls]) stop();
	}

	/** True when the leaf was opened at a specific heading/block/line (e.g. [[Note#Heading]]). */
	private hasNavigationTarget(leaf: WorkspaceLeaf): boolean {
		const state = leaf.getEphemeralState() as Record<string, unknown> | null | undefined;
		if (!state) return false;
		return state.subpath != null || state.line != null || state.eState != null;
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
