export const DSH_SIDE_STYLES = `
/* dsh-margin — theme-token styles for light & dark modes */

::highlight(dsh-side-annotation) {
  background-color: color-mix(in srgb, var(--dsw-alias-state-business-primary, #3b82f6) 34%, transparent);
}

::highlight(dsh-side-annotation-active) {
  background-color: color-mix(in srgb, var(--dsw-alias-state-business-primary, #3b82f6) 52%, transparent);
}

::highlight(dsh-side-find-match) {
  background-color: rgba(250, 204, 21, 0.36);
}

::highlight(dsh-side-find-current) {
  background-color: rgba(249, 115, 22, 0.72);
  color: #ffffff;
}

.dsh-side-header-group {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.dsh-side-header-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  padding: 0 10px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: clamp(13px, calc(var(--dsh-content-font-size, 14px) * 0.68), 15px);
  line-height: 1.2;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 120ms ease, color 120ms ease;
}

.dsh-side-header-btn:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover, rgba(38, 49, 72, 0.06));
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-side-header-btn:disabled {
  opacity: 0.55;
  cursor: default;
}

.dsh-side-header-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 17px;
  height: 17px;
  padding: 0 5px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #f59e0b) 20%, transparent);
  color: var(--dsw-alias-state-warn-label, var(--dsw-alias-label-primary));
  font-size: 11px;
  font-weight: 600;
  line-height: 1;
}

/* Hide empty native text-interaction wrapper when shadowed */
[data-text-interaction-surface]:empty {
  display: none !important;
}

/* Codex-style floating segmented selection bar */
.dsh-side-selection-bar {
  position: fixed;
  z-index: 1200;
  display: inline-flex;
  align-items: stretch;
  padding: 0;
  overflow: hidden;
  border-radius: 11px;
  background: var(--dsw-alias-bg-layer-2, var(--dsw-alias-button-floating-fill, #2c2c2e));
  --dsw-elevation-stroke-color: var(--dsw-alias-border-l3, rgba(255, 255, 255, 0.14));
  box-shadow: var(--dsw-elevation-prominent, 0 8px 26px rgba(0, 0, 0, 0.28));
  border: 1px solid var(--dsw-alias-border-l3, rgba(128, 128, 128, 0.24));
}

.dsh-side-pill-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: clamp(36px, calc(var(--dsh-content-font-size, 14px) * 1.95), 44px);
  padding: 0 15px;
  border: none;
  border-radius: 0;
  background: transparent;
  color: var(--dsw-alias-label-primary, inherit);
  font-size: clamp(14px, calc(var(--dsh-content-font-size, 14px) * 0.76), 17px);
  line-height: 1;
  font-weight: 500;
  letter-spacing: 0.01em;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 110ms ease, color 110ms ease;
}

.dsh-side-pill-btn + .dsh-side-pill-btn {
  border-left: 1px solid var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.22));
}

.dsh-side-pill-btn:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover, rgba(255, 255, 255, 0.08));
}

.dsh-side-pill-btn:disabled {
  opacity: 0.55;
  cursor: default;
}

.dsh-side-pill-btn--accent {
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-side-pill-btn--accent:hover:not(:disabled) {
  background: color-mix(in srgb, var(--dsw-alias-state-business-primary, #4176e6) 18%, transparent);
  color: var(--dsw-alias-state-business-primary, #60a5fa);
}

/* Codex-style single-line comment capsule (Image 2) */
.dsh-side-capsule {
  position: fixed;
  z-index: 1250;
  width: min(380px, calc(100vw - 24px));
  height: 52px;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 7px 6px 20px;
  box-sizing: border-box;
  border-radius: 999px;
  background: var(--dsw-alias-bg-layer-2, var(--dsw-alias-button-floating-fill, #2c2c2e));
  color: var(--dsw-alias-label-primary, inherit);
  border: 1px solid var(--dsw-alias-border-l3, rgba(255, 255, 255, 0.14));
  box-shadow: var(--dsw-elevation-prominent, 0 10px 30px rgba(0, 0, 0, 0.36));
}

.dsh-side-capsule-input {
  flex: 1;
  min-width: 0;
  height: 100%;
  padding: 0;
  border: none;
  outline: none;
  background: transparent;
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-size: clamp(14px, calc(var(--dsh-content-font-size, 14px) * 0.78), 17px);
  line-height: 1.3;
}

.dsh-side-capsule-input::placeholder {
  color: var(--dsw-alias-label-tertiary, rgba(160, 164, 170, 0.8));
}

.dsh-side-capsule-input:focus-visible {
  outline: none;
  box-shadow: none;
}

.dsh-side-capsule-submit {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 38px;
  height: 38px;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: var(--dsw-alias-label-primary, #f3f4f6);
  color: var(--dsw-alias-bg-base, #161618);
  cursor: pointer;
  transition: transform 90ms ease, opacity 120ms ease;
}

.dsh-side-capsule-submit:hover:not(:disabled) {
  opacity: 0.9;
}

.dsh-side-capsule-submit:active:not(:disabled) {
  transform: scale(0.95);
}

.dsh-side-capsule-submit:disabled {
  opacity: 0.45;
  cursor: default;
}

/* Codex-style blue numbered speech-bubble pin on highlighted text */
.dsh-side-pin {
  position: fixed;
  z-index: 1120;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 26px;
  height: 26px;
  padding: 0 7px;
  box-sizing: border-box;
  border: 1.5px solid var(--dsw-alias-label-on-color, #ffffff);
  border-radius: 13px 13px 13px 4px;
  background: var(--dsw-alias-state-business-primary, #1f78ff);
  color: var(--dsw-alias-label-on-color, #ffffff);
  font-size: 13px;
  font-weight: 700;
  line-height: 1;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.32);
  cursor: pointer;
  transform: translate(-4px, -90%);
  transition: transform 110ms ease, filter 110ms ease;
}

.dsh-side-pin:hover,
.dsh-side-pin[data-active='true'] {
  transform: translate(-4px, -98%) scale(1.06);
  filter: brightness(1.08);
}

/* Codex-style inline annotation popover (legacy fallback) */
.dsh-side-popover {
  position: fixed;
  z-index: 1250;
  width: min(440px, calc(100vw - 24px));
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 14px 16px;
  border-radius: 14px;
  background: var(--dsw-alias-bg-layer-2, var(--dsw-alias-bg-base, #ffffff));
  color: var(--dsw-alias-label-primary, inherit);
  border: 1px solid var(--dsw-alias-border-l3, rgba(0, 0, 0, 0.12));
  box-shadow: var(--dsw-elevation-prominent, 0 12px 32px rgba(0, 0, 0, 0.28));
}

.dsh-side-popover-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.dsh-side-popover-title {
  font-size: clamp(14px, calc(var(--dsh-content-font-size, 14px) * 0.72), 16px);
  font-weight: 600;
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-side-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
  cursor: pointer;
}

.dsh-side-icon-btn:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, 0.06));
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-side-quote-preview {
  padding: 7px 10px;
  border-left: 3px solid var(--dsw-alias-state-warn-primary, #f59e0b);
  border-radius: 0 8px 8px 0;
  background: var(--dsw-alias-card-fill, rgba(0, 0, 0, 0.03));
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 12px;
  line-height: 1.45;
  max-height: 76px;
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  white-space: pre-wrap;
  word-break: break-word;
}

.dsh-side-tag-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.dsh-side-tag-chip {
  height: 24px;
  padding: 0 9px;
  border-radius: 999px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.1));
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 12px;
  cursor: pointer;
}

.dsh-side-tag-chip[data-active='true'] {
  border-color: var(--dsw-alias-state-business-primary, #4176e6);
  background: color-mix(in srgb, var(--dsw-alias-state-business-primary, #4176e6) 14%, transparent);
  color: var(--dsw-alias-state-business-primary, #4176e6);
  font-weight: 500;
}

.dsh-side-textarea {
  width: 100%;
  min-height: 76px;
  max-height: 180px;
  padding: 8px 10px;
  border-radius: 10px;
  border: 1px solid var(--dsw-alias-border-l3, rgba(0, 0, 0, 0.12));
  background: var(--dsw-specific-input-major, var(--dsw-alias-bg-base, transparent));
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-size: 13px;
  line-height: 1.45;
  resize: vertical;
  box-sizing: border-box;
}

.dsh-side-textarea:focus-visible {
  border-color: var(--dsw-alias-state-business-primary, #4176e6);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--dsw-alias-state-business-primary, #4176e6) 24%, transparent);
}

.dsh-side-floating-error {
  position: fixed;
  z-index: 1260;
  max-width: min(320px, calc(100vw - 24px));
  padding: 7px 11px;
  border-radius: 10px;
  background: var(--dsw-alias-bg-layer-2, var(--dsw-alias-bg-base, #ffffff));
  border: 1px solid var(--dsw-alias-state-error-primary, #ef4444);
  color: var(--dsw-alias-state-error-primary, #ef4444);
  font-size: 12px;
  box-shadow: var(--dsw-elevation-panel, 0 6px 20px rgba(0, 0, 0, 0.16));
}

.dsh-side-error {
  color: var(--dsw-alias-state-error-primary, #ef4444);
  font-size: 12px;
}

.dsh-side-popover-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 6px;
}

.dsh-side-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 28px;
  padding: 0 11px;
  border-radius: 8px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.1));
  background: var(--dsw-alias-button-elevated-fill, transparent);
  color: var(--dsw-alias-label-primary, inherit);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
}

.dsh-side-btn:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, 0.06));
}

.dsh-side-btn:disabled {
  opacity: 0.5;
  cursor: default;
}

.dsh-side-btn--primary {
  border-color: transparent;
  background: var(--dsw-alias-button-info-fill, var(--dsw-alias-state-business-primary, #4176e6));
  color: var(--dsw-alias-label-on-color, #ffffff);
}

.dsh-side-btn--primary:hover:not(:disabled) {
  background: var(--dsw-alias-button-info-hover, var(--dsw-alias-state-business-primary, #4176e6));
}

.dsh-side-btn--danger {
  color: var(--dsw-alias-state-error-primary, #ef4444);
}

.dsh-side-btn--danger:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover-danger, rgba(236, 19, 19, 0.08));
}

/* Right Sidebar Side Chat Tab */
.dsh-side-chat-root {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  background: var(--dsw-alias-bg-base, transparent);
}

.dsh-side-context-bar {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 12px;
  border-bottom: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.08));
  background: var(--dsw-alias-card-fill, transparent);
  flex-shrink: 0;
}

.dsh-side-context-top {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px 8px;
  min-width: 0;
}

.dsh-side-lineage {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 120px;
  flex: 1 1 140px;
  font-size: 12px;
  color: var(--dsw-alias-label-secondary, inherit);
}

.dsh-side-lineage-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--dsw-alias-state-business-primary, #4176e6);
  flex-shrink: 0;
}

.dsh-side-lineage-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-side-context-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.dsh-side-thread-row {
  display: flex;
  align-items: center;
  gap: 6px;
  overflow-x: auto;
  padding-bottom: 2px;
}

.dsh-side-thread-chip {
  height: 22px;
  padding: 0 8px;
  border-radius: 999px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.1));
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 11px;
  cursor: pointer;
  white-space: nowrap;
  max-width: 180px;
  overflow: hidden;
  text-overflow: ellipsis;
}

.dsh-side-thread-chip[data-active='true'] {
  border-color: var(--dsw-alias-state-business-primary, #4176e6);
  background: color-mix(in srgb, var(--dsw-alias-state-business-primary, #4176e6) 14%, transparent);
  color: var(--dsw-alias-state-business-primary, #4176e6);
  font-weight: 500;
}

.dsh-side-snippet-banner {
  padding: 5px 8px;
  border-left: 2px solid var(--dsw-alias-state-warn-primary, #f59e0b);
  border-radius: 0 6px 6px 0;
  background: var(--dsw-alias-bg-base, transparent);
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 11px;
  line-height: 1.4;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-side-chat-body {
  display: flex;
  flex: 1;
  min-width: 0;
  min-height: 0;
  position: relative;
}

.dsh-side-minimal-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px 8px;
  padding: 6px 12px;
  flex-shrink: 0;
}

.dsh-side-minimal-status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 11px;
  color: var(--dsw-alias-label-tertiary, inherit);
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-side-codex-hero {
  position: absolute;
  inset: 0 0 110px 0;
  z-index: 2;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 24px;
  pointer-events: none;
  text-align: center;
}

.dsh-side-codex-hero-icon {
  color: var(--dsw-alias-label-secondary, inherit);
  opacity: 0.85;
  margin-bottom: 2px;
}

.dsh-side-codex-hero-title {
  font-size: 16px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-side-codex-hero-desc {
  font-size: 13px;
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-side-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  gap: 10px;
  padding: 28px 20px;
  margin: auto;
  max-width: 320px;
  color: var(--dsw-alias-label-secondary, inherit);
}

.dsh-side-empty-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-side-empty-desc {
  font-size: 12px;
  line-height: 1.55;
}

/* Annotations Review Panel */
.dsh-side-notes-root {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  background: var(--dsw-alias-bg-base, transparent);
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-side-notes-toolbar {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border-bottom: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.08));
  background: var(--dsw-alias-card-fill, transparent);
  flex-shrink: 0;
}

.dsh-side-filter-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px 8px;
}

.dsh-side-note-card .dsh-side-quote-preview {
  background: var(--dsw-alias-bg-base, transparent);
  cursor: pointer;
}

.dsh-side-note-card .dsh-side-quote-preview:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, 0.04));
}

.dsh-side-filter-tabs {
  display: inline-flex;
  gap: 4px;
}

.dsh-side-filter-tab {
  height: 24px;
  padding: 0 9px;
  border-radius: 7px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 12px;
  cursor: pointer;
}

.dsh-side-filter-tab[data-active='true'] {
  background: var(--dsw-alias-bg-base, transparent);
  border-color: var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.1));
  color: var(--dsw-alias-label-primary, inherit);
  font-weight: 500;
}

.dsh-side-batch-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.dsh-side-toast {
  padding: 6px 10px;
  border-radius: 8px;
  background: var(--dsw-alias-card-fill-hover, rgba(0, 0, 0, 0.05));
  color: var(--dsw-alias-label-primary, inherit);
  font-size: 12px;
}

.dsh-side-notes-list {
  flex: 1;
  overflow-y: auto;
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.dsh-side-note-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border-radius: 12px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.1));
  background: var(--dsw-alias-card-fill, transparent);
  transition: border-color 120ms ease;
}

.dsh-side-note-card[data-resolved='true'] {
  opacity: 0.72;
}

.dsh-side-note-card:hover {
  border-color: var(--dsw-alias-border-l4, rgba(0, 0, 0, 0.18));
}

.dsh-side-note-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: 11px;
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-side-note-badges {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex-wrap: wrap;
}

.dsh-side-badge {
  display: inline-flex;
  align-items: center;
  height: 19px;
  padding: 0 7px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 500;
}

.dsh-side-badge--comment {
  background: color-mix(in srgb, var(--dsw-alias-state-business-primary, #4176e6) 15%, transparent);
  color: var(--dsw-alias-state-business-primary, #4176e6);
}

.dsh-side-badge--fix {
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #ef4444) 14%, transparent);
  color: var(--dsw-alias-state-error-primary, #ef4444);
}

.dsh-side-badge--question {
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #f59e0b) 18%, transparent);
  color: var(--dsw-alias-state-warn-label, #dd8629);
}

.dsh-side-badge--note {
  background: color-mix(in srgb, var(--dsw-alias-state-done-primary, #7c3aed) 14%, transparent);
  color: var(--dsw-alias-state-done-primary, #7c3aed);
}

.dsh-side-badge--parent {
  background: var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, 0.06));
  color: var(--dsw-alias-label-secondary, inherit);
}

.dsh-side-note-comment {
  font-size: 13px;
  line-height: 1.5;
  color: var(--dsw-alias-label-primary, inherit);
  white-space: pre-wrap;
  word-break: break-word;
}

.dsh-side-note-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.dsh-side-mini-btn {
  height: 23px;
  padding: 0 8px;
  border-radius: 6px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.1));
  background: var(--dsw-alias-bg-base, transparent);
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 11px;
  cursor: pointer;
}

.dsh-side-mini-btn:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, 0.06));
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-side-mini-btn--danger:hover {
  color: var(--dsw-alias-state-error-primary, #ef4444);
  background: var(--dsw-alias-interactive-bg-hover-danger, rgba(236, 19, 19, 0.06));
}

/* Codex-style Composer Dock chip & portaled preview card */
.dsh-side-dock-row {
  box-sizing: border-box;
  flex: none;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  width: calc(100% - var(--dsh-composer-side-clearance, 0px) - var(--dsh-composer-side-clearance, 0px));
  max-width: var(--dsh-composer-card-max-width, 100%);
  margin: 0 auto;
  padding: 2px 0 0;
}

.dsh-side-dock-chip {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 34px;
  padding: 0 7px 0 11px;
  border-radius: 10px;
  border: 1px solid var(--dsw-alias-border-l3, rgba(128, 128, 128, 0.25));
  background: var(--dsw-alias-bg-layer-2, var(--dsw-alias-card-fill, transparent));
  color: var(--dsw-alias-label-primary, inherit);
  font-size: clamp(13px, calc(var(--dsh-content-font-size, 14px) * 0.7), 15px);
  font-weight: 500;
  cursor: pointer;
  user-select: none;
  transition: background-color 120ms ease, border-color 120ms ease;
}

.dsh-side-dock-chip:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(128, 128, 128, 0.12));
  border-color: var(--dsw-alias-border-l4, rgba(128, 128, 128, 0.35));
}

.dsh-side-dock-chip-text {
  line-height: 1;
}

.dsh-side-dock-chip-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: var(--dsw-alias-label-secondary, rgba(128, 128, 128, 0.35));
  color: var(--dsw-alias-bg-base, #111111);
  font-size: 14px;
  line-height: 1;
  font-weight: 700;
  cursor: pointer;
  transition: opacity 120ms ease;
}

.dsh-side-dock-chip-close:hover {
  opacity: 0.85;
}

.dsh-side-dock-send-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 34px;
  padding: 0 12px;
  border: none;
  border-radius: 10px;
  background: var(--dsw-alias-button-info-fill, var(--dsw-alias-state-business-primary, #4176e6));
  color: var(--dsw-alias-label-on-color, #ffffff);
  font-size: clamp(13px, calc(var(--dsh-content-font-size, 14px) * 0.68), 14px);
  font-weight: 500;
  cursor: pointer;
  transition: opacity 120ms ease, background-color 120ms ease;
}

.dsh-side-dock-send-btn:hover:not(:disabled) {
  background: var(--dsw-alias-button-info-hover, var(--dsw-alias-state-business-primary, #4176e6));
}

.dsh-side-dock-send-btn:disabled {
  opacity: 0.5;
  cursor: default;
}

/* Active Send button overlay aligned pixel-for-pixel over DSH's disabled bottom-right ↑ button */
.dsh-side-native-send-overlay {
  position: fixed;
  z-index: 1210;
  display: grid;
  place-items: center;
  padding: 0;
  border: none;
  border-radius: 999px;
  background: var(--dsw-alias-button-info-fill, #4176e6);
  color: var(--dsw-alias-label-on-color, #ffffff);
  cursor: pointer;
  transition: background-color 110ms ease, transform 90ms ease;
}

.dsh-side-native-send-overlay:hover:not(:disabled) {
  background: var(--dsw-alias-button-info-hover, #5889f0);
}

.dsh-side-native-send-overlay:active:not(:disabled) {
  transform: scale(0.95);
}

.dsh-side-native-send-overlay:disabled {
  opacity: 0.7;
  cursor: default;
}

@keyframes dsh-side-spin {
  to { transform: rotate(360deg); }
}

.dsh-side-send-spinner {
  animation: dsh-side-spin 0.9s linear infinite;
}

.dsh-side-dock-card {
  position: fixed;
  z-index: 1300;
  display: flex;
  flex-direction: column;
  max-height: min(420px, 55vh);
  border-radius: 14px;
  border: 1px solid var(--dsw-alias-border-l3, rgba(128, 128, 128, 0.24));
  background: var(--dsw-alias-bg-layer-2, var(--dsw-alias-bg-base, #232324));
  color: var(--dsw-alias-label-primary, inherit);
  box-shadow: var(--dsw-elevation-prominent, 0 12px 34px rgba(0, 0, 0, 0.34));
  overflow: hidden;
}

.dsh-side-dock-list {
  overflow-y: auto;
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.dsh-side-dock-item {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.14));
}

.dsh-side-dock-item:last-child {
  padding-bottom: 0;
  border-bottom: none;
}

.dsh-side-dock-num {
  flex-shrink: 0;
  min-width: 18px;
  font-size: 13px;
  color: var(--dsw-alias-label-tertiary, inherit);
  padding-top: 1px;
}

.dsh-side-dock-content {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.dsh-side-dock-item-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.dsh-side-dock-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  color: var(--dsw-alias-label-secondary, inherit);
}

.dsh-side-dock-source {
  font-size: 11px;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--dsw-alias-interactive-bg-hover, rgba(128, 128, 128, 0.12));
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-side-dock-item-actions {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
}

.dsh-side-icon-btn--danger:hover {
  color: var(--dsw-alias-state-error-primary, #ef4444);
  background: var(--dsw-alias-interactive-bg-hover-danger, rgba(236, 19, 19, 0.1));
}

.dsh-side-dock-selected {
  font-size: clamp(14px, calc(var(--dsh-content-font-size, 14px) * 0.74), 16px);
  font-weight: 500;
  line-height: 1.45;
  color: var(--dsw-alias-label-primary, inherit);
  cursor: pointer;
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 76px;
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
}

.dsh-side-dock-selected:hover {
  text-decoration: underline;
  text-underline-offset: 2px;
}

.dsh-side-dock-comment {
  font-size: clamp(14px, calc(var(--dsh-content-font-size, 14px) * 0.74), 16px);
  font-weight: 500;
  line-height: 1.45;
  color: var(--dsw-alias-label-primary, inherit);
  white-space: pre-wrap;
  word-break: break-word;
}

.dsh-side-dock-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 14px;
  border-top: 1px solid var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.14));
  background: var(--dsw-alias-card-fill, transparent);
}

.dsh-side-dock-hint {
  font-size: 12px;
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-side-dock-footer-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

/* Codex-style sent-message annotation pill inside user bubble (Image 2) */
.dsh-side-sent-notes-wrap {
  display: inline-flex;
  align-items: center;
}

.dsh-side-sent-notes-wrap--block {
  display: flex;
  margin-bottom: 8px;
}

.dsh-side-sent-pill {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 34px;
  padding: 0 13px;
  border-radius: 999px;
  border: 1px solid var(--dsw-alias-border-l3, rgba(128, 128, 128, 0.28));
  background: var(--dsw-alias-bg-layer-2, var(--dsw-alias-card-fill, rgba(128, 128, 128, 0.14)));
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-size: clamp(13px, calc(var(--dsh-content-font-size, 14px) * 0.72), 16px);
  font-weight: 500;
  line-height: 1;
  cursor: pointer;
  transition: background-color 120ms ease, border-color 120ms ease;
}

.dsh-side-sent-pill:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(128, 128, 128, 0.22));
  border-color: var(--dsw-alias-border-l4, rgba(128, 128, 128, 0.4));
}

.dsh-side-sent-inline-chip {
  display: inline-flex;
  align-items: center;
  padding: 1px 7px;
  margin-right: 6px;
  border-radius: 999px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.22));
  font-size: 12px;
  color: var(--dsw-alias-label-secondary, inherit);
}

.dsh-side-sent-card {
  z-index: 1320;
}

/* Editable user message row (in-place rewind & edit) */
.dsh-side-user-row {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  width: 100%;
  min-width: 0;
}

.dsh-side-user-actions {
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  gap: 4px;
  margin-top: 4px;
  opacity: 0;
  transition: opacity 120ms ease;
}

.dsh-side-user-row:hover .dsh-side-user-actions,
.dsh-side-user-row:focus-within .dsh-side-user-actions {
  opacity: 1;
}

.dsh-side-user-clock {
  font-size: 11px;
  color: var(--dsw-alias-label-tertiary, inherit);
  margin-right: 4px;
}

.dsh-side-user-action-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
  cursor: pointer;
  transition: background-color 110ms ease, color 110ms ease;
}

.dsh-side-user-action-btn:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover, rgba(128, 128, 128, 0.14));
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-side-user-action-btn:disabled {
  opacity: 0.4;
  cursor: default;
}

.dsh-side-user-editor {
  width: min(680px, 100%);
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 14px;
  border-radius: 16px;
  border: 1px solid var(--dsw-alias-state-business-primary, #4176e6);
  background: var(--dsw-alias-bg-layer-2, var(--dsw-alias-card-fill, transparent));
  box-shadow: var(--dsw-elevation-panel, 0 6px 20px rgba(0, 0, 0, 0.16));
  box-sizing: border-box;
  transition: border-color 120ms ease, background-color 120ms ease, box-shadow 120ms ease;
}

.dsh-side-user-editor--dragover {
  border-style: dashed;
  border-color: var(--dsw-alias-state-business-primary, #4176e6);
  background: color-mix(in srgb, var(--dsw-alias-state-business-primary, #4176e6) 9%, var(--dsw-alias-bg-layer-2, transparent));
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--dsw-alias-state-business-primary, #4176e6) 24%, transparent);
}

.dsh-side-edit-drop-banner {
  padding: 5px 10px;
  border-radius: 8px;
  background: color-mix(in srgb, var(--dsw-alias-state-business-primary, #4176e6) 14%, transparent);
  color: var(--dsw-alias-state-business-primary, #4176e6);
  font-size: 12px;
  font-weight: 500;
  text-align: center;
}

.dsh-side-edit-file-chip {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  max-width: 240px;
  height: 44px;
  padding: 0 8px 0 10px;
  border-radius: 10px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.24));
  background: var(--dsw-alias-bg-layer-1, rgba(128, 128, 128, 0.08));
  color: var(--dsw-alias-label-primary, inherit);
  box-sizing: border-box;
}

.dsh-side-edit-file-icon {
  flex-shrink: 0;
  color: var(--dsw-alias-label-secondary, inherit);
}

.dsh-side-edit-file-info {
  display: flex;
  flex-direction: column;
  min-width: 0;
  flex: 1;
  gap: 1px;
}

.dsh-side-edit-file-name {
  font-size: 12px;
  font-weight: 500;
  line-height: 1.25;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-side-edit-file-meta {
  font-size: 10.5px;
  line-height: 1.2;
  color: var(--dsw-alias-label-tertiary, inherit);
  white-space: nowrap;
}

.dsh-side-edit-file-remove {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
  cursor: pointer;
  transition: background-color 110ms ease, color 110ms ease;
}

.dsh-side-edit-file-remove:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover-danger, rgba(239, 68, 68, 0.14));
  color: var(--dsw-alias-state-error-primary, #ef4444);
}

.dsh-side-edit-file-remove:disabled {
  opacity: 0.45;
  cursor: default;
}

.dsh-side-user-editor-tools {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px 10px;
  flex: 1 1 12rem;
  min-width: 0;
}

.dsh-side-edit-attach-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 28px;
  padding: 0 9px;
  border-radius: 8px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.24));
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 110ms ease, color 110ms ease, border-color 110ms ease;
}

.dsh-side-edit-attach-btn:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover, rgba(128, 128, 128, 0.12));
  border-color: var(--dsw-alias-border-l4, rgba(128, 128, 128, 0.36));
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-side-edit-attach-btn:disabled {
  opacity: 0.45;
  cursor: default;
}

.dsh-side-edit-at-glyph {
  font-size: 13px;
  font-weight: 600;
  line-height: 1;
}

.dsh-side-edit-refs {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.dsh-side-edit-ref-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 280px;
  height: 28px;
  padding: 0 5px 0 8px;
  border-radius: 8px;
  border: 1px solid color-mix(in srgb, var(--dsw-alias-state-business-primary, #4176e6) 32%, var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.24)));
  background: var(--dsw-alias-state-business-tertiary, color-mix(in srgb, var(--dsw-alias-state-business-primary, #4176e6) 11%, transparent));
  color: var(--dsw-alias-state-business-primary, #4176e6);
  font-size: 12px;
  font-weight: 500;
  box-sizing: border-box;
}

.dsh-side-edit-ref-chip .dsh-side-user-ref-icon {
  color: currentColor;
  opacity: 0.9;
}

.dsh-side-edit-ref-chip--plugin {
  border-color: color-mix(in srgb, #8b5cf6 36%, var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.24)));
  background: color-mix(in srgb, #8b5cf6 12%, transparent);
  color: #6d28d9;
}

body[data-ds-dark-theme] .dsh-side-edit-ref-chip--plugin {
  border-color: color-mix(in srgb, #a78bfa 40%, var(--dsw-alias-border-l2, rgba(255, 255, 255, 0.14)));
  background: color-mix(in srgb, #a78bfa 16%, transparent);
  color: #c4b5fd;
}

.dsh-side-edit-ref-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-side-edit-ref-remove {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: inherit;
  opacity: 0.72;
  cursor: pointer;
  transition: background-color 110ms ease, opacity 110ms ease, color 110ms ease;
}

.dsh-side-edit-ref-remove:hover:not(:disabled) {
  opacity: 1;
  background: var(--dsw-alias-interactive-bg-hover-danger, rgba(239, 68, 68, 0.14));
  color: var(--dsw-alias-state-error-primary, #ef4444);
}

.dsh-side-edit-ref-remove:disabled {
  opacity: 0.4;
  cursor: default;
}

.dsh-side-edit-images {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.dsh-side-edit-notes-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.dsh-side-edit-notes-chip {
  height: 30px;
  padding: 0 6px 0 10px;
  border-radius: 999px;
  font-size: 12.5px;
}

.dsh-side-edit-img-item {
  position: relative;
  width: 64px;
  height: 64px;
  flex-shrink: 0;
  border-radius: 10px;
  overflow: hidden;
  border: 1px solid var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.22));
  background: var(--dsw-alias-interactive-bg-hover, rgba(128, 128, 128, 0.1));
}

.dsh-side-edit-img-thumb {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.dsh-side-edit-img-placeholder {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  padding: 4px;
  box-sizing: border-box;
  font-size: 11px;
  text-align: center;
  color: var(--dsw-alias-label-secondary, inherit);
}

.dsh-side-edit-img-remove {
  position: absolute;
  top: 4px;
  right: 4px;
  z-index: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  padding: 0;
  border: 1px solid rgba(255, 255, 255, 0.28);
  border-radius: 50%;
  background: rgba(18, 18, 20, 0.78);
  color: #ffffff;
  cursor: pointer;
  transition: background-color 110ms ease, transform 90ms ease;
}

.dsh-side-edit-img-remove:hover:not(:disabled) {
  background: var(--dsw-alias-state-error-primary, #ef4444);
  border-color: transparent;
}

.dsh-side-edit-img-remove:active:not(:disabled) {
  transform: scale(0.92);
}

.dsh-side-edit-img-remove:disabled {
  opacity: 0.45;
  cursor: default;
}

.dsh-side-user-editor-textarea {
  width: 100%;
  min-height: 54px;
  max-height: 320px;
  padding: 0;
  border: none;
  outline: none;
  resize: vertical;
  background: transparent;
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-size: var(--dsh-content-font-size, 14px);
  line-height: 1.5;
  box-sizing: border-box;
}

.dsh-side-user-editor-footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 6px 8px;
}

.dsh-side-user-editor-hint,
.dsh-side-user-skill-status {
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 12px;
  line-height: 1.4;
}

.dsh-side-user-editor-hint {
  flex: 1 1 10rem;
}

.dsh-side-user-editor-actions {
  display: flex;
  gap: 8px;
}

.dsh-side-rewind-notice {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 10px;
  border-radius: 10px;
  border: 1px solid color-mix(in srgb, var(--dsw-alias-state-warn-primary, #f59e0b) 35%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #f59e0b) 10%, transparent);
  color: var(--dsw-alias-label-primary, inherit);
  font-size: 12px;
  line-height: 1.4;
}

.dsh-side-rewind-notice-header {
  display: flex;
  align-items: center;
  gap: 6px;
  font-weight: 500;
  color: var(--dsw-alias-state-warn-label, var(--dsw-alias-label-primary, inherit));
}

.dsh-side-rewind-notice-icon {
  flex-shrink: 0;
  color: var(--dsw-alias-state-warn-primary, #f59e0b);
}

.dsh-side-rewind-notice-title {
  min-width: 0;
}

.dsh-side-rewind-notice-list {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 6px;
}

.dsh-side-rewind-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 100%;
  padding: 1px 6px;
  border-radius: 6px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.22));
  background: var(--dsw-alias-bg-layer-1, rgba(128, 128, 128, 0.08));
  font-size: 11px;
  line-height: 1.5;
}

.dsh-side-rewind-chip-badge {
  flex-shrink: 0;
  font-weight: 600;
  color: var(--dsw-alias-state-warn-label, var(--dsw-alias-label-secondary, inherit));
}

.dsh-side-rewind-chip-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 220px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
}

.dsh-side-rewind-chip--more {
  color: var(--dsw-alias-label-secondary, inherit);
}

.dsh-side-rewind-notice-toggle {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
  user-select: none;
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 12px;
}

.dsh-side-rewind-notice-toggle input[type='checkbox'] {
  margin: 0;
  accent-color: var(--dsw-alias-state-business-primary, #4176e6);
  cursor: pointer;
}

.dsh-side-user-skill-popover {
  z-index: 1340;
  border-radius: 12px;
  border: 1px solid var(--dsw-alias-border-l3, rgba(128, 128, 128, 0.24));
  background: var(--dsw-alias-bg-layer-2, var(--dsw-alias-bg-base, #232326));
  box-shadow: var(--dsw-elevation-prominent, 0 10px 30px rgba(0, 0, 0, 0.34));
  padding: 4px;
  box-sizing: border-box;
}

.dsh-side-user-skill-popover .dsh-side-user-skill-status {
  padding: 6px 8px;
}

.dsh-side-user-skill-popover .dsh-side-user-skill-list {
  border: none;
  border-radius: 8px;
  max-height: min(240px, 34vh);
}

.dsh-side-user-skill-list {
  position: relative;
  min-width: 0;
  max-height: min(8.5rem, 24vh);
  padding: 2px;
  overflow-y: auto;
  overscroll-behavior: contain;
  border: 1px solid var(--dsw-alias-border-l2, var(--dsw-alias-border-l3));
  border-radius: 8px;
}

.dsh-side-user-skill-option {
  padding: 4px 8px;
  border-radius: 6px;
  color: var(--dsw-alias-label-primary, inherit);
  font-size: 13px;
  line-height: 1.4;
  overflow-wrap: anywhere;
  cursor: pointer;
}

.dsh-side-user-skill-option[aria-selected='true'] {
  background: var(--dsw-alias-state-business-subtle, var(--dsw-alias-interactive-bg-hover));
  font-weight: 600;
}

.dsh-side-user-skill-description {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 12px;
  font-weight: 400;
}

.dsh-side-user-skill-head {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.dsh-side-user-skill-badge {
  flex: none;
  padding: 0 5px;
  border-radius: 4px;
  background: var(--dsw-alias-interactive-bg-hover, rgba(128, 128, 128, 0.14));
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 10.5px;
  font-weight: 500;
  line-height: 16px;
}

.dsh-side-user-ref-popover .dsh-side-user-ref-list {
  max-height: min(300px, 42vh);
}

.dsh-side-user-ref-tabs {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 2px 4px 6px;
  margin-bottom: 2px;
  border-bottom: 1px solid var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.16));
}

.dsh-side-user-ref-tab {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 24px;
  padding: 0 8px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
  font-family: inherit;
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 100ms ease, color 100ms ease;
}

.dsh-side-user-ref-tab:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(128, 128, 128, 0.12));
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-side-user-ref-tab--active {
  background: var(--dsw-alias-state-business-subtle, var(--dsw-alias-interactive-bg-hover, rgba(65, 118, 230, 0.16)));
  color: var(--dsw-alias-label-primary, inherit);
  font-weight: 600;
}

.dsh-side-user-ref-tab-count {
  font-size: 10.5px;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-weight: 500;
}

.dsh-side-user-ref-section {
  padding: 5px 8px 2px;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 11px;
  font-weight: 500;
  line-height: 16px;
  user-select: none;
}

.dsh-side-user-ref-section:not(:first-child) {
  margin-top: 3px;
}

.dsh-side-user-ref-option {
  display: flex;
  align-items: center;
  gap: 7px;
  min-height: 32px;
  padding: 5px 8px;
  overflow-wrap: normal;
}

.dsh-side-user-ref-icon {
  flex: none;
  color: var(--dsw-alias-menu-icon, var(--dsw-alias-label-secondary, inherit));
}

.dsh-side-user-ref-name {
  flex: 0 1 auto;
  max-width: 56%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-side-user-ref-alias {
  flex: 0 1 auto;
  max-width: 24%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 11.5px;
  font-weight: 400;
}

.dsh-side-user-ref-meta {
  flex: 1 1 0;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  text-align: right;
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 11.5px;
  font-weight: 400;
}

.dsh-side-user-ref-drill-wrap {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-left: auto;
}

.dsh-side-user-ref-drill-key {
  display: none;
  padding: 0 4px;
  border-radius: 4px;
  background: var(--dsw-alias-interactive-bg-hover, rgba(128, 128, 128, 0.16));
  color: var(--dsw-alias-label-tertiary, inherit);
  font-family: inherit;
  font-size: 10px;
  line-height: 16px;
}

.dsh-side-user-ref-option[aria-selected='true'] .dsh-side-user-ref-drill-key {
  display: inline-flex;
}

.dsh-side-user-ref-drill-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
  cursor: pointer;
}

.dsh-side-user-ref-drill-btn:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(128, 128, 128, 0.18));
  color: var(--dsw-alias-label-primary, inherit);
}

/* Cmd+F / Ctrl+F in-session find bar */
.dsh-side-find-bar {
  position: fixed;
  z-index: 1280;
  display: flex;
  align-items: center;
  gap: 4px;
  height: 40px;
  padding: 0 8px 0 12px;
  box-sizing: border-box;
  border-radius: 12px;
  background: var(--dsw-alias-bg-layer-2, var(--dsw-alias-button-floating-fill, #262628));
  color: var(--dsw-alias-label-primary, inherit);
  border: 1px solid var(--dsw-alias-border-l3, rgba(255, 255, 255, 0.14));
  box-shadow: var(--dsw-elevation-prominent, 0 10px 28px rgba(0, 0, 0, 0.32));
}

.dsh-side-find-icon {
  flex-shrink: 0;
  color: var(--dsw-alias-label-tertiary, inherit);
  margin-right: 2px;
}

.dsh-side-find-input {
  flex: 1;
  min-width: 0;
  height: 100%;
  border: none;
  outline: none;
  background: transparent;
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-size: 13.5px;
}

.dsh-side-find-input::placeholder {
  color: var(--dsw-alias-label-tertiary, inherit);
}

.dsh-side-find-count {
  flex-shrink: 0;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: var(--dsw-alias-label-secondary, inherit);
  padding: 0 4px;
  white-space: nowrap;
}

.dsh-side-find-count--empty {
  color: var(--dsw-alias-state-error-primary, #f87171);
}

.dsh-side-find-btn {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 26px;
  height: 26px;
  padding: 0 5px;
  border: 1px solid transparent;
  border-radius: 7px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition: background-color 100ms ease, color 100ms ease, border-color 100ms ease;
}

.dsh-side-find-btn:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover, rgba(128, 128, 128, 0.16));
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-side-find-btn--active {
  background: var(--dsw-alias-state-business-subtle, rgba(65, 118, 230, 0.18));
  border-color: var(--dsw-alias-state-business-primary, #4176e6);
  color: var(--dsw-alias-state-business-primary, #4176e6);
}

.dsh-side-find-btn:disabled {
  opacity: 0.35;
  cursor: default;
}

/* Annotatable HTML preview frame */
.dsh-side-html-frame {
  display: block;
  width: 100%;
  height: 100%;
  min-height: 100%;
  border: none;
  background: #ffffff;
}

.dsh-side-html-status {
  padding: 24px 16px;
  font-size: 13px;
  color: var(--dsw-alias-label-secondary, #6b7280);
  text-align: center;
}

/* Document preview toolbar Annotate toggle (Codex-style) */
.dsh-side-doc-annotate-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 26px;
  padding: 0 9px;
  border-radius: 999px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.24));
  background: var(--dsw-alias-bg-layer-1, rgba(128, 128, 128, 0.08));
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 12px;
  font-weight: 500;
  line-height: 1;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
  transition: background-color 120ms ease, color 120ms ease, border-color 120ms ease;
}

.dsh-side-doc-annotate-btn:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(128, 128, 128, 0.16));
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-side-doc-annotate-btn--active {
  background: rgba(59, 130, 246, 0.18);
  border-color: rgba(59, 130, 246, 0.55);
  color: #3b82f6;
}

.dsh-side-doc-annotate-btn--active:hover {
  background: rgba(59, 130, 246, 0.25);
  color: #2563eb;
}

.dsh-side-doc-tooltip {
  position: fixed;
  z-index: 1350;
  max-width: 296px;
  padding: 9px 12px;
  border-radius: 12px;
  background: #232325;
  color: #f3f4f6;
  border: 1px solid rgba(255, 255, 255, 0.14);
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.36);
  font-size: 12.5px;
  line-height: 1.5;
  pointer-events: none;
}

.dsh-side-doc-kbd {
  display: inline-block;
  padding: 1px 6px;
  margin: 0 2px;
  border-radius: 5px;
  background: rgba(255, 255, 255, 0.16);
  color: #ffffff;
  font-family: inherit;
  font-size: 11.5px;
  font-weight: 500;
}

/* Transparent tracing paper overlay over document preview */
.dsh-side-doc-overlay {
  position: fixed;
  z-index: 1180;
  cursor: crosshair;
  overflow: hidden;
  user-select: none;
  touch-action: none;
  background: rgba(59, 130, 246, 0.02);
}

.dsh-side-doc-overlay--passthrough {
  pointer-events: none;
  background: transparent;
}

.dsh-side-doc-banner {
  position: absolute;
  top: 8px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 4;
  padding: 4px 11px;
  border-radius: 999px;
  background: rgba(24, 24, 27, 0.84);
  color: #f4f4f5;
  font-size: 11.5px;
  line-height: 1.3;
  white-space: nowrap;
  max-width: calc(100% - 20px);
  overflow: hidden;
  text-overflow: ellipsis;
  pointer-events: none;
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.22);
  border: 1px solid rgba(255, 255, 255, 0.12);
}

.dsh-side-doc-hover-box {
  position: absolute;
  pointer-events: none;
  border: 1.5px dashed #3b82f6;
  background: rgba(59, 130, 246, 0.09);
  border-radius: 4px;
  box-sizing: border-box;
}

.dsh-side-doc-hover-tag {
  position: absolute;
  top: -20px;
  left: 0;
  padding: 1px 6px;
  border-radius: 4px;
  background: #2563eb;
  color: #ffffff;
  font-size: 10.5px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  white-space: nowrap;
  max-width: 240px;
  overflow: hidden;
  text-overflow: ellipsis;
}

.dsh-side-doc-selection-box {
  position: absolute;
  pointer-events: none;
  border: 1.5px solid #2563eb;
  background: rgba(59, 130, 246, 0.1);
  border-radius: 3px;
  box-sizing: border-box;
}

.dsh-side-doc-selection-box--dim {
  background: rgba(59, 130, 246, 0.06);
  box-shadow: 0 0 0 9999px rgba(15, 23, 42, 0.24);
}

.dsh-side-doc-selection-box--draft {
  box-shadow: 0 0 0 9999px rgba(15, 23, 42, 0.24), 0 0 0 1px rgba(255, 255, 255, 0.5) inset;
}

.dsh-side-doc-size-badge {
  position: absolute;
  top: -22px;
  left: 0;
  padding: 2px 6px;
  border-radius: 5px;
  background: rgba(15, 23, 42, 0.88);
  color: #f8fafc;
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  white-space: nowrap;
  pointer-events: none;
}

.dsh-side-doc-resize-handle {
  position: absolute;
  width: 10px;
  height: 10px;
  border-radius: 999px;
  background: #ffffff;
  border: 2px solid #2563eb;
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.28);
  pointer-events: auto;
  z-index: 3;
}

.dsh-side-doc-resize-handle--nw { top: -5px; left: -5px; cursor: nwse-resize; }
.dsh-side-doc-resize-handle--ne { top: -5px; right: -5px; cursor: nesw-resize; }
.dsh-side-doc-resize-handle--sw { bottom: -5px; left: -5px; cursor: nesw-resize; }
.dsh-side-doc-resize-handle--se { bottom: -5px; right: -5px; cursor: nwse-resize; }

.dsh-side-doc-draft-badge {
  position: absolute;
  top: -7px;
  right: -7px;
  width: 14px;
  height: 14px;
  border-radius: 999px;
  background: #3b82f6;
  border: 2px solid #ffffff;
  box-shadow: 0 2px 6px rgba(37, 99, 235, 0.45);
}

.dsh-side-doc-draft-point {
  position: absolute;
  width: 18px;
  height: 18px;
  margin-left: -9px;
  margin-top: -9px;
  border-radius: 999px;
  background: #3b82f6;
  border: 2.5px solid #ffffff;
  box-shadow: 0 0 0 4px rgba(59, 130, 246, 0.28), 0 3px 10px rgba(37, 99, 235, 0.45);
  pointer-events: none;
}

/* Saved visual markers clipped inside the preview viewport */
.dsh-side-doc-markers-clip {
  position: fixed;
  z-index: 1175;
  overflow: hidden;
  pointer-events: none;
}

.dsh-side-doc-saved-box {
  position: absolute;
  pointer-events: none;
  border: 1.5px solid rgba(37, 99, 235, 0.85);
  background: rgba(59, 130, 246, 0.13);
  border-radius: 4px;
  box-sizing: border-box;
}

.dsh-side-doc-saved-pin {
  position: absolute;
  transform: translate(-50%, -50%);
  pointer-events: auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 22px;
  height: 22px;
  padding: 0 5px;
  border-radius: 999px;
  border: 2px solid #ffffff;
  background: #2563eb;
  color: #ffffff;
  font-size: 11px;
  font-weight: 700;
  line-height: 1;
  cursor: pointer;
  box-shadow: 0 2px 8px rgba(37, 99, 235, 0.42);
  transition: transform 100ms ease, background-color 100ms ease;
}

.dsh-side-doc-saved-pin:hover {
  transform: translate(-50%, -50%) scale(1.1);
  background: #1d4ed8;
}

.dsh-side-doc-capsule {
  z-index: 1260;
}

.dsh-side-doc-capsule-tag {
  flex-shrink: 0;
  max-width: 130px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  padding: 3px 8px;
  margin-left: 4px;
  border-radius: 999px;
  background: rgba(59, 130, 246, 0.2);
  color: #93c5fd;
  font-size: 11.5px;
  font-weight: 500;
}

.dsh-side-doc-marker-pop {
  position: fixed;
  z-index: 1270;
  width: 260px;
  padding: 10px 12px;
  border-radius: 12px;
  background: var(--dsw-alias-bg-layer-2, #262628);
  color: var(--dsw-alias-label-primary, #f4f4f5);
  border: 1px solid var(--dsw-alias-border-l3, rgba(255, 255, 255, 0.14));
  box-shadow: var(--dsw-elevation-prominent, 0 10px 28px rgba(0, 0, 0, 0.34));
  font-size: 12.5px;
}

.dsh-side-doc-marker-pop-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 4px;
}

.dsh-side-doc-marker-pop-src {
  font-size: 11.5px;
  color: var(--dsw-alias-label-secondary, #a1a1aa);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-side-doc-marker-pop-body {
  white-space: pre-wrap;
  word-break: break-word;
  line-height: 1.45;
}

.dsh-side-doc-marker-pop-excerpt {
  color: var(--dsw-alias-label-secondary, #a1a1aa);
  font-size: 12px;
  line-height: 1.4;
}

/* Composer dock visual thumbnail & annotated image toggle */
.dsh-side-dock-thumb-wrap {
  margin: 4px 0 6px;
  border-radius: 8px;
  overflow: hidden;
  border: 1px solid var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.22));
  background: rgba(0, 0, 0, 0.04);
  max-width: 220px;
}

.dsh-side-dock-thumb {
  display: block;
  width: 100%;
  max-height: 128px;
  object-fit: contain;
}

.dsh-side-dock-img-toggle {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--dsw-alias-label-secondary, inherit);
  cursor: pointer;
  user-select: none;
}

.dsh-side-dock-img-toggle input {
  margin: 0;
  accent-color: var(--dsw-alias-state-business-primary, #3b82f6);
  cursor: pointer;
}

.dsh-side-sent-location {
  font-size: 11.5px;
  color: var(--dsw-alias-label-tertiary, inherit);
  margin: 2px 0 4px;
  word-break: break-all;
}

/* Side chat live tab title & status indicator */
@keyframes dsh-side-spin {
  to { transform: rotate(360deg); }
}

@keyframes dsh-side-pulse {
  0%, 100% { opacity: 1; transform: scale(1); }
  50% { opacity: 0.55; transform: scale(0.86); }
}

.dsh-side-tab-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  max-width: 100%;
}

.dsh-side-tab-indicator {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  flex-shrink: 0;
}

.dsh-side-tab-glyph {
  opacity: 0.8;
}

.dsh-side-tab-spinner {
  width: 12px;
  height: 12px;
  border-radius: 50%;
  border: 1.75px solid color-mix(in srgb, var(--dsw-alias-state-business-primary, #3b82f6) 24%, transparent);
  border-top-color: var(--dsw-alias-state-business-primary, #3b82f6);
  animation: dsh-side-spin 0.8s linear infinite;
}

.dsh-side-tab-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
}

.dsh-side-tab-dot--warn {
  background: var(--dsw-alias-state-warn-primary, #f59e0b);
  animation: dsh-side-pulse 1.4s ease-in-out infinite;
}

.dsh-side-tab-dot--error {
  background: var(--dsw-alias-state-error-primary, #ef4444);
}

.dsh-side-tab-title-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}

/* Side chat assistant action: insert reply into main conversation */
.dsh-side-assistant-insert-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
  cursor: pointer;
  transition: background-color 120ms ease, color 120ms ease;
}

.dsh-side-assistant-insert-btn:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(128, 128, 128, 0.14));
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-side-assistant-insert-btn--done {
  color: var(--dsw-alias-state-success-primary, #16a34a);
}

/* Prompt Suggestions Liquid Glass: Light = Scheme H (Obsidian Champagne), Dark = Scheme F (Aurora Prism) */
@keyframes dsh-side-chip-hop {
  from { opacity: 0; transform: translateY(6px) scale(0.985); }
  to { opacity: 1; transform: translateY(0) scale(1); }
}

.dsh-side-suggestions-bar {
  box-sizing: border-box;
  flex: none;
  display: flex;
  align-items: center;
  gap: 8px;
  width: calc(100% - var(--dsh-composer-side-clearance, 0px) - var(--dsh-composer-side-clearance, 0px));
  max-width: var(--dsh-composer-card-max-width, 100%);
  margin: 0 auto 6px;
  padding: 2px 2px 0;
}

.dsh-side-suggestions-rail {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 7px;
  flex: 1 1 auto;
  min-width: 0;
}

.dsh-side-suggestion-chip {
  /* Light Mode -> Scheme H: Obsidian Champagne Liquid Glass */
  --lg-tint: linear-gradient(180deg, rgba(255, 253, 249, 0.9), rgba(248, 244, 236, 0.76));
  --lg-border-bg: linear-gradient(135deg, rgba(160, 128, 78, 0.3), rgba(120, 96, 60, 0.16), rgba(188, 154, 96, 0.24));
  --lg-edge: rgba(255, 253, 248, 0.8);
  --lg-band: rgba(255, 255, 255, 0.96);
  --lg-hairline: rgba(120, 96, 60, 0.14);
  --lg-glow-top: rgba(255, 255, 255, 0.92);
  --lg-glow-bottom: rgba(248, 240, 224, 0.45);
  --lg-inner-depth: rgba(90, 70, 40, 0.045);
  position: relative;
  isolation: isolate;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: min(320px, 100%);
  min-height: 32px;
  padding: 5px 13px;
  border-radius: 11px;
  border: none;
  background: transparent;
  box-shadow: 0 2px 9px rgba(90, 70, 40, 0.08), 0 0.5px 1.5px rgba(90, 70, 40, 0.07);
  color: #3a342c;
  font: inherit;
  font-size: clamp(12.5px, calc(var(--dsh-content-font-size, 14px) * 0.86), 13.5px);
  font-weight: 450;
  line-height: 1.35;
  cursor: pointer;
  user-select: none;
  box-sizing: border-box;
  animation: dsh-side-chip-hop 260ms cubic-bezier(0.34, 1.45, 0.64, 1) both;
  transition: color 140ms ease, box-shadow 150ms ease, transform 140ms cubic-bezier(0.22, 1, 0.36, 1);
}

.dsh-side-lg-frost-core {
  background: var(--lg-tint);
  transition: background 150ms ease;
}

.dsh-side-lg-border {
  padding: 1px;
  background: var(--lg-border-bg);
  box-sizing: border-box;
  -webkit-mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0);
  -webkit-mask-composite: xor;
  mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0);
  mask-composite: exclude;
}

.dsh-side-lg-rim {
  box-shadow:
    inset 1px 0 0 var(--lg-edge),
    inset -1px 0 0 var(--lg-edge),
    inset 0 1px 0 var(--lg-band),
    inset 0 -1px 0 var(--lg-band),
    inset 0 3px 4px -1.5px var(--lg-glow-top),
    inset 0 -3px 4px -1.5px var(--lg-glow-bottom),
    inset 0 0 5px var(--lg-inner-depth);
}

.dsh-side-lg-band {
  background: linear-gradient(
    to bottom,
    var(--lg-band) 0px,
    var(--lg-band) 2px,
    color-mix(in srgb, var(--lg-band) 36%, transparent) 7px,
    transparent 15px,
    transparent calc(100% - 15px),
    color-mix(in srgb, var(--lg-band) 32%, transparent) calc(100% - 7px),
    var(--lg-band) calc(100% - 2px),
    var(--lg-band) 100%
  );
}

.dsh-side-suggestion-chip:hover:not(:disabled) {
  --lg-tint: linear-gradient(180deg, rgba(255, 254, 251, 0.96), rgba(250, 245, 235, 0.88));
  --lg-border-bg: linear-gradient(135deg, rgba(188, 146, 78, 0.52), rgba(140, 110, 62, 0.34), rgba(206, 166, 98, 0.48));
  --lg-glow-top: rgba(255, 255, 255, 0.98);
  box-shadow: 0 4px 14px rgba(90, 70, 40, 0.13), 0 0.5px 1.5px rgba(90, 70, 40, 0.1);
  color: #1f1b16;
  transform: translateY(-0.5px);
}

.dsh-side-suggestion-chip:active:not(:disabled) {
  transform: scale(0.985);
}

/* Dark Mode -> Scheme F: Aurora Prism Liquid Glass (chromatic dispersion rim) */
body[data-ds-dark-theme] .dsh-side-suggestion-chip {
  --lg-tint: linear-gradient(180deg, rgba(34, 36, 46, 0.72), rgba(22, 23, 31, 0.8));
  --lg-border-bg: linear-gradient(135deg, rgba(147, 197, 253, 0.42), rgba(196, 181, 253, 0.36), rgba(103, 232, 249, 0.32), rgba(255, 255, 255, 0.14));
  --lg-edge: rgba(255, 255, 255, 0.1);
  --lg-band: rgba(216, 228, 255, 0.28);
  --lg-glow-top: rgba(255, 255, 255, 0.16);
  --lg-glow-bottom: rgba(147, 197, 253, 0.08);
  --lg-inner-depth: rgba(0, 0, 0, 0.26);
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.38);
  color: #e2e6ef;
}

body[data-ds-dark-theme] .dsh-side-suggestion-chip:hover:not(:disabled) {
  --lg-tint: linear-gradient(180deg, rgba(42, 45, 58, 0.8), rgba(26, 28, 39, 0.86));
  --lg-border-bg: linear-gradient(135deg, rgba(147, 197, 253, 0.65), rgba(196, 181, 253, 0.58), rgba(103, 232, 249, 0.54), rgba(255, 255, 255, 0.24));
  --lg-band: rgba(224, 236, 255, 0.42);
  --lg-glow-top: rgba(255, 255, 255, 0.22);
  box-shadow: 0 5px 18px rgba(0, 0, 0, 0.46), 0 0 12px rgba(129, 140, 248, 0.14);
  color: #ffffff;
}

.dsh-side-suggestion-chip--split {
  padding: 0;
  gap: 0;
  cursor: default;
}

/* Picked (Shift multi-select): Light = Scheme H (Deep Obsidian Champagne), Dark = Scheme F (Aurora Prism Indigo) */
.dsh-side-suggestion-chip--picked {
  --lg-tint: linear-gradient(180deg, rgba(36, 31, 24, 0.9), rgba(18, 15, 12, 0.95));
  --lg-border-bg: linear-gradient(135deg, rgba(236, 198, 132, 0.86), rgba(196, 154, 84, 0.72), rgba(245, 214, 156, 0.82));
  --lg-edge: rgba(253, 230, 184, 0.18);
  --lg-band: rgba(253, 230, 184, 0.36);
  --lg-glow-top: rgba(253, 230, 184, 0.24);
  --lg-glow-bottom: rgba(236, 198, 132, 0.1);
  --lg-inner-depth: rgba(0, 0, 0, 0.36);
  box-shadow: 0 5px 16px rgba(28, 23, 18, 0.28), 0 1px 3px rgba(28, 23, 18, 0.22);
  color: #fffaf0;
  font-weight: 500;
}

.dsh-side-suggestion-chip--picked:hover {
  --lg-tint: linear-gradient(180deg, rgba(44, 38, 29, 0.93), rgba(22, 18, 14, 0.97));
  --lg-border-bg: linear-gradient(135deg, rgba(248, 216, 154, 0.95), rgba(214, 172, 98, 0.85), rgba(253, 230, 184, 0.92));
  --lg-band: rgba(253, 230, 184, 0.48);
  --lg-glow-top: rgba(253, 230, 184, 0.32);
  box-shadow: 0 6px 18px rgba(28, 23, 18, 0.34), 0 1px 3px rgba(28, 23, 18, 0.26);
  color: #fffdf7;
}

body[data-ds-dark-theme] .dsh-side-suggestion-chip--picked {
  --lg-tint: linear-gradient(135deg, rgba(35, 33, 76, 0.88), rgba(22, 38, 68, 0.92));
  --lg-border-bg: linear-gradient(135deg, rgba(125, 211, 252, 0.88), rgba(192, 132, 252, 0.88), rgba(129, 140, 248, 0.88));
  --lg-edge: rgba(196, 181, 253, 0.22);
  --lg-band: rgba(224, 231, 255, 0.42);
  --lg-glow-top: rgba(255, 255, 255, 0.26);
  --lg-glow-bottom: rgba(125, 211, 252, 0.14);
  --lg-inner-depth: rgba(0, 0, 0, 0.28);
  box-shadow: 0 6px 20px rgba(99, 102, 241, 0.32), 0 0 14px rgba(168, 85, 247, 0.2);
  color: #ffffff;
}

body[data-ds-dark-theme] .dsh-side-suggestion-chip--picked:hover {
  --lg-tint: linear-gradient(135deg, rgba(44, 41, 94, 0.92), rgba(27, 46, 82, 0.95));
  --lg-border-bg: linear-gradient(135deg, rgba(165, 243, 252, 0.96), rgba(216, 180, 254, 0.96), rgba(165, 180, 252, 0.96));
  --lg-band: rgba(238, 242, 255, 0.56);
  --lg-glow-top: rgba(255, 255, 255, 0.34);
  box-shadow: 0 7px 22px rgba(99, 102, 241, 0.4), 0 0 16px rgba(168, 85, 247, 0.28);
  color: #ffffff;
}

.dsh-side-suggestion-main {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  flex: 1 1 auto;
  padding: 5px 11px;
  border: none;
  border-radius: 11px 0 0 11px;
  background: transparent;
  color: inherit;
  font: inherit;
  line-height: inherit;
  text-align: left;
  cursor: pointer;
}

.dsh-side-suggestion-check {
  flex-shrink: 0;
  color: #f3c978;
}

body[data-ds-dark-theme] .dsh-side-suggestion-check {
  color: #a5f3fc;
}

.dsh-side-suggestion-text {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}

.dsh-side-suggestion-send {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  align-self: stretch;
  width: 28px;
  padding: 0;
  border: none;
  border-radius: 0 11px 11px 0;
  border-left: 1px solid rgba(120, 96, 60, 0.16);
  background: transparent;
  color: #786852;
  cursor: pointer;
  flex-shrink: 0;
  transition: background-color 110ms ease, color 110ms ease;
}

body[data-ds-dark-theme] .dsh-side-suggestion-send {
  border-left-color: rgba(255, 255, 255, 0.12);
  color: #9ca3af;
}

.dsh-side-suggestion-chip--picked .dsh-side-suggestion-send {
  border-left-color: rgba(243, 201, 120, 0.28);
  color: #fde6b8;
}

body[data-ds-dark-theme] .dsh-side-suggestion-chip--picked .dsh-side-suggestion-send {
  border-left-color: rgba(255, 255, 255, 0.22);
  color: #e0e7ff;
}

.dsh-side-suggestion-send:hover:not(:disabled) {
  background: rgba(120, 96, 60, 0.1);
  color: #2c2418;
}

body[data-ds-dark-theme] .dsh-side-suggestion-send:hover:not(:disabled),
.dsh-side-suggestion-chip--picked .dsh-side-suggestion-send:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.16);
  color: #ffffff;
}

.dsh-side-suggestion-send:disabled,
.dsh-side-suggestion-main:disabled,
.dsh-side-suggestion-chip:disabled {
  opacity: 0.55;
  cursor: default;
}

.dsh-side-suggestions-dismiss {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--dsw-alias-label-tertiary, inherit);
  cursor: pointer;
  opacity: 0.7;
  transition: background-color 110ms ease, color 110ms ease, opacity 110ms ease;
}

.dsh-side-suggestions-dismiss:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(128, 128, 128, 0.14));
  color: var(--dsw-alias-label-primary, inherit);
  opacity: 1;
}

.dsh-side-suggestion-tooltip {
  position: fixed;
  z-index: 1360;
  max-width: min(340px, calc(100vw - 24px));
  padding: 8px 11px;
  border-radius: 10px;
  border: 1px solid rgba(15, 17, 21, 0.12);
  background: rgba(255, 255, 255, 0.86);
  -webkit-backdrop-filter: blur(16px) saturate(150%);
  backdrop-filter: blur(16px) saturate(150%);
  color: var(--dsw-alias-label-primary, #f4f4f5);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.9),
    0 10px 28px rgba(15, 17, 21, 0.14);
  pointer-events: none;
  word-break: break-word;
  white-space: pre-wrap;
}

body[data-ds-dark-theme] .dsh-side-suggestion-tooltip {
  border-color: rgba(255, 255, 255, 0.16);
  background: rgba(30, 32, 38, 0.84);
  color: #f4f4f5;
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.12),
    0 12px 32px rgba(0, 0, 0, 0.45);
}

.dsh-side-suggestion-tooltip-title {
  font-size: 12.5px;
  line-height: 1.4;
  font-weight: 500;
  color: var(--dsw-alias-label-primary, inherit);
}

.dsh-side-suggestion-tooltip-hint {
  margin-top: 3px;
  font-size: 11px;
  line-height: 1.35;
  color: var(--dsw-alias-label-tertiary, inherit);
}

/* General Settings row for Prompt Suggestions toggle */
.dsh-side-settings-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 10px 0;
}

.dsh-side-settings-left {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
  flex: 1;
}

.dsh-side-settings-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  border-radius: 9px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.2));
  background: var(--dsw-alias-bg-layer-2, rgba(128, 128, 128, 0.08));
  color: var(--dsw-alias-label-secondary, inherit);
  flex-shrink: 0;
}

.dsh-side-settings-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.dsh-side-settings-title {
  font-size: 14px;
  font-weight: 500;
  color: var(--dsw-alias-label-primary, inherit);
  line-height: 1.35;
}

.dsh-side-settings-desc {
  font-size: 12.5px;
  color: var(--dsw-alias-label-secondary, inherit);
  line-height: 1.4;
}

.dsh-side-switch {
  position: relative;
  display: inline-flex;
  align-items: center;
  width: 38px;
  height: 22px;
  padding: 2px;
  border: 1px solid var(--dsw-alias-border-l3, rgba(128, 128, 128, 0.3));
  border-radius: 999px;
  background: var(--dsw-alias-bg-layer-1, rgba(128, 128, 128, 0.25));
  cursor: pointer;
  flex-shrink: 0;
  box-sizing: border-box;
  transition: background-color 140ms ease, border-color 140ms ease;
}

.dsh-side-switch--on {
  border-color: transparent;
  background: var(--dsw-alias-state-business-primary, #4176e6);
}

.dsh-side-switch-thumb {
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: #ffffff;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.25);
  transform: translateX(0);
  transition: transform 140ms ease;
}

.dsh-side-switch--on .dsh-side-switch-thumb {
  transform: translateX(16px);
}
`;
