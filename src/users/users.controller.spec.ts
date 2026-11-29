import { Test, TestingModule } from '@nestjs/testing';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';
import { PrismaService } from '../prisma/prisma.service';
import { EmailService } from '../email/email.service';
import { AccountLifecycleService } from '../account-lifecycle/account-lifecycle.service';

describe('UsersController', () => {
  let controller: UsersController;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [UsersController],
      providers: [
        UsersService,
        { provide: EmailService, useValue: { sendPasswordResetEmail: jest.fn() } },
        { provide: AccountLifecycleService, useValue: { logAddedToSchool: jest.fn(), removeFromSchool: jest.fn(), deleteUser: jest.fn() } },
        {
          provide: PrismaService,
          useValue: {
            // Mock PrismaService methods as needed
            user: {
              findMany: jest.fn(),
              findUnique: jest.fn(),
              findFirst: jest.fn(),
              create: jest.fn(),
              update: jest.fn(),
              delete: jest.fn(),
            },
            schoolAdmin: {
              findUnique: jest.fn(),
              findFirst: jest.fn(),
            },
            $connect: jest.fn(),
            $disconnect: jest.fn(),
          },
        },
      ],
    }).compile();

    controller = module.get<UsersController>(UsersController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });
});
