/**
 * Loads docs/legal/*.md into legal_mgt.LegalDocument as DRAFTS (not published).
 * Re-running updates a draft's text; a published version is never changed (its text is what
 * people accepted). Publishing is a separate, deliberate step (terms plan, Phase 5).
 *
 * Usage: npm run legal:seed
 */
import 'dotenv/config';
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { PrismaClient } from '@prisma/client';
import { parseLegalDocument } from '../src/legal/legal-documents';

async function main() {
  const dir = join(__dirname, '..', 'docs', 'legal');
  const docs = readdirSync(dir)
    .filter((f) => f.endsWith('.md') && f.toLowerCase() !== 'readme.md')
    .map((f) => parseLegalDocument(f, readFileSync(join(dir, f), 'utf8')));

  const prisma = new PrismaClient();
  try {
    for (const d of docs) {
      const existing = await prisma.legalDocument.findUnique({
        where: { type_version: { type: d.type, version: d.version } },
      });
      const data = {
        title: d.title,
        content: d.content,
        content_hash: d.contentHash,
        is_material: d.isMaterial,
        subprocessors: d.subprocessors,
        change_summary: d.changeSummary,
      };
      if (!existing) {
        await prisma.legalDocument.create({ data: { type: d.type, version: d.version, ...data } });
        console.log(`created draft  ${d.type} ${d.version}`);
      } else if (existing.published_at) {
        if (existing.content_hash !== d.contentHash) {
          console.warn(`SKIPPED        ${d.type} ${d.version} is published; its text can't change. Make a new version instead.`);
        } else console.log(`unchanged      ${d.type} ${d.version} (published)`);
      } else if (existing.content_hash !== d.contentHash) {
        await prisma.legalDocument.update({ where: { id: existing.id }, data });
        console.log(`updated draft  ${d.type} ${d.version}`);
      } else console.log(`unchanged      ${d.type} ${d.version} (draft)`);
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
