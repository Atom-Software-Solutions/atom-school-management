import { Limits } from '../common/throttle';
import {
  Controller,
  Post,
  Body,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { EmailService } from './email.service';
import { SendEmailDto } from './dto/send-email.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard, Roles } from '../auth/guards/roles.guard';

@Controller('email')
@UseGuards(JwtAuthGuard, RolesGuard)
export class EmailController {
  constructor(private readonly emailService: EmailService) {}

  @Limits.sendMessages()
  @Post('send')
  // Super admins only: anyone can register as a SCHOOL_ADMIN, which made this an open relay
  @Roles('SUPER_ADMIN')
  @HttpCode(HttpStatus.OK)
  async sendEmail(@Body() { to, subject, html, text }: SendEmailDto) {
    await this.emailService.sendEmail({ to, subject, html, text });
    return { message: 'Email sent successfully' };
  }
}
