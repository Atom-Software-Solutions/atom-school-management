/**
 * Bundles docs/help/*.md into src/assistant/help-index.json for the "Ask Atom" chat.
 * Run: npm run help:build   (fails on a malformed article)
 */
import { readdirSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { buildHelpIndex } from '../src/assistant/help-articles';

const root = join(__dirname, '..');
const helpDir = join(root, 'docs', 'help');
const outFile = join(root, 'src', 'assistant', 'help-index.json');

const files: Record<string, string> = {};
for (const f of readdirSync(helpDir)) {
  if (f.endsWith('.md')) files[f] = readFileSync(join(helpDir, f), 'utf8');
}

const index = buildHelpIndex(files);
writeFileSync(outFile, JSON.stringify(index, null, 2) + '\n');
console.log(`help index ${index.version}: ${index.articles.length} articles -> ${outFile}`);
