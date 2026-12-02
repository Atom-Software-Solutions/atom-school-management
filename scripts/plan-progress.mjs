#!/usr/bin/env node
/**
 * Writes a progress line under the title of each implementation plan:
 *   > **Progress: 38%** · 44 of 115 tasks done · auto-updated by `npm run plans:progress`
 * Tasks are Markdown checkboxes (`- [ ]` / `- [x]`), ignoring any inside ``` code blocks.
 *
 * Usage: node scripts/plan-progress.mjs [dir ...]   (default: the plan folder of this repo)
 *        add --check to fail instead of writing when a line is out of date (for CI).
 */
import { readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const check = args.includes('--check');
const dirs = args.filter((a) => a !== '--check');
if (dirs.length === 0) dirs.push(...['docs', 'implementation plans'].filter((d) => existsSync(d)));

const isPlan = (name) => /\.md$/i.test(name) && /(PLAN|IMPLEMENTATION)/i.test(name);
const MARKER = 'auto-updated by `npm run plans:progress`';

export function countTasks(text) {
  let inFence = false;
  let done = 0;
  let total = 0;
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*```/.test(line)) inFence = !inFence;
    if (inFence) continue;
    const m = /^\s*[-*] \[([ xX])\]/.exec(line);
    if (!m) continue;
    total++;
    if (m[1] !== ' ') done++;
  }
  return { done, total };
}

export function progressLine({ done, total }) {
  const pct = total === 0 ? 0 : Math.floor((done / total) * 100);
  return `> **Progress: ${pct}%** · ${done} of ${total} tasks done · ${MARKER}`;
}

export function applyProgress(text) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  const counts = countTasks(text);
  const line = progressLine(counts);
  const existing = lines.findIndex((l) => l.includes(MARKER));
  if (existing >= 0) {
    lines[existing] = line;
  } else {
    const h1 = lines.findIndex((l) => /^# /.test(l));
    lines.splice(h1 + 1, 0, '', line);
  }
  return { text: lines.join(eol), counts };
}

let stale = 0;
for (const dir of dirs) {
  for (const name of readdirSync(dir).filter(isPlan).sort()) {
    const file = join(dir, name);
    const before = readFileSync(file, 'utf8');
    const { text, counts } = applyProgress(before);
    if (counts.total === 0) {
      console.log(`  -   ${file} (no checkboxes, skipped)`);
      continue;
    }
    const pct = Math.floor((counts.done / counts.total) * 100);
    console.log(`${String(pct).padStart(3)}%  ${file} (${counts.done}/${counts.total})`);
    if (text !== before) {
      if (check) stale++;
      else writeFileSync(file, text);
    }
  }
}
if (check && stale) {
  console.error(`${stale} plan(s) have an out-of-date progress line. Run: npm run plans:progress`);
  process.exit(1);
}
