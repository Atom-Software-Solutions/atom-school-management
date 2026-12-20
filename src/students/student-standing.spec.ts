import { standingOf } from './student-standing';
import { StudentsService } from './students.service';

const year = (name: string, from: string, to: string) => ({ name, start_date: new Date(from), end_date: new Date(to) });
const y26 = year('2026', '2026-01-01', '2026-12-07');
const y27 = year('2027', '2027-01-13', '2027-11-26');
const p = (status: string, cls: string, y: typeof y26, start: string, end: string | null = null) => ({
  status,
  start_date: new Date(start),
  end_date: end ? new Date(end) : null,
  classroom_definition: { name: cls },
  academic_year: y,
});
const now = new Date('2026-06-01');

describe('where a student stands', () => {
  it('in a class: the open placement for the year running today', () => {
    expect(
      standingOf([p('promoted', 'Senior 1', y26, '2026-01-10', '2027-01-20'), p('active', 'Senior 2', y27, '2027-01-20')], new Date('2027-03-01')),
    ).toMatchObject({ standing: 'IN_CLASS', className: 'Senior 2', yearName: '2027' });
    expect(standingOf([p('active', 'Senior 1', y26, '2026-01-10')], now)).toMatchObject({ standing: 'IN_CLASS', className: 'Senior 1' });
  });

  it('active with an end date: in class until it passes, then completed', () => {
    const placed = [p('active', 'Senior 5 Arts', y26, '2026-01-10', '2026-11-30')];
    expect(standingOf(placed, now)).toMatchObject({ standing: 'IN_CLASS', className: 'Senior 5 Arts' });
    expect(standingOf(placed, new Date('2026-12-05'))).toMatchObject({ standing: 'COMPLETED', className: 'Senior 5 Arts' });
  });

  it('never placed, completed, or left', () => {
    expect(standingOf([], now).standing).toBe('NOT_ENROLLED');
    expect(standingOf([p('completed', 'Senior 4', y26, '2026-01-10', '2026-12-07')], now)).toMatchObject({ standing: 'COMPLETED', className: 'Senior 4' });
    expect(standingOf([p('withdrawn', 'Senior 2', y26, '2026-01-10', '2026-05-03')], now)).toMatchObject({ standing: 'LEFT', className: 'Senior 2' });
  });
});

describe('marking a student as left', () => {
  const setup = (open: ReturnType<typeof p>[]) => {
    const tx = { studentEnrollment: { update: jest.fn(), deleteMany: jest.fn() }, placementEvent: { create: jest.fn() }, student: { update: jest.fn() } };
    const prisma: any = {
      studentEnrollment: {
        findMany: jest
          .fn()
          .mockResolvedValue(
            open.map((e, i) => ({ id: `e${i}`, ...e, classroom_definition: { name: e.classroom_definition.name }, academic_year: e.academic_year })),
          ),
      },
      $transaction: (fn: (t: typeof tx) => unknown) => fn(tx),
    };
    const service = new StudentsService(prisma);
    jest.spyOn(service as any, 'findOwned').mockResolvedValue({ id: 'st1', school_id: 'sch', first_name: 'Ann' });
    return { service, tx };
  };

  it("ends the current class as withdrawn, removes next year's unstarted placement, records why", async () => {
    const { service, tx } = setup([p('active', 'Senior 1', y26, '2026-01-10'), p('active', 'Senior 2', y27, '2027-01-20')]);
    const r = await service.markAsLeft('st1', 'admin', 'sch', { date: new Date('2026-05-03'), reason: 'TRANSFERRED', note: 'Moved to Kampala' });
    expect(r).toEqual({ left: true, endedPlacements: 1, removedFuturePlacements: 1 });
    expect(tx.studentEnrollment.update).toHaveBeenCalledWith({
      where: { id: 'e0' },
      data: { status: 'withdrawn', end_date: new Date('2026-05-03'), reason: 'Transferred to another school: Moved to Kampala' },
    });
    expect(tx.studentEnrollment.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['e1'] } } });
    expect(tx.placementEvent.create.mock.calls[0][0].data).toMatchObject({ action: 'LEAVE', from_class: 'Senior 1', actor_id: 'admin' });
    expect(tx.student.update).toHaveBeenCalledWith({ where: { id: 'st1' }, data: { status: 'inactive' } });
  });

  it("refuses when they aren't in a class", async () => {
    await expect(setup([]).service.markAsLeft('st1', 'admin', 'sch', { date: now, reason: 'OTHER' })).rejects.toThrow(/isn't in a class/);
  });

  it('leaving in the holidays before their next class starts: that class is closed as left from its start', async () => {
    const { service, tx } = setup([p('active', 'Senior 2', y27, '2027-01-20')]);
    const r = await service.markAsLeft('st1', 'admin', 'sch', { date: new Date('2026-12-20'), reason: 'TRANSFERRED' });
    expect(r).toEqual({ left: true, endedPlacements: 1, removedFuturePlacements: 0 });
    expect(tx.studentEnrollment.update).toHaveBeenCalledWith({
      where: { id: 'e0' },
      data: { status: 'withdrawn', end_date: new Date('2027-01-20'), reason: 'Transferred to another school (before starting Senior 2)' },
    });
  });
});
