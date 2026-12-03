# Open at Bottom

Open Markdown notes (either every note, or only the ones you choose) scrolled to the bottom instead of the top.

Useful for logs, journals, meeting notes, changelogs and any note you keep adding to at the end.


## Usage

### Apply Open at Bottom for every file
Open **Settings → Community plugins → Open at Bottom**.

- Turn on **Open all Markdown files at bottom** to apply it to every note.
- Leave it off to choose notes one by one. The list under **Files opened at bottom** shows the chosen notes. Use the **+** button to search your vault and add a note, and the delete button to take one off.


### Apply Open at Bottom for a single file
- Right-click a note → **Open at bottom of page**
- Command palette (`Ctrl/Cmd + P`) → **Open at Bottom: Toggle for current file**

Notes only move to the bottom when they are opened. Switching back to a tab that is already open keeps your place.

## Features

- **Global mode:** open every Markdown note at the bottom.
- **Per-file mode:** open only the notes you pick at the bottom; everything else opens normally.
- **Right-click menu:** right-click a note in the file explorer or on its tab and toggle **Open at bottom of page**. A check mark shows whether it is on.
- **Command:** run **Open at Bottom: Toggle for current file** from the command palette to add or remove the note you are looking at.
- **No visible jump:** the note stays hidden for a moment while it is moved to the bottom, then fades in.
- **Stays in sync:** renaming or moving a note (or a folder of notes) keeps it in the list; deleting it removes it.
- **Respects links:** a link to a heading, block or line (for example `[[Note#Heading]]`) still opens at that spot.
- **Gets out of your way:** clicking, typing or scrolling while a note opens stops the plugin from moving it.

Works in both editing view (Live Preview and Source mode) and Reading view, on desktop and mobile. Requires Obsidian 1.13 or later.


## Installation

### From Community plugins

1. Open **Settings → Community plugins** and turn off **Restricted mode** if it is on.
2. Select **Browse**, search for **Open at Bottom** and select **Install**.
3. Select **Enable**.

### Manually

1. Download `main.js`, `manifest.json` and `styles.css` from the [latest release](../../releases/latest).
2. Create the folder `<your vault>/.obsidian/plugins/open-at-bottom/` and put the three files in it.
3. Reload Obsidian and enable **Open at Bottom** under **Settings → Community plugins**.

## Privacy

The plugin makes no network requests and collects no data. Your list of notes is stored only in the plugin's `data.json` inside your vault.

The **+** button in settings opens a search box that looks up the names and paths of the Markdown notes in your vault so it can suggest them as you type. It only does this while that search box is open, never reads the notes' contents, and nothing leaves your device.

Release files are built on GitHub from this repository and carry a [GitHub artifact attestation](https://docs.github.com/en/actions/security-for-github-actions/using-artifact-attestations/using-artifact-attestations-to-establish-provenance-for-builds), so you can check that `main.js` and `styles.css` came from this source code.

## Development

```bash
npm install
npm run dev     # rebuilds main.js whenever a source file changes
npm run build   # type-checks and builds a production main.js
```

Source code is in `src/`. To test, copy `main.js`, `manifest.json` and `styles.css` into a test vault's `.obsidian/plugins/open-at-bottom/` folder and reload the plugin.

## FAQ

**How do I make Obsidian open a note at the bottom?**
Install Open at Bottom, then turn on "Open all Markdown files at bottom" — or pick individual notes from the settings list, the right-click menu, or the command palette.

**Does it work for daily notes and journals?**
Yes — any note you keep adding to at the end: logs, journals, meeting notes, changelogs, daily notes.

**Will it override links to a heading?**
No. A link to a heading, block, or line still opens at that spot.

**Does it work on mobile?**
Yes — desktop and mobile, in Live Preview, Source mode, and Reading view.


## License

[MIT](LICENSE)
