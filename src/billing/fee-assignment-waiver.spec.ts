import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { FeeAssignmentsService } from './fee-assignments.service';

const D = (v: string) => new Prisma.Decimal(v);

function svc(current: { amount_override: Prisma.Decimal | null; waived_amount?: Prisma.Decimal }, structureAmount = '150000') {
  const prisma: any = {
    studentFeeAssignment: {
      findFirst: jest.fn().mockResolvedValue({ id: 'a1', fee_structure_id: 'f1', waived_amount: D('0'), waiver_reason: null, ...current }),
      update: jest.fn().mockImplementation(({ data }) => Promise.resolve(data)),
    },
    feeStructure: { findUniqueOrThrow: jest.fn().mockResolvedValue({ amount: D(structureAmount) }) },
  };
  return new (FeeAssignmentsService as any)(prisma) as FeeAssignmentsService;
}

describe('fee assignment waivers', () => {
  it('allows a waiver up to the full fee', async () => {
    await expect(svc({ amount_override: null }).update('s', 'u', 'a1', { waived_amount: '150000', waiver_reason: 'Bursary' } as any)).resolves.toBeDefined();
  });
  it('refuses a waiver bigger than the fee', async () => {
    await expect(svc({ amount_override: null }).update('s', 'u', 'a1', { waived_amount: '150000.01', waiver_reason: 'x' } as any)).rejects.toThrow(
      BadRequestException,
    );
  });
  it('measures against the override when there is one', async () => {
    await expect(svc({ amount_override: D('100000') }).update('s', 'u', 'a1', { waived_amount: '120000', waiver_reason: 'x' } as any)).rejects.toThrow(
      BadRequestException,
    );
  });
  it('measures against a new override sent in the same change', async () => {
    await expect(
      svc({ amount_override: null }).update('s', 'u', 'a1', { amount_override: '200000', waived_amount: '180000', waiver_reason: 'x' } as any),
    ).resolves.toBeDefined();
  });
});
