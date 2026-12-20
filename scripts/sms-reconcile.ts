/**
 * Monthly SMS check: credits charged to schools vs what the provider billed Atom, and any send
 * whose credit ledger doesn't match its messages. Read-only.
 *   npx ts-node scripts/sms-reconcile.ts                 this month, test DB
 *   npx ts-node scripts/sms-reconcile.ts 2027-01         that month (Kampala time), test DB
 *   npx ts-node scripts/sms-reconcile.ts 2027-01 --prod  production
 *
 * Compare "provider cost" with the Africa's Talking statement for the month. A gap means
 * messages AT billed that we didn't record, or AT changed its price.
 */
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';

const args = process.argv.slice(2);
const prod = args.includes('--prod');
const monthArg = args.find((a) => /^\d{4}-\d{2}$/.test(a));
const url = prod ? process.env.DATABASE_URL : process.env.DATABASE_URL_TEST_DB;
if (!url) {
  console.error(`${prod ? 'DATABASE_URL' : 'DATABASE_URL_TEST_DB'} is not set.`);
  process.exit(1);
}
const prisma = new PrismaClient({ datasources: { db: { url } } });

/** Kampala month [start, end) in UTC. */
function monthRange(ym?: string) {
  const now = new Date(Date.now() + 3 * 3600_000);
  const [y, m] = ym ? ym.split('-').map(Number) : [now.getUTCFullYear(), now.getUTCMonth() + 1];
  const start = new Date(Date.UTC(y, m - 1, 1) - 3 * 3600_000);
  const end = new Date(Date.UTC(y, m, 1) - 3 * 3600_000);
  return { label: `${y}-${String(m).padStart(2, '0')}`, start, end };
}

async function main() {
  const { label, start, end } = monthRange(monthArg);
  console.log(`SMS reconciliation ${label} (Kampala)   Database: ${prod ? 'PRODUCTION' : 'test'}\n`);

  const rows = await prisma.guardianMessage.findMany({
    where: { type: 'SMS', batch_id: { not: null }, created_at: { gte: start, lt: end } },
    select: { school_id: true, batch_id: true, delivery_status: true, credits: true, provider_cost: true, provider_currency: true },
  });
  const schools = await prisma.school.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.school_id))] } }, select: { id: true, name: true } });
  const schoolName = new Map(schools.map((s) => [s.id, s.name]));

  type Tally = { messages: number; delivered: number; failed: number; rejected: number; unknown: number; credits: number; cost: Map<string, number> };
  const empty = (): Tally => ({ messages: 0, delivered: 0, failed: 0, rejected: 0, unknown: 0, credits: 0, cost: new Map() });
  const bySchool = new Map<string, Tally>();
  const total = empty();
  for (const r of rows) {
    for (const t of [bySchool.get(r.school_id) ?? bySchool.set(r.school_id, empty()).get(r.school_id)!, total]) {
      t.messages++;
      if (r.delivery_status === 'DELIVERED') t.delivered++;
      else if (r.delivery_status === 'FAILED') t.failed++;
      else if (r.delivery_status === 'REJECTED') t.rejected++;
      else if (r.delivery_status === 'UNKNOWN' || r.delivery_status === 'QUEUED') t.unknown++;
      t.credits += r.credits ?? 0;
      if (r.provider_cost != null) t.cost.set(r.provider_currency ?? '?', (t.cost.get(r.provider_currency ?? '?') ?? 0) + Number(r.provider_cost));
    }
  }
  const money = (m: Map<string, number>) => [...m].map(([c, n]) => `${c} ${n.toLocaleString('en', { maximumFractionDigits: 2 })}`).join(', ') || '-';
  const perCredit = (t: Tally) => (t.credits ? [...t.cost].map(([c, n]) => `${c} ${(n / t.credits).toFixed(2)}`).join(', ') : '-');

  console.log('School'.padEnd(32), 'Msgs'.padStart(6), 'Deliv'.padStart(6), 'Fail'.padStart(5), 'Rej'.padStart(5), 'Unk'.padStart(5), 'Credits'.padStart(8), '  Provider cost', '  per credit');
  for (const [id, t] of [...bySchool].sort((a, b) => b[1].credits - a[1].credits)) {
    console.log(
      (schoolName.get(id) ?? id).slice(0, 31).padEnd(32),
      String(t.messages).padStart(6),
      String(t.delivered).padStart(6),
      String(t.failed).padStart(5),
      String(t.rejected).padStart(5),
      String(t.unknown).padStart(5),
      String(t.credits).padStart(8),
      '  ' + money(t.cost),
      '  ' + perCredit(t),
    );
  }
  console.log('-'.repeat(100));
  console.log('TOTAL'.padEnd(32), String(total.messages).padStart(6), String(total.delivered).padStart(6), String(total.failed).padStart(5), String(total.rejected).padStart(5), String(total.unknown).padStart(5), String(total.credits).padStart(8), '  ' + money(total.cost), '  ' + perCredit(total));

  // Each send: credits on its messages vs SPEND in the ledger (settled sends only)
  const batches = [...new Map(rows.map((r) => [`${r.school_id}|${r.batch_id}`, { school_id: r.school_id, batch_id: r.batch_id! }])).values()];
  const ledger = await prisma.creditLedgerEntry.findMany({
    where: { reference: { in: batches.map((b) => b.batch_id) }, kind: { in: ['RESERVE', 'RELEASE', 'SPEND'] } },
    select: { school_id: true, reference: true, kind: true, amount: true },
  });
  const mismatches: string[] = [];
  let open = 0;
  for (const b of batches) {
    const entries = ledger.filter((e) => e.school_id === b.school_id && e.reference === b.batch_id);
    if (!entries.some((e) => e.kind === 'RELEASE')) {
      open++;
      continue;
    }
    const spent = -entries.filter((e) => e.kind === 'SPEND').reduce((n, e) => n + e.amount, 0);
    const onRows = rows.filter((r) => r.school_id === b.school_id && r.batch_id === b.batch_id).reduce((n, r) => n + (r.credits ?? 0), 0);
    if (spent !== onRows) mismatches.push(`${schoolName.get(b.school_id) ?? b.school_id}  ${b.batch_id}: ledger spent ${spent}, messages say ${onRows}`);
  }
  console.log(`\nSends: ${batches.length}   still holding credits: ${open}   ledger mismatches: ${mismatches.length}`);
  mismatches.forEach((m) => console.log('  ' + m));
  console.log(
    '\nNotes: messages that turned out delivered after their send settled show more on the messages than in the ledger;' +
      '\nthat is expected and small. Large gaps or many unknown messages are worth a look.',
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
