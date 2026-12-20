import { BadRequestException } from '@nestjs/common';
import { ResultsService } from './results.service';
jest.mock('./pdf-generation.service', () => ({ PdfGenerationService: class {} }));

/** One assessment for several streams at once: everything is checked before anything is created. */
describe('ResultsService.createAssessmentForClasses', () => {
  const dto = {
    yearId: 'y1',
    termTemplateItemId: 't1',
    componentId: 'c1',
    name: 'Exams',
    type: 'END_OF_TERM',
    weight: 0.4,
  } as any;

  const setup = (opts: { classes?: any[]; split?: any[]; existing?: any[] } = {}) => {
    const prisma: any = {
      schoolAdmin: { findUnique: jest.fn(async () => ({ id: 'rel' })) },
      classroomDefinition: {
        findMany: jest
          .fn()
          .mockResolvedValueOnce(
            opts.classes ?? [
              { id: 'e', name: 'S2 East', parent_id: 's2' },
              { id: 'w', name: 'S2 West', parent_id: 's2' },
            ],
          )
          .mockResolvedValueOnce(opts.split ?? []),
      },
      assessment: { findMany: jest.fn(async () => opts.existing ?? []) },
    };
    const service = new ResultsService(prisma, {} as any);
    const create = jest.spyOn(service, 'createAssessment').mockImplementation(async (_s, _u, d: any) => ({ id: `a-${d.classroomDefinitionId}` }) as any);
    return { service, create };
  };

  it('creates one assessment per stream', async () => {
    const { service, create } = setup();
    const out = await service.createAssessmentForClasses('s1', 'u1', dto, ['e', 'w', 'e']);
    expect(out.map((a: any) => a.id)).toEqual(['a-e', 'a-w']);
    expect(create).toHaveBeenCalledTimes(2);
  });

  it('refuses a class that is split into streams', async () => {
    const { service, create } = setup({ classes: [{ id: 'p', name: 'S2' }], split: [{ parent_id: 'p' }] });
    await expect(service.createAssessmentForClasses('s1', 'u1', dto, ['p'])).rejects.toThrow(/S2 is split into streams/);
    expect(create).not.toHaveBeenCalled();
  });

  it('names the streams that already have it and creates nothing', async () => {
    const { service, create } = setup({ existing: [{ classroom_definition_id: 'w' }] });
    await expect(service.createAssessmentForClasses('s1', 'u1', dto, ['e', 'w'])).rejects.toThrow(/already exists for S2 West/);
    expect(create).not.toHaveBeenCalled();
  });

  it('refuses classes that are not streams of one class', async () => {
    const { service, create } = setup({
      classes: [
        { id: 'e', name: 'S2 East', parent_id: 's2' },
        { id: 's3', name: 'S3', parent_id: null },
      ],
    });
    await expect(service.createAssessmentForClasses('s1', 'u1', dto, ['e', 's3'])).rejects.toThrow(/streams of the same class/);
    expect(create).not.toHaveBeenCalled();
  });

  it('refuses classes from another school or deleted ones', async () => {
    const { service } = setup({ classes: [{ id: 'e', name: 'S2 East', parent_id: 's2' }] });
    await expect(service.createAssessmentForClasses('s1', 'u1', dto, ['e', 'gone'])).rejects.toBeInstanceOf(BadRequestException);
  });
});
