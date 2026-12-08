import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { resolveDatabaseUrl } from './database-url';
import { auditCapture } from '../audit/audit-capture';

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  constructor() {
    const url = resolveDatabaseUrl();
    super(url ? { datasources: { db: { url } } } : undefined);
    // Audit trail: note every change made during a signed-in request (see audit/). The extended
    // client is returned in place of this instance, so every service (and every transaction)
    // goes through it; reads for "before" values use the plain client, which isn't extended.
    const capture = auditCapture(this);
    return this.$extends({
      query: {
        $allModels: {
          $allOperations({ model, operation, args, query }) {
            return capture({ model, action: operation, args }, (p) => query(p.args));
          },
        },
      },
    }) as unknown as PrismaService;
  }

  async onModuleInit(): Promise<void> {
    await this.$connect();
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
