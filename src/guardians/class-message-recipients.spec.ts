import { classRecipients, mapLimited, type ClassStudent } from './class-message-recipients';

const g = (id: string, email: string | null) => ({ id, first_name: id.toUpperCase(), last_name: 'P', email });
const students: ClassStudent[] = [
  {
    id: 's1',
    name: 'Amos',
    guardians: [
      { is_primary: true, guardian: g('mum', 'mum@x.ug') },
      { is_primary: false, guardian: g('dad', 'dad@x.ug') },
    ],
  },
  // A sibling with the same primary guardian
  { id: 's2', name: 'Bella', guardians: [{ is_primary: true, guardian: g('mum', 'mum@x.ug') }] },
  { id: 's3', name: 'Cato', guardians: [] },
  { id: 's4', name: 'Dora', guardians: [{ is_primary: false, guardian: g('aunt', 'aunt@x.ug') }] },
  { id: 's5', name: 'Eli', guardians: [{ is_primary: true, guardian: g('gran', null) }] },
];

describe('classRecipients', () => {
  it('sends one message per primary guardian, covering siblings', () => {
    const { recipients, unreached } = classRecipients(students);
    expect(recipients).toEqual([
      {
        guardianId: 'mum',
        name: 'MUM P',
        email: 'mum@x.ug',
        students: [
          { id: 's1', name: 'Amos' },
          { id: 's2', name: 'Bella' },
        ],
      },
    ]);
    expect(unreached).toEqual([
      { studentId: 's3', name: 'Cato', reason: 'No guardians' },
      { studentId: 's4', name: 'Dora', reason: 'No primary guardian' },
      { studentId: 's5', name: 'Eli', reason: 'Primary guardian has no email' },
    ]);
  });

  it('reaches every guardian with an email in "all" mode', () => {
    const { recipients, unreached } = classRecipients(students, 'all');
    expect(recipients.map((r) => r.guardianId)).toEqual(['aunt', 'dad', 'mum']);
    expect(unreached.map((u) => [u.name, u.reason])).toEqual([
      ['Cato', 'No guardians'],
      ['Eli', 'No guardian has an email'],
    ]);
  });
});

describe('mapLimited', () => {
  it('keeps order and never runs more than the limit at once', async () => {
    let running = 0;
    let peak = 0;
    const out = await mapLimited([5, 1, 4, 2, 3], 2, async (n) => {
      peak = Math.max(peak, ++running);
      await new Promise((r) => setTimeout(r, n));
      running--;
      return n * 10;
    });
    expect(out).toEqual([50, 10, 40, 20, 30]);
    expect(peak).toBe(2);
  });
});

describe('classRecipients by SMS', () => {
  const p = (id: string, phone: string | null, email: string | null = null) => ({ id, first_name: id.toUpperCase(), last_name: 'P', email, phone });
  const kids: ClassStudent[] = [
    { id: 's1', name: 'Amos', guardians: [{ is_primary: true, guardian: p('mum', '0701234567') }] },
    { id: 's2', name: 'Bella', guardians: [{ is_primary: true, guardian: p('dad', null, 'dad@x.ug') }] },
  ];
  it('reaches guardians with a phone, whatever their email', () => {
    const { recipients, unreached } = classRecipients(kids, 'primary', 'SMS');
    expect(recipients).toEqual([{ guardianId: 'mum', name: 'MUM P', email: null, phone: '0701234567', optOut: false, students: [{ id: 's1', name: 'Amos' }] }]);
    expect(unreached).toEqual([{ studentId: 's2', name: 'Bella', reason: 'Primary guardian has no phone number' }]);
  });
});
