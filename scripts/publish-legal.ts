/**
 * Publishes a version of one or more legal documents (after `npm run legal:seed`).
 * Publishing starts the 1-month grace for existing schools/users from the effective date.
 * A published version's text can never change; publish a new version instead.
 *
 * Usage:
 *   npm run legal:publish -- --version 2026-11-30 --types TERMS_OF_SERVICE,DPA [--effective 2026-12-01]
 *   (--effective defaults to now; add --remove-drafts to delete other unpublished drafts of those types)
 */
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { LEGAL_DOCUMENT_TYPES, type LegalDocumentType } from '../src/legal/legal-documents';

function arg(name: string) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const version = arg('version');
  const types = (arg('types') ?? '')
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean) as LegalDocumentType[];
  const effective = arg('effective') ? new Date(arg('effective')!) : new Date();
  if (!version || !types.length) throw new Error('--version and --types are required');
  for (const t of types) if (!LEGAL_DOCUMENT_TYPES.includes(t)) throw new Error(`unknown type ${t}`);
  if (Number.isNaN(effective.getTime())) throw new Error('bad --effective date');

  const prisma = new PrismaClient();
  try {
    for (const type of types) {
      const doc = await prisma.legalDocument.findUnique({ where: { type_version: { type, version } } });
      if (!doc) throw new Error(`${type} ${version} not found; run npm run legal:seed first`);
      if (doc.published_at) {
        console.log(`already published ${type} ${version} (${doc.published_at.toISOString()})`);
      } else {
        await prisma.legalDocument.update({
          where: { id: doc.id },
          data: { published_at: new Date(), effective_at: effective },
        });
        console.log(`published ${type} ${version}, effective ${effective.toISOString()}`);
      }
      if (process.argv.includes('--remove-drafts')) {
        const { count } = await prisma.legalDocument.deleteMany({
          where: { type, published_at: null, version: { not: version } },
        });
        if (count) console.log(`removed ${count} unpublished draft(s) of ${type}`);
      }
    }
    console.log('The running backend picks this up within a minute.');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e.message ?? e);
  process.exit(1);
});
