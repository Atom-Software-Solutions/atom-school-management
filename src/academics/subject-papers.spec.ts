import { ResultsService } from './results.service';
jest.mock('./pdf-generation.service', () => ({ PdfGenerationService: class {} }));

/** Adding, renaming and removing a subject's papers. */
describe('ResultsService subject papers', () => {
  const setup = (o: { paper?: any; others?: number; used?: number; clash?: any } = {}) => {
    const prisma: any = {
      schoolAdmin: { findUnique: jest.fn(async () => ({ id: 'rel' })) },
      subject: { findUnique: jest.fn(async () => ({ id: 's1', school_id: 'sch' })) },
      assessmentComponent: {
        findUnique: jest.fn(async () => (o.paper === undefined ? { id: 'p1', name: 'Paper 1', subject_id: 's1', subject: { school_id: 'sch' } } : o.paper)),
        findFirst: jest.fn(async () => o.clash ?? null),
        count: jest.fn(async () => o.others ?? 1),
        create: jest.fn(async ({ data }: any) => ({ id: 'new', ...data })),
        update: jest.fn(async ({ data }: any) => ({ id: 'p1', ...data })),
        delete: jest.fn(async () => ({ id: 'p1' })),
      },
      assessment: { count: jest.fn(async () => o.used ?? 0) },
    };
    return { service: new ResultsService(prisma, {} as any), prisma };
  };

  it('adds a paper without a code even when others have none', async () => {
    const { service, prisma } = setup();
    await service.addSubjectPaper('sch', 's1', 'u', { name: 'Paper 2', type: 'WRITTEN' as any });
    const where = prisma.assessmentComponent.findFirst.mock.calls[0][0].where;
    expect(where.OR).toEqual([{ name: 'Paper 2' }]);
    expect(prisma.assessmentComponent.create).toHaveBeenCalled();
  });

  it('refuses a paper of another subject', async () => {
    const { service } = setup({ paper: { id: 'p9', subject_id: 'other' } });
    await expect(service.removeSubjectPaper('s1', 'p9', 'u')).rejects.toThrow(/not found/);
  });

  it('keeps at least one paper', async () => {
    const { service, prisma } = setup({ others: 0 });
    await expect(service.removeSubjectPaper('s1', 'p1', 'u')).rejects.toThrow(/at least one paper/);
    expect(prisma.assessmentComponent.delete).not.toHaveBeenCalled();
  });

  it("won't remove a paper that has assessments", async () => {
    const { service, prisma } = setup({ used: 4 });
    await expect(service.removeSubjectPaper('s1', 'p1', 'u')).rejects.toThrow(/has 4 assessments/);
    expect(prisma.assessmentComponent.delete).not.toHaveBeenCalled();
  });

  it('removes an unused paper', async () => {
    const { service, prisma } = setup();
    await service.removeSubjectPaper('s1', 'p1', 'u');
    expect(prisma.assessmentComponent.delete).toHaveBeenCalledWith({ where: { id: 'p1' } });
  });

  it('refuses renaming to a name another paper has', async () => {
    const { service } = setup({ clash: { id: 'p2' } });
    await expect(service.updateSubjectPaper('s1', 'p1', 'u', { name: 'Paper 2' })).rejects.toThrow(/already has a paper called Paper 2/);
  });
});
