import { BadRequestException } from '@nestjs/common';
import { DashboardService } from './dashboard.service';

const year = (id: string, status: string, start: string, end: string) => ({
  id,
  name: id,
  status,
  start_date: new Date(start),
  end_date: new Date(end),
  term_template_id: `tpl-${id}`,
});

function makeService(
  years: ReturnType<typeof year>[],
  terms: Array<{ id: string; term_template_id: string }> = [],
  datedTerms: Array<{ start_date: Date; end_date: Date; term_template_item: { id: string; name: string } }> = [],
) {
  const prisma = {
    academicYear: { findMany: jest.fn(async () => [...years].sort((a, b) => +b.start_date - +a.start_date)) },
    // A year's dated term exists for each term of that year's template.
    academicYearTerm: {
      findMany: jest.fn(async () => datedTerms),
      findUnique: jest.fn(async ({ where: { academic_year_id_term_template_item_id: k } }) => {
        const y = years.find((x) => x.id === k.academic_year_id);
        const t = terms.find((x) => x.id === k.term_template_item_id && x.term_template_id === y?.term_template_id);
        return t ? { start_date: y!.start_date, end_date: y!.end_date, term_template_item: { id: t.id, name: t.id } } : null;
      }),
    },
    termTemplateItem: {
      findMany: jest.fn(async ({ where }) =>
        terms.filter((x) => x.term_template_id === where.term_template_id).map((x, i) => ({ id: x.id, name: x.id, ordinal: i + 1 })),
      ),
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
    const svc = makeService(
      [y2025, y2026],
      [
        { id: 'T1-2025', term_template_id: 'tpl-2025' },
        { id: 'T1-2026', term_template_id: 'tpl-2026' },
      ],
    );
    const s = await svc.resolveScope('school', '2026');
    expect(s.terms.map((t) => t.id)).toEqual(['T1-2026']);
  });

  describe('default term', () => {
    const now = new Date();
    const day = 24 * 3600 * 1000;
    const current = year('cur', 'active', new Date(+now - 100 * day).toISOString(), new Date(+now + 100 * day).toISOString());
    const dated = [
      { start_date: new Date(+now - 100 * day), end_date: new Date(+now - 10 * day), term_template_item: { id: 'T1', name: 'Term 1' } },
      { start_date: new Date(+now - 5 * day), end_date: new Date(+now + 50 * day), term_template_item: { id: 'T2', name: 'Term 2' } },
    ];
    it("opens on the term that's on today", async () => {
      const s = await makeService([current], [], dated).resolveScope('school');
      expect(s.term?.id).toBe('T2');
    });
    it('shows the whole year once a year is chosen', async () => {
      const s = await makeService([current], [], dated).resolveScope('school', 'cur');
      expect(s.term).toBeNull();
    });
  });
});
