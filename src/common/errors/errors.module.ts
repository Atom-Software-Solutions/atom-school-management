import { Global, Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { EmailModule } from '../../email/email.module';
import { DatabaseErrorInterceptor } from './database-error.interceptor';
import { ErrorReporterService } from './error-reporter.service';

@Global()
@Module({
  imports: [EmailModule],
  providers: [ErrorReporterService, { provide: APP_INTERCEPTOR, useClass: DatabaseErrorInterceptor }],
  exports: [ErrorReporterService],
})
export class ErrorsModule {}
