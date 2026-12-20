import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AcademicsModule } from './academics/academics.module';
import { AdminModule } from './admin/admin.module';
import { ErrorsModule } from './common/errors/errors.module';
import { LegalModule } from './legal/legal.module';
import { AssistantModule } from './assistant/assistant.module';
import { SupportModule } from './support/support.module';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { AuthModule } from './auth/auth.module';
import { BillingModule } from './billing/billing.module';
import { SubscriptionsModule } from './subscriptions/subscriptions.module';
import { AccountLifecycleModule } from './account-lifecycle/account-lifecycle.module';
import { ClassroomsModule } from './classrooms/classrooms.module';
import { TenantMiddleware } from './common/middleware/tenant.middleware';
import { RequestContextMiddleware } from './common/request-context';
import { DashboardModule } from './dashboard/dashboard.module';
import { AttendanceModule } from './attendance/attendance.module';
import { EmailModule } from './email/email.module';
import { GuardiansModule } from './guardians/guardians.module';
import { PrismaModule } from './prisma/prisma.module';
import { SchoolsModule } from './schools/schools.module';
import { StudentsModule } from './students/students.module';
import { UsersModule } from './users/users.module';
import { UploadsModule } from './uploads/uploads.module';
import { PromotionsModule } from './promotions/promotions.module';
import { ActivityModule } from './activity/activity.module';
import { AuditModule } from './audit/audit.module';
import { ChatModule } from './chat/chat.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
    }),
    // Per-IP request limits. In memory, so per serverless instance: a guard against bursts. The
    // limits that must hold everywhere (sign-in lockout, reset-email cooldown) are in the database.
    // Routes set tighter limits with @Throttle (see common/throttle.ts).
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 300 }]),
    PrismaModule,
    ErrorsModule,
    AdminModule,
    UsersModule,
    AuthModule,
    SchoolsModule,
    StudentsModule,
    ClassroomsModule,
    AcademicsModule,
    EmailModule,
    GuardiansModule,
    DashboardModule,
    AttendanceModule,
    BillingModule,
    SubscriptionsModule,
    AccountLifecycleModule,
    SupportModule,
    AssistantModule,
    LegalModule,
    UploadsModule,
    PromotionsModule,
    ActivityModule,
    ChatModule,
    AuditModule,
  ],
  controllers: [AppController],
  providers: [AppService, { provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    // Apply tenant middleware to all routes
    // It will safely handle cases where user is not authenticated
    // Request context first: JwtStrategy records the acting school and role in it
    consumer.apply(RequestContextMiddleware, TenantMiddleware).forRoutes('*');
  }
}
