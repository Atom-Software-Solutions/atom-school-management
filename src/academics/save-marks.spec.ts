import { ResultsService } from './results.service';
jest.mock('./pdf-generation.service', () => ({ PdfGenerationService: class {} }));

/** Entering and correcting an assessment's marks. */
describe('ResultsService.saveMarks', () => {
  const setup = (o: { existing?: { id: string; student_id: string }[]; schoolOfAssessment?: string } = {}) => {
    const prisma: any = {
      schoolAdmin: { findUnique: jest.fn(async () => ({ id: 'rel' })) },
      assessment: {
        findUnique: jest.fn(async () => ({
          id: 'a1',
          max_score: 50,
          academic_year: { school_id: o.schoolOfAssessment ?? 'sch' },
          component: { subject_id: 'sub', subject: { name: 'Maths' } },
        })),
      },
      student: {
        findMany: jest.fn(async ({ where }: any) => where.id.in.map((id: string) => ({ id, first_name: 'Stu', last_name: id }))),
      },
      grade: {
        findMany: jest.fn(async () => o.existing ?? []),
        create: jest.fn((a: any) => ({ op: 'create', ...a })),
        update: jest.fn((a: any) => ({ op: 'update', ...a })),
        delete: jest.fn((a: any) => ({ op: 'delete', ...a })),
      },
      $transaction: jest.fn(async (ops: any[]) => ops),
    };
    return { service: new ResultsService(prisma, {} as any), prisma };
  };

  it('creates new marks, corrects existing ones and clears removed ones in one transaction', async () => {
    const { service, prisma } = setup({
      existing: [
        { id: 'g2', student_id: 's2' },
        { id: 'g3', student_id: 's3' },
      ],
    });
    const res = await service.saveMarks('sch', 'u', {
      assessmentId: 'a1',
      marks: [
        { studentId: 's1', score: 45 },
        { studentId: 's2', score: 30 },
        { studentId: 's3', score: null },
      ],
    });
    expect(res).toEqual({ saved: 2, cleared: 1 });
    expect(prisma.grade.create.mock.calls[0][0].data).toMatchObject({ student_id: 's1', score: 45, percentage: 90, letter_grade: 'A+' });
    expect(prisma.grade.update.mock.calls[0][0]).toMatchObject({ where: { id: 'g2' }, data: { score: 30, percentage: 60, letter_grade: 'C' } });
    expect(prisma.grade.delete).toHaveBeenCalledWith({ where: { id: 'g3' } });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('saves nothing when a score is over the maximum, and names the student', async () => {
    const { service, prisma } = setup();
    await expect(
      service.saveMarks('sch', 'u', {
        assessmentId: 'a1',
        marks: [
          { studentId: 's1', score: 20 },
          { studentId: 's2', score: 51 },
        ],
      }),
    ).rejects.toThrow(/most this assessment allows is 50.*Stu s2 \(51\)/);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it("refuses another school's assessment", async () => {
    const { service } = setup({ schoolOfAssessment: 'other' });
    await expect(service.saveMarks('sch', 'u', { assessmentId: 'a1', marks: [] })).rejects.toThrow(/not found/);
  });

  it('ignores clearing a mark that was never entered', async () => {
    const { service, prisma } = setup();
    const res = await service.saveMarks('sch', 'u', { assessmentId: 'a1', marks: [{ studentId: 's1', score: null }] });
    expect(res).toEqual({ saved: 0, cleared: 0 });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
