import { BadRequestException, ConflictException, InternalServerErrorException } from '@nestjs/common';
import { registrationFailureReason } from './failed-registration';

describe('registrationFailureReason', () => {
  it('reads a 409 as the email being taken', () => {
    expect(registrationFailureReason(new ConflictException('User with this email already exists'))).toBe('REGISTER_EMAIL_TAKEN');
  });
  it('reads a Prisma unique-constraint error as the email being taken', () => {
    expect(registrationFailureReason({ code: 'P2002' })).toBe('REGISTER_EMAIL_TAKEN');
  });
  it('reads other 4xx (validation, terms) as invalid details', () => {
    expect(registrationFailureReason(new BadRequestException(['password is too weak']))).toBe('REGISTER_INVALID');
  });
  it('reads 5xx and unknown errors as a server error', () => {
    expect(registrationFailureReason(new InternalServerErrorException())).toBe('REGISTER_ERROR');
    expect(registrationFailureReason(new Error('boom'))).toBe('REGISTER_ERROR');
    expect(registrationFailureReason(null)).toBe('REGISTER_ERROR');
  });
});
