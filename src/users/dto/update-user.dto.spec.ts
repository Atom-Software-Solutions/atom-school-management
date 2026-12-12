import { ValidationPipe } from '@nestjs/common';
import { UpdateUserDto } from './update-user.dto';
import { SendEmailDto } from '../../email/dto/send-email.dto';

// Same options as the global pipe in main.ts
const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
const check = (metatype: any, body: object) => pipe.transform(body, { type: 'body', metatype });

describe('PATCH /users/:id body', () => {
  it('accepts profile fields', async () => {
    await expect(check(UpdateUserDto, { firstName: 'Ann', lastName: 'Lee', phone: '0700000000' })).resolves.toBeDefined();
  });

  // An admin setting another person's password was a cross-school account takeover
  it.each(['password', 'email', 'role', 'schoolId'])('refuses %s', async (field) => {
    await expect(check(UpdateUserDto, { [field]: 'x' })).rejects.toThrow();
  });
});

describe('POST /email/send body', () => {
  it('refuses a caller-chosen sender', async () => {
    await expect(check(SendEmailDto, { to: 'a@b.com', subject: 's', from: 'ceo@bank.com' })).rejects.toThrow();
  });
});
