# Obsidian Plugin Architecture & Security Rules

## Core Behavior
This plugin opens either all `.md` files or user-selected `.md` files scrolled to the bottom of the page.

## Strict Technical Constraints
1. **Native Scrolling Only (CodeMirror 6):** NEVER use `document.querySelector('.cm-scroller')`, `window.scrollTo`, or raw DOM `scrollTop` manipulation.
   - In Editing/Live Preview mode: Use `MarkdownView` -> `editor.setCursor({ line: editor.lastLine(), ch: 0 })` and `editor.scrollIntoView({ from: { line: editor.lastLine(), ch: 0 }, to: { line: editor.lastLine(), ch: 0 } }, true)`.
   - In Reading mode: Use `view.previewMode.applyScroll(Infinity)` or `view.setEphemeralState({ scroll: Number.MAX_SAFE_INTEGER })`.
2. **Safe Frontmatter & Data:** NEVER parse YAML with regex or external packages. Read frontmatter exclusively via `this.app.metadataCache.getFileCache(file)?.frontmatter`. Handle `null` cache gracefully when a file is newly created.
3. **Respect Navigation Targets:** Before scrolling to the bottom on `file-open`, check the leaf's ephemeral state (`leaf.getEphemeralState()`). If `subpath`, `line`, or `eState` targets a specific heading or block (e.g., `[[Note#Heading]]`), DO NOT override it with a scroll to the bottom.
4. **Path Hygiene & Sync:** Store vault-relative paths normalized with `normalizePath()`. Register `this.app.vault.on('rename', ...)` and `this.app.vault.on('delete', ...)` to keep saved per-file paths in `data.json` updated automatically.
5. **Lifecycle & Security:**
   - Wrap every event listener in `this.registerEvent()`.
   - NEVER use `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `eval()`, or `new Function()`. Build UI with `createEl()`, `createDiv()`, and `textContent`.
   - NEVER import Node `fs`, `path`, or Electron APIs (`isDesktopOnly: false`).
6. **Strict Zero-Network & Offline Policy:**
   - NEVER use `fetch()`, `XMLHttpRequest`, `requestUrl()`, `WebSocket`, `navigator.sendBeacon()`, or Node `http`/`https`/`net` modules.
   - NEVER load external scripts, stylesheets, images, or fonts via `http://` or `https://` URLs.
   - Use ZERO runtime third-party npm dependencies (only `'obsidian'` as an external dependency).
