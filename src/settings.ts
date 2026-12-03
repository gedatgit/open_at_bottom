import { App, FuzzySuggestModal, PluginSettingTab, TFile } from "obsidian";
import type { SettingDefinitionItem } from "obsidian";
import type OpenAtBottomPlugin from "./main";

export interface OpenAtBottomSettings {
	/** Global mode: every Markdown file opens at the bottom. */
	openAllAtBottom: boolean;
	/** Per-file mode: normalized vault-relative paths of `.md` files to open at the bottom. */
	files: string[];
}

export const DEFAULT_SETTINGS: OpenAtBottomSettings = {
	openAllAtBottom: false,
	files: [],
};

/** Search box for picking a Markdown note to add to the list (opened by the list's + button). */
class AddFileModal extends FuzzySuggestModal<TFile> {
	constructor(
		private readonly plugin: OpenAtBottomPlugin,
		private readonly onChoose: (file: TFile) => void,
	) {
		super(plugin.app);
		this.setPlaceholder("Search Markdown files to open at bottom…");
	}

	/** Markdown files that aren't already in the saved list, sorted by path. */
	getItems(): TFile[] {
		const saved = new Set(this.plugin.settings.files);
		return this.plugin.app.vault
			.getMarkdownFiles()
			.filter((f) => !saved.has(f.path))
			.sort((a, b) => a.path.localeCompare(b.path));
	}

	getItemText(file: TFile): string {
		return file.path;
	}

	onChooseItem(file: TFile): void {
		this.onChoose(file);
	}
}

/**
 * Built from declarative definitions, so the settings also show up in Obsidian's settings search.
 */
export class OpenAtBottomSettingTab extends PluginSettingTab {
	constructor(
		app: App,
		private readonly plugin: OpenAtBottomPlugin,
	) {
		super(app, plugin);
	}

	getSettingDefinitions(): SettingDefinitionItem[] {
		const files = [...this.plugin.settings.files].sort((a, b) => a.localeCompare(b));

		return [
			{
				name: "Open all Markdown files at bottom",
				desc: "When on, every Markdown file opens scrolled to the bottom. When off, only the files listed below do.",
				aliases: ["scroll", "bottom", "global"],
				control: { type: "toggle", key: "openAllAtBottom", defaultValue: false },
			},
			{
				type: "list",
				heading: "Files opened at bottom",
				visible: () => !this.plugin.settings.openAllAtBottom,
				emptyState:
					"No files added yet. Use the + button, right-click a note and choose 'Open at bottom of page', or use the command palette.",
				items: files.map((path) => ({
					name: path,
					desc:
						this.app.vault.getAbstractFileByPath(path) instanceof TFile
							? undefined
							: "File not found in vault.",
				})),
				onDelete: (index: number) => {
					const path = files[index];
					if (path === undefined) return;
					void this.plugin.removeFile(path).then(() => this.update());
				},
				addItem: {
					name: "Add file",
					action: () => {
						new AddFileModal(this.plugin, (file) => {
							void this.plugin.addFile(file.path).then(() => this.update());
						}).open();
					},
				},
			},
		];
	}

	getControlValue(key: string): unknown {
		if (key === "openAllAtBottom") return this.plugin.settings.openAllAtBottom;
		return undefined;
	}

	async setControlValue(key: string, value: unknown): Promise<void> {
		if (key !== "openAllAtBottom") return;
		this.plugin.settings.openAllAtBottom = value === true;
		await this.plugin.saveSettings();
		// Show or hide the file list to match the new mode.
		this.refreshDomState();
	}
}
