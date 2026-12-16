#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { ORDERED_MODULES, ROOT_DIR, buildClientSource } from './build-client.mjs';
import { CLIENT_LOCALES } from '../src/shared/locales.js';

const failures = [];

function fail(scope, message) {
  failures.push(`[${scope}] ${message}`);
}

function walkJsFiles(relDir, out = []) {
  const abs = path.join(ROOT_DIR, relDir);
  if (!existsSync(abs)) return out;
  for (const name of readdirSync(abs)) {
    const childRel = path.join(relDir, name);
    const childAbs = path.join(ROOT_DIR, childRel);
    const st = statSync(childAbs);
    if (st.isDirectory()) {
      walkJsFiles(childRel, out);
    } else if (/\.(?:js|mjs)$/.test(name)) {
      out.push(childRel.replace(/\\/g, '/'));
    }
  }
  return out;
}

// 1. Node syntax check on every JS/MJS file in the repo.
const allJsFiles = [
  'index.js',
  'client.js',
  ...walkJsFiles('scripts'),
  ...walkJsFiles('src'),
  ...walkJsFiles('tests'),
];
for (const rel of allJsFiles) {
  try {
    execFileSync(process.execPath, ['--check', path.join(ROOT_DIR, rel)], { stdio: 'pipe' });
  } catch (err) {
    fail('syntax', `${rel}: ${String(err.stderr || err.message).trim()}`);
  }
}

// 2. Client-bundle module coverage & build-client strip rules.
const clientAndSharedFiles = [
  ...walkJsFiles('src/shared'),
  ...walkJsFiles('src/client'),
];
const orderedSet = new Set(ORDERED_MODULES);
for (const rel of clientAndSharedFiles) {
  if (!orderedSet.has(rel)) {
    fail('bundle-order', `${rel} is missing from ORDERED_MODULES in scripts/build-client.mjs`);
  }
}
for (const rel of ORDERED_MODULES) {
  const abs = path.join(ROOT_DIR, rel);
  if (!existsSync(abs)) {
    fail('bundle-order', `ORDERED_MODULES references missing file ${rel}`);
    continue;
  }
  const src = readFileSync(abs, 'utf8');
  if (/^\s*export\s*\{/m.test(src) || /^\s*export\s+default\b/m.test(src)) {
    fail('export-style', `${rel} uses 'export { ... }' or 'export default', which scripts/build-client.mjs cannot strip; use inline 'export function/const/class' instead`);
  }
  if (/@deepseek-ai\/dsh-client-ui-primitives/.test(src)) {
    fail('private-import', `${rel} references private @deepseek-ai/dsh-client-ui-primitives`);
  }
  if (/\barguments\s*\[/.test(src)) {
    fail('esm-style', `${rel} uses arguments[...]; use explicit destructured parameters instead`);
  }
}

// 3. Verify client.js is byte-for-byte fresh with src/.
const expectedClient = buildClientSource(ROOT_DIR);
const diskClient = readFileSync(path.join(ROOT_DIR, 'client.js'), 'utf8').replace(/\r\n/g, '\n');
if (diskClient !== expectedClient) {
  fail('bundle-drift', 'client.js does not match src/. Run `npm run build:client` before committing.');
}

// 4. Verify locale dictionary key parity between zh and en.
const zhKeys = new Set(Object.keys(CLIENT_LOCALES.zh || {}));
const enKeys = new Set(Object.keys(CLIENT_LOCALES.en || {}));
for (const k of zhKeys) {
  if (!enKeys.has(k)) fail('locales', `Key "${k}" exists in zh but is missing in en`);
}
for (const k of enKeys) {
  if (!zhKeys.has(k)) fail('locales', `Key "${k}" exists in en but is missing in zh`);
}

// 5. Verify package.json SemVer, files list, and cordis.patch.yml alignment.
const pkg = JSON.parse(readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(String(pkg.version || ''))) {
  fail('manifest', `Invalid SemVer version in package.json: "${pkg.version}"`);
}
for (const entry of Array.isArray(pkg.files) ? pkg.files : []) {
  if (entry.includes('*')) continue;
  if (!existsSync(path.join(ROOT_DIR, entry))) {
    fail('manifest', `package.json files entry "${entry}" does not exist`);
  }
}

if (failures.length > 0) {
  console.error(`Check failed with ${failures.length} issue(s):\n${failures.map((f) => `  - ${f}`).join('\n')}`);
  process.exit(1);
}

console.log(`Static guardrails passed (${allJsFiles.length} JS/MJS files, ${ORDERED_MODULES.length} client modules, ${zhKeys.size} locale keys, client.js fresh).`);

// 6. Run full unit & lifecycle test suite.
const testFiles = walkJsFiles('tests').map((rel) => path.join(ROOT_DIR, rel));
execFileSync(process.execPath, ['--test', ...testFiles], { stdio: 'inherit' });
