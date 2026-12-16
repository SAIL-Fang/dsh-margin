# dsh-margin Agent Guide

Zero-dependency DeepSeek Harness plugin (`@sail-fang/dsh-margin`). Keep zero runtime/dev dependencies.

## Required Checks

- After any edit under `src/`: run `npm run build:client` to regenerate `client.js`, then `npm run check` (syntax, bundler rules, `client.js` drift, locale parity, and all unit/HMR tests).
- Before any UI change or release tag: also run `npm run smoke:browser` (real headless-Chrome DOM, geometry, portal, and Liquid Glass checks).

## Non-Obvious Repo Constraints

- **Client bundler (`scripts/build-client.mjs`)**: concatenates `ORDERED_MODULES` into `client.js` by regex-stripping `import` and inline `export const|let|var|function|class`. Never use `export { ... }`, `export default`, or `@deepseek-ai/dsh-client-ui-primitives` in `src/shared` or `src/client`. Add every new shared/client file to `ORDERED_MODULES`.
- **Local Desktop testing**: `~/.dsh/profiles/desktop/node_modules/@sail-fang/dsh-margin` symlinks to this checkout. Reload live changes without restarting via `plugin_manager` (`set_plugin`, `target: "include:dsh-margin"`, `enabled: true`).
- **Publishing from corporate network**: direct `git push` to `github.com/.../git-receive-pack` is blocked; push commits, tags, and releases via `gh api` Git Data API (`git/blobs`, `git/trees`, `git/commits`, `git/refs`, `releases`), then run `git fetch origin --tags --force && git reset --hard origin/main`. Pushing a `v*` tag triggers `.github/workflows/publish.yml` to publish to npm with provenance.

## Review Standards Pointer

Read [`CODING_STANDARDS.md`](CODING_STANDARDS.md) before:
- modifying shadowed DSH slots (`conversation.chat.node` `user`) or adding new client UI slots;
- changing inline editing (`src/client/editable-user-node.js`, `src/host/rewind.js`);
- touching Host/Client lifecycle, HMR reload, `llm/stream`, or `sendSession` hooks;
- reviewing a diff or preparing a release.
