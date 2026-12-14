import { BadRequestException } from '@nestjs/common';
import { DashboardService } from './dashboard.service';

const year = (id: string, status: string, start: string, end: string) => ({
  id, name: id, status, start_date: new Date(start), end_date: new Date(end), term_template_id: `tpl-${id}`,
});

function makeService(years: ReturnType<typeof year>[], terms: Array<{ id: string; term_template_id: string }> = []) {
  const prisma = {
    academicYear: { findMany: jest.fn(async () => [...years].sort((a, b) => +b.start_date - +a.start_date)) },
    termTemplateItem: {
      findFirst: jest.fn(async ({ where }) => {
        const t = terms.find((x) => x.id === where.id && x.term_template_id === where.term_template_id);
        return t ? { id: t.id, name: t.id, start_date: null, end_date: null } : null;
      }),
      findMany: jest.fn(async ({ where }) =>
        terms.filter((x) => x.term_template_id === where.term_template_id)
          .map((x, i) => ({ id: x.id, name: x.id, ordinal: i + 1 }))),
    },
  };
  return new DashboardService(prisma as any, {} as any);
}

describe('DashboardService.resolveScope', () => {
  const y2025 = year('2025', 'closed', '2025-02-01', '2025-12-01');
  const y2026 = year('2026', 'active', '2026-02-01', '2026-12-01');
  const y2027 = year('2027', 'planned', '2027-02-01', '2027-12-01');

  it('defaults to the active year', async () => {
    const s = await makeService([y2025, y2026, y2027]).resolveScope('school');
    expect(s.year?.id).toBe('2026');
    expect(s.has_active_year).toBe(true);
  });

  it('falls back to the most recent year when none is active', async () => {
    const s = await makeService([year('a', 'closed', '2024-02-01', '2024-12-01'), year('b', 'planned', '2030-02-01', '2030-12-01')]).resolveScope('school');
    expect(s.year?.id).toBe('b');
    expect(s.has_active_year).toBe(false);
  });

  it('returns no year when the school has none', async () => {
    const s = await makeService([]).resolveScope('school');
    expect(s).toMatchObject({ year: null, term: null, has_any_year: false });
  });

  it('rejects a year from another school', async () => {
    await expect(makeService([y2026]).resolveScope('school', 'other-school-year')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects a term that belongs to a different year', async () => {
    const svc = makeService([y2025, y2026], [{ id: 'T1-2025', term_template_id: 'tpl-2025' }]);
    await expect(svc.resolveScope('school', '2026', 'T1-2025')).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.resolveScope('school', '2025', 'T1-2025')).resolves.toMatchObject({ term: { id: 'T1-2025' } });
  });

  it("lists only the scoped year's terms", async () => {
    const svc = makeService([y2025, y2026], [
      { id: 'T1-2025', term_template_id: 'tpl-2025' },
      { id: 'T1-2026', term_template_id: 'tpl-2026' },
    ]);
    const s = await svc.resolveScope('school', '2026');
    expect(s.terms.map((t) => t.id)).toEqual(['T1-2026']);
  });
});
