import {
	AbstractInputSuggest,
	App,
	FuzzySuggestModal,
	normalizePath,
	PluginSettingTab,
	Setting,
	TextComponent,
	TFile,
} from "obsidian";
import type { SettingDefinitionItem } from "obsidian";
import type OpenAtBottomPlugin from "./main";

const TEXT = {
	globalName: "Open all Markdown files at bottom",
	globalDesc:
		"When on, every Markdown file opens scrolled to the bottom. When off, only the files listed below do.",
	listHeading: "Files opened at bottom",
	empty:
		"No files added yet. Add one below, right-click a note and choose 'Open at bottom of page', or use the command palette.",
	emptyDeclarative:
		"No files added yet. Use the + button, right-click a note and choose 'Open at bottom of page', or use the command palette.",
	missing: "File not found in vault.",
	addName: "Add file",
	addDesc: "Start typing to search Markdown files in your vault.",
} as const;

/** Markdown files that aren't already in the saved list, sorted by path. */
function addableFiles(plugin: OpenAtBottomPlugin): TFile[] {
	const saved = new Set(plugin.settings.files);
	return plugin.app.vault
		.getMarkdownFiles()
		.filter((f) => !saved.has(f.path))
		.sort((a, b) => a.path.localeCompare(b.path));
}

/** Search box for picking a note to add (used by the + button on Obsidian 1.13+). */
class AddFileModal extends FuzzySuggestModal<TFile> {
	constructor(
		private readonly plugin: OpenAtBottomPlugin,
		private readonly onChoose: (file: TFile) => void,
	) {
		super(plugin.app);
		this.setPlaceholder("Search Markdown files to open at bottom…");
	}

	getItems(): TFile[] {
		return addableFiles(this.plugin);
	}

	getItemText(file: TFile): string {
		return file.path;
	}

	onChooseItem(file: TFile): void {
		this.onChoose(file);
	}
}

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

/** Autocomplete for vault `.md` files that aren't already in the saved list. */
class MarkdownFileSuggest extends AbstractInputSuggest<TFile> {
	constructor(
		private readonly plugin: OpenAtBottomPlugin,
		inputEl: HTMLInputElement,
	) {
		super(plugin.app, inputEl);
		this.limit = 50;
	}

	protected getSuggestions(query: string): TFile[] {
		const q = query.trim().toLowerCase();
		return addableFiles(this.plugin).filter((f) => f.path.toLowerCase().includes(q));
	}

	renderSuggestion(file: TFile, el: HTMLElement): void {
		el.setText(file.path);
	}
}

export class OpenAtBottomSettingTab extends PluginSettingTab {
	constructor(
		app: App,
		private readonly plugin: OpenAtBottomPlugin,
	) {
		super(app, plugin);
	}

	/**
	 * Obsidian 1.13+: builds the tab from these definitions, which also makes the settings
	 * show up in Obsidian's settings search. Older versions ignore this and call display().
	 */
	getSettingDefinitions(): SettingDefinitionItem[] {
		const files = [...this.plugin.settings.files].sort((a, b) => a.localeCompare(b));
		const isPerFileMode = (): boolean => !this.plugin.settings.openAllAtBottom;

		return [
			{
				name: TEXT.globalName,
				desc: TEXT.globalDesc,
				aliases: ["scroll", "bottom", "global"],
				control: { type: "toggle", key: "openAllAtBottom", defaultValue: false },
			},
			{
				type: "list",
				heading: TEXT.listHeading,
				visible: isPerFileMode,
				emptyState: TEXT.emptyDeclarative,
				items: files.map((path) => ({
					name: path,
					desc: this.app.vault.getAbstractFileByPath(path) instanceof TFile ? undefined : TEXT.missing,
				})),
				onDelete: (index: number) => {
					const path = files[index];
					if (path === undefined) return;
					void this.plugin.removeFile(path).then(() => this.update());
				},
				addItem: {
					name: TEXT.addName,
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

	/** Obsidian 1.12 and older: draws the tab by hand. */
	display(): void {
		const { containerEl } = this;
		containerEl.empty();

		new Setting(containerEl)
			.setName(TEXT.globalName)
			.setDesc(TEXT.globalDesc)
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.openAllAtBottom).onChange(async (value) => {
					this.plugin.settings.openAllAtBottom = value;
					await this.plugin.saveSettings();
					this.display();
				}),
			);

		if (this.plugin.settings.openAllAtBottom) return;

		new Setting(containerEl).setName(TEXT.listHeading).setHeading();

		const files = [...this.plugin.settings.files].sort((a, b) => a.localeCompare(b));
		if (files.length === 0) {
			containerEl.createEl("p", {
				text: TEXT.empty,
				cls: "setting-item-description",
			});
		}

		for (const path of files) {
			const setting = new Setting(containerEl).setName(path).addButton((button) =>
				button.setButtonText("Remove").onClick(async () => {
					await this.plugin.removeFile(path);
					this.display();
				}),
			);
			if (!(this.app.vault.getAbstractFileByPath(path) instanceof TFile)) {
				setting.setDesc(TEXT.missing);
			}
		}

		let input: TextComponent | null = null;
		const addFromInput = async (): Promise<void> => {
			if (!input) return;
			const path = normalizePath(input.getValue().trim());
			const file = this.app.vault.getAbstractFileByPath(path);
			if (!(file instanceof TFile) || file.extension !== "md") {
				input.inputEl.addClass("open-at-bottom-invalid");
				input.inputEl.setAttribute("aria-invalid", "true");
				return;
			}
			await this.plugin.addFile(file.path);
			this.display();
		};

		new Setting(containerEl)
			.setName(TEXT.addName)
			.setDesc(TEXT.addDesc)
			.addText((text) => {
				input = text;
				text.setPlaceholder("folder/note.md");
				text.onChange(() => {
					text.inputEl.removeClass("open-at-bottom-invalid");
					text.inputEl.removeAttribute("aria-invalid");
				});
				new MarkdownFileSuggest(this.plugin, text.inputEl).onSelect(async (file, _evt) => {
					await this.plugin.addFile(file.path);
					this.display();
				});
			})
			.addButton((button) =>
				button
					.setButtonText("Add")
					.setCta()
					.onClick(() => void addFromInput()),
			);
	}
}
