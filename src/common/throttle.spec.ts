import { Controller, INestApplication, Post } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import request from 'supertest';
import { Limits } from './throttle';

@Controller()
class SignInController {
  @Limits.signIn()
  @Post('login')
  login() {
    return { ok: true };
  }
}

describe('route limits', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const mod = await Test.createTestingModule({
      imports: [ThrottlerModule.forRoot([{ ttl: 60_000, limit: 300 }])],
      controllers: [SignInController],
      providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
    }).compile();
    app = mod.createNestApplication();
    await app.init();
  });
  afterAll(() => app.close());

  it('refuses the 11th sign-in from one IP in a minute with 429', async () => {
    for (let i = 0; i < 10; i++) await request(app.getHttpServer()).post('/login').expect(201);
    await request(app.getHttpServer()).post('/login').expect(429);
  });
});
