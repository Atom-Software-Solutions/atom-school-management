import { Prisma } from '@prisma/client';

/**
 * Term templates every school gets: its own editable copy, since a school's assessments,
 * report cards, fees and invoices hang off its template's terms. Keep in step with the
 * backfill migration 20261202140000_default_term_templates.
 */
export const DEFAULT_TERM_TEMPLATES = [
  { name: 'Standard 3 - Term Template', terms: ['Term 1', 'Term 2', 'Term 3'] },
  { name: 'Standard 2 - Semester Template', terms: ['Semester 1', 'Semester 2'] },
] as const;

/** Gives a school any default template it doesn't have yet (matched by name). */
export async function addDefaultTermTemplates(tx: Prisma.TransactionClient, schoolId: string) {
  const existing = await tx.termTemplate.findMany({ where: { school_id: schoolId }, select: { name: true } });
  const have = new Set(existing.map((t) => t.name));
  for (const tpl of DEFAULT_TERM_TEMPLATES) {
    if (have.has(tpl.name)) continue;
    await tx.termTemplate.create({
      data: {
        school_id: schoolId,
        name: tpl.name,
        term_template_items: { create: tpl.terms.map((name, i) => ({ ordinal: i + 1, name })) },
      },
    });
  }
}
