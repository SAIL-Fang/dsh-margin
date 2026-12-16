# dsh-margin

English | [中文](README.zh.md)

**dsh-margin** is a zero-dependency DeepSeek Harness (DSH) plugin that brings **Liquid Glass follow-up prompt suggestions**, **inline text selection annotations**, **latest-message in-place editing (with image & file uploads)**, **visual document preview annotations (PPT/Word/PDF/Image/HTML)**, **Codex-style sidebar forked chat**, and **`Cmd+F` / `Ctrl+F` in-session search** into DeepSeek Harness Web & Desktop.

## Screenshots

### 1. Inline Text Annotations & Composer Capsule
![Inline text annotations](assets/screenshots/01-inline-annotations.png)

### 2. In-Place Message Editing (`/skill` picker, attached image retention & workspace-change awareness)
![In-place message editing](assets/screenshots/02-inline-edit.png)

### 3. Local HTML Preview Visual Annotations (DOM element snapping & custom region box)
![HTML preview annotations](assets/screenshots/03-html-annotate.png)

### 4. PPT / PDF / Word / Image Multi-Region Annotations & Composite Annotated Preview
![PPT slide annotations](assets/screenshots/04-ppt-annotate.png)

### 5. Codex-Style Sidebar Forked Chat
![Sidebar forked chat](assets/screenshots/05-side-chat.png)

### 6. `Cmd+F` / `Ctrl+F` Non-Destructive In-Session Search
![In-session search](assets/screenshots/06-in-session-search.png)

## Features

1. **Codex-style Sidebar Forked Chat**
   - Fork the active conversation into the right sidebar with full inherited parent context (`session.fork` with native `origin: 'side'` on DSH `0.3.0+`, automatically falling back on earlier DSH builds).
   - Clean empty canvas by default (inherited turns stay hidden visually yet 100% present in model context; toggleable via **Show context**), automatically strips inherited queued input / Todo / Goal / Plan mode, and injects a read-only default system prompt so side questions never accidentally mutate workspace files.
   - **Insert back into main & native polish**: one-click **Insert into main chat** button on every side reply (auto-exits sidebar fullscreen), customizable `Cmd+Option+S` (`Ctrl+Alt+S`) shortcut, `/side` slash command, and live tab status indicator (running spinner / waiting dot).
   - Ephemeral scratchpad lifecycle: closing a side-chat tab or restarting Desktop automatically archives and cleans up disposable side chats.

2. **Inline Text Selection Annotations**
   - Select any text in chat to open a floating action bar (**Add to chat** | **Ask in side chat**).
   - Clicking **Add to chat** opens a single-line Codex-style comment capsule (`Add optional comment... [✓]`), highlights the text via non-destructive `CSS.highlights`, and pins numbered badges (`1`, `2`, …).
   - Pending annotations appear as a compact `[💬 N annotations ×]` chip above the composer (with hover/click preview, inline edit/delete, and empty-composer `Enter` or direct send).
   - Sent annotations automatically attach structured context (`selected text`, `surrounding context`, `source`, `user comment`) for the model, while folding cleanly into a compact `[💬 N annotations]` pill inside the sent chat bubble via DSH's `UserText` renderer.
   - Exposes the `dsh_side_notes` Host tool so the agent can also read and resolve annotations directly.

3. **In-Place Edit & Rewind for the Latest User Message**
   - Hover the latest user message to edit and resend it in place without creating a duplicate session.
   - **Full image & file attachment editing**: preserves both existing images and regular file attachments (with individual `×` removal) and lets you insert new images or files directly into any edited message via `Cmd/Ctrl+V` paste, drag-and-drop, or the **Image / File** picker button. All attachments are staged before rewinding so upload failures never drop the original turn.
   - **Auto-flipping `/skill` picker**: type `/` at the start or after a space to filter and insert skills (`↑`/`↓` + `Enter`/`Tab`). The floating skill menu measures available viewport space above the composer and automatically opens upward near the bottom of the chat so it is never obscured.
   - Uses a V4-compliant `user/message` `surfaceOp: replace` event on the same session, strips internal rewind markers from `llm/stream` so edits stay invisible to the model, and optionally purges rewound entries from local `dsh-mem0` SQLite storage when present (skipped cleanly when Mem0 is not installed).
   - **Workspace-change awareness on rewind**: if the superseded turn modified/created files or ran potentially mutating shell commands, the inline editor shows a compact banner listing what remains on disk (never auto-reverting your files) with a default-on toggle to pass a concise `<workspace-changes-from-superseded-turn>` note to the model without cluttering your visible chat bubble.

