import {
	AbstractInputSuggest,
	App,
	normalizePath,
	PluginSettingTab,
	Setting,
	TextComponent,
	TFile,
} from "obsidian";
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
		const saved = new Set(this.plugin.settings.files);
		return this.plugin.app.vault
			.getMarkdownFiles()
			.filter((f) => !saved.has(f.path) && f.path.toLowerCase().includes(q))
			.sort((a, b) => a.path.localeCompare(b.path));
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

	display(): void {
		const { containerEl } = this;
		containerEl.empty();

		new Setting(containerEl)
			.setName("Open all Markdown files at bottom")
			.setDesc(
				"When on, every Markdown file opens scrolled to the bottom. When off, only the files listed below do.",
			)
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.openAllAtBottom).onChange(async (value) => {
					this.plugin.settings.openAllAtBottom = value;
					await this.plugin.saveSettings();
					this.display();
				}),
			);

		if (this.plugin.settings.openAllAtBottom) return;

		new Setting(containerEl).setName("Files opened at bottom").setHeading();

		const files = [...this.plugin.settings.files].sort((a, b) => a.localeCompare(b));
		if (files.length === 0) {
			containerEl.createEl("p", {
				text: "No files added yet. Add one below, right-click a note and choose 'Open at bottom of page', or use the command palette.",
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
				setting.setDesc("File not found in vault.");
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
			.setName("Add file")
			.setDesc("Start typing to search Markdown files in your vault.")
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
