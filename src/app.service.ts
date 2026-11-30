import { Injectable } from '@nestjs/common';
import { graceDaysFromEnv } from './legal/legal.logic';

@Injectable()
export class AppService {
  getHello(): string {
    return 'Hello World!';
  }

  getHealth(): {
    status: string;
    timestamp: string;
    uptime: number;
    test: string;
    environment: string | undefined;
    days: number;
  } {
    return {
      status: 'ok',
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
      test: 'test',
      environment: process.env.NODE_ENV,
      days: graceDaysFromEnv(),
    };
  }
}
