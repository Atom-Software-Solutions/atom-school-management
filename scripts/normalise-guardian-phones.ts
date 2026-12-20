/**
 * Rewrites guardian phones into E.164 ("0701234567" -> "+256701234567") so SMS can reach them.
 *
 * Safe by default: reads the TEST database (DATABASE_URL_TEST_DB) and changes nothing.
 *   npx ts-node scripts/normalise-guardian-phones.ts                 report only, test DB
 *   npx ts-node scripts/normalise-guardian-phones.ts --apply         write, test DB
 *   npx ts-node scripts/normalise-guardian-phones.ts --prod          report only, production
 *   npx ts-node scripts/normalise-guardian-phones.ts --prod --apply  write, production
 *
 * Numbers it can't read are left as they are and listed, so schools can fix them by hand.
 */
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { isUgandaMobile, toE164 } from '../src/sms/phone.logic';

const args = new Set(process.argv.slice(2));
const apply = args.has('--apply');
const prod = args.has('--prod');
const url = prod ? process.env.DATABASE_URL : process.env.DATABASE_URL_TEST_DB;
if (!url) {
  console.error(`${prod ? 'DATABASE_URL' : 'DATABASE_URL_TEST_DB'} is not set.`);
  process.exit(1);
}

const prisma = new PrismaClient({ datasources: { db: { url } } });

async function main() {
  console.log(`Database: ${prod ? 'PRODUCTION' : 'test'}   Mode: ${apply ? 'APPLY (writes)' : 'dry run (no writes)'}\n`);

  const guardians = await prisma.guardian.findMany({
    where: { phone: { not: null } },
    select: { id: true, phone: true, first_name: true, last_name: true, school_id: true },
  });

  const changes: { id: string; from: string; to: string }[] = [];
  const unreadable: string[] = [];
  const notMobile: string[] = [];
  let alreadyFine = 0;

  for (const g of guardians) {
    const raw = g.phone!;
    const who = `${g.first_name} ${g.last_name} (school ${g.school_id}, id ${g.id})`;
    if (!raw.trim()) {
      unreadable.push(`${who}: blank`);
      continue;
    }
    const e164 = toE164(raw);
    if (!e164) {
      unreadable.push(`${who}: "${raw}"`);
      continue;
    }
    if (e164.startsWith('+256') && !isUgandaMobile(e164)) notMobile.push(`${who}: ${e164}`);
    if (e164 === raw) alreadyFine++;
    else changes.push({ id: g.id, from: raw, to: e164 });
  }

  console.log(`Guardians with a phone: ${guardians.length}`);
  console.log(`  already E.164:   ${alreadyFine}`);
  console.log(`  will be changed: ${changes.length}`);
  console.log(`  can't be read:   ${unreadable.length}`);
  console.log(`  Ugandan but not mobile (no SMS): ${notMobile.length}\n`);

  changes.slice(0, 20).forEach((c) => console.log(`  ${c.from}  ->  ${c.to}`));
  if (changes.length > 20) console.log(`  ... and ${changes.length - 20} more`);
  if (unreadable.length) console.log(`\nCan't read (left unchanged):\n  ${unreadable.join('\n  ')}`);
  if (notMobile.length) console.log(`\nLandlines / not mobile:\n  ${notMobile.join('\n  ')}`);

  if (!apply) {
    console.log('\nDry run: nothing written. Add --apply to write.');
    return;
  }
  for (let i = 0; i < changes.length; i += 200) {
    const chunk = changes.slice(i, i + 200);
    await prisma.$transaction(chunk.map((c) => prisma.guardian.update({ where: { id: c.id }, data: { phone: c.to } })));
  }
  console.log(`\nUpdated ${changes.length} guardians.`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