4. **`Cmd+F` / `Ctrl+F` In-Session Search**
   - Press `Cmd+F` (macOS) or `Ctrl+F` (Windows/Linux) in the main chat or side chat to open a floating find bar.
   - Press `Enter` to search and jump (`Shift+Enter` / `Cmd+G` / `F3` for previous/next, `Aa` for case sensitivity, `Esc` to close), highlighted non-destructively via `CSS.highlights`.

5. **Visual Document Preview Annotations (PPT / Word / PDF / Image / Local HTML)**
   - Adds a Codex-style **Annotate** toggle to the right-sidebar Document Preview toolbar.
   - Click anywhere to pin a note (or snap directly to an HTML element), drag to draw a custom screenshot-style region box with four-corner resize handles, and hold `Space` to temporarily interact with or scroll the page.
   - Merges seamlessly into the `[💬 N annotations ×]` composer dock, automatically extracts file path, page/coordinates, enclosed text, and HTML DOM selectors/snippets, and attaches a numbered full-page annotated screenshot (with a one-click toggle) so multimodal models see exactly what you marked.

6. **Liquid Glass Follow-Up Prompt Suggestions**
   - Displays 2–4 contextual follow-up suggestion bubbles directly above the composer when the Agent finishes replying (zero extra LLM latency; trailing `[OPTIONS: ...]` markers are seamlessly stripped in `llm/stream`).
   - **Fluid interaction**: **click** to send instantly; **Shift+Click** to multi-select into the composer (selected chips deepen with a split `↑` instant-send button and toggleable selection); press **`Tab`** on an empty composer to prefill the first suggestion.
   - **Optical Liquid Glass styling**: real Snell-law SDF refraction (`IOR = 1.46`) with an **Aurora Prism** chromatic rim in Dark Mode and **Obsidian Champagne** glass in Light Mode. Toggleable anytime under **Settings → General → Interaction → Prompt suggestions**.

## Install

### Option 1: From npm (recommended)

```sh
dsh plugin add @sail-fang/dsh-margin
```

Or in DSH Desktop / Web **Plugins → Add plugin**, enter `@sail-fang/dsh-margin`.

### Option 2: From GitHub (`main`, no build step required)

In DSH Desktop / Web **Plugins → Add plugin**, enter:

```
github:SAIL-Fang/dsh-margin
```

Or via CLI:

```sh
dsh plugin add github:SAIL-Fang/dsh-margin
```

### Option 3: Install a pinned Release tag (`v1.4.1`)

```sh
dsh plugin add github:SAIL-Fang/dsh-margin#v1.4.1
```

Restart DeepSeek Harness after installing so Host endpoints (`/api/dsh-side`, `dsh_side_notes`, `llm/stream` filter) activate.

## Development & Tests

Zero external runtime dependencies.

```sh
npm run build:client
npm test
```

## Releasing

```sh
npm version patch   # or minor / major
git push --follow-tags
```

Pushing a `v*` tag runs `.github/workflows/publish.yml`, which publishes the
package to npm with provenance. The workflow needs one repository secret,
`NPM_TOKEN` — a granular access token for `@sail-fang/dsh-margin` with
read/write permission and **bypass 2FA** enabled:
<https://github.com/SAIL-Fang/dsh-margin/settings/secrets/actions>

To publish from your own machine instead, run `npm publish --access public`
from the repository root after `npm test`.

## License

[MIT](LICENSE)
