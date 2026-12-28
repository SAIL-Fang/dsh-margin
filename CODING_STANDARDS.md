# Coding Standards & Review Checklist

Mechanical checks (syntax, `export` form, `ORDERED_MODULES` completeness, `client.js` freshness, `zh`/`en` locale parity, SemVer manifest, and unit/HMR tests) are enforced by `npm run check`. This document covers judgement rules for implementation review and release sign-off.

## 1. Shadowed DSH Slots & Crash Isolation

- **Wrap every registered UI slot** in `createSlotBoundary` (`src/client/error-boundary.js`) inside `src/client/main.js`. Never register an unguarded component that can crash DSH's conversation tree.
- **Native fallback on core shadows**: `conversation.chat.node` (`key: 'user'`) shadows DSH's shipped renderer. Its boundary fallback must render DSH's native `conversation.chat.user.content` factory so a plugin error never blanks user messages.
- **Never re-declare built-in child slots on shadowed entries**: DSH `SlotCore` enforces one declarer per child slot key (`slot "<key>" is already declared`). A shadowing registration (such as `conversation.chat.node` `key: 'user'` or `conversation.chat.text-interaction` `key: 'quote'`) must **never** list already-declared built-in slots (`conversation.chat.user.before`, `conversation.chat.user-actions`, `conversation.chat.selection-actions`) in `children`, or `ctx.slots.register` throws and aborts the entire client plugin load.
- **Verify against running DSH**: whenever DSH upgrades or a new user-message field appears, inspect the installed `app.asar` (`@deepseek-ai/dsh-client-ui-chat`, `@deepseek-ai/dsh-client-ui-conversation`) instead of guessing props or slot contracts.

## 2. Inline Message Editor Four-Shape Matrix

Any change to `src/client/editable-user-node.js`, `src/shared/review-formatter.js`, or `rewindAndResend` must preserve all four message shapes:

1. **Plain text only** — allows pasting, dropping, and picking new images and regular files.
2. **Notes-only (`<!-- dsh-side-notes:start -->` with no trailing text)** — opens showing `[💬 N 条注释 ×]` capsule and an empty `<textarea>` (never raw HTML comment markers); adding text inserts `\n\n` cleanly.
3. **Notes + text** — opens showing `[💬 N 条注释 ×]` capsule + clean user body; supports previewing, editing comments, removing individual notes, and clearing all via `×`.
4. **Images & regular files** — preserves existing images and regular files, stages all reads/uploads *before* `POST session.rewind`, and aborts without rewinding if any attachment fails.

Floating popovers inside the editor (`/skill` picker, annotation preview cards) must portal to `document.body` and auto-flip above the editor when space above `[data-composer-seat]` is tight.

## 3. Lifecycle, HMR, and Fail-Open Host Hooks

- **HMR reload safety**: `index.js` `apply(ctx)` runs both on cold boot and on every mid-session plugin reload (`set_plugin`). Boot-only maintenance (such as `purgeEphemeralSideChatsOnBoot`) must guard against re-running in-process (`BOOT_PURGE_SENTINEL`), skip mid-session reloads (`process.uptime()`), and never archive or modify sessions with a live agent in `ctx.agents`.
- **Idempotent client interceptors**: wrapping shared DSH services (`conversation.sendSession`) must tag and cleanly unwrap on dispose so stacked HMR cycles never double-attach annotations.
- **Fail-open Host pipelines**: `llm/stream`, `system-prompt/assemble`, and `session/event` listeners sit on DSH's critical turn path. Isolate plugin logic in `try/catch` so plugin errors never block LLM streaming, strip `finish.replayState`, or interrupt tool calls.
- **Observability over silent failure**: do not swallow unexpected errors with bare `catch {}`; record slot or pipeline faults via `recordPluginDiagnostic(...)` when they represent real failures rather than expected environment absence.

## 4. Visual & Theme Verification

- **Dual-theme parity**: test visual changes in both Light Mode (`:root`) and Dark Mode (`body[data-ds-dark-theme]`). Prefer DSH `--dsw-*` tokens; when using custom glass/accent palettes, verify contrast on both `#ffffff` and `#151517` canvases via real headless Chromium screenshots (`read_image`), never by CSS inspection alone.

## 5. Release Hygiene

- Run `npm run build:client`, `npm run check`, and `npm run smoke:browser` before tagging.
- Dogfood significant behavioral or visual changes on the locally linked Desktop installation before publishing a `latest` tag to npm; use pre-release versions (`1.x.y-rc.1`) when changes need wider soak time.
