import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { existsSync } from 'fs';
import * as nodemailer from 'nodemailer';
import { join } from 'path';
import { SendEmailDto } from './dto/send-email.dto';

/** The Atom logo, sent inside each email (public/ at the project root: one up from src/, two from dist/src/). */
const LOGO_CID = 'atom-logo@atom';
const LOGO_PATH = [
  join(__dirname, '..', '..', 'public', 'atom-logo-email.png'),
  join(__dirname, '..', '..', '..', 'public', 'atom-logo-email.png'),
].find((p) => existsSync(p));

/**
 * Puts the logo at the top of an email (once), inside the email's own content box when it has one,
 * so it lines up with the text.
 * - Wrapped in a link with no address: Gmail shows download / save-to-Drive buttons over bare
 *   images but not over linked ones, and with no address clicking it does nothing.
 * - No alt text: Gmail's inbox preview starts with it ("Atom School Management Password reset…").
 */
export function withLogo(html: string, logoAvailable = !!LOGO_PATH, logoUrl: string | null = null): string {
  const src = logoUrl ?? `cid:${LOGO_CID}`;
  if ((!logoAvailable && !logoUrl) || html.includes(src)) return html;
  const logo =
    `<div style="text-align: center; padding: 16px 0 4px;">` +
    `<a style="display: inline-block; cursor: default; text-decoration: none; border: 0; pointer-events: none;">` +
    `<img src="${src}" alt="" width="180" style="width: 180px; max-width: 60%; height: auto; border: 0; outline: none; pointer-events: none;" />` +
    `</a></div>`;
  // Our templates open with one wrapping <div>: put the logo just inside it
  const open = html.match(/^\s*<div\b[^>]*>/i);
  return open ? open[0] + logo + html.slice(open[0].length) : logo + html;
}

/**
 * Where emails load the logo from, when the backend is public. Gmail lists an attached logo
 * as a file in the inbox (even marked inline), but never lists an image loaded from a web address.
 * Locally (http://localhost) Gmail can't reach us, so the logo is attached instead.
 */
export function publicLogoUrl(env: { EMAIL_LOGO_URL?: string; BACKEND_URL?: string }): string | null {
  if (env.EMAIL_LOGO_URL?.trim()) return env.EMAIL_LOGO_URL.trim();
  try {
    const u = new URL(env.BACKEND_URL ?? '');
    if (u.protocol !== 'https:' || /^(localhost|127\.|0\.0\.0\.0)/.test(u.hostname)) return null;
    return `${u.origin}/static/atom-logo-email.png`;
  } catch {
    return null;
  }
}

@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);
  private transporter: nodemailer.Transporter;

  constructor(private configService: ConfigService) {
    const emailUser = this.configService.get<string>('EMAIL_USER');
    const emailPass = this.configService.get<string>('EMAIL_PASSWORD');
    const nodeEnv = this.configService.get<string>('NODE_ENV', 'development');
    const isTest = nodeEnv === 'test';

    // In test mode, use a mock transporter if credentials are missing
    if (isTest && (!emailUser || !emailPass)) {
      this.transporter = nodemailer.createTransport({
        host: 'localhost',
        port: 587,
        secure: false,
        // No auth needed for test mode
      });
      this.logger.debug(
        'Email service initialized in test mode (no SMTP connection)',
      );
      return;
    }

    // Production/development mode - require credentials
    if (!emailUser || !emailPass) {
      this.logger.warn(
        'Email credentials not configured. Email functionality will be limited.',
      );
      this.transporter = nodemailer.createTransport({
        host: this.configService.get<string>('EMAIL_HOST', 'smtp.gmail.com'),
        port: this.configService.get<number>('EMAIL_PORT', 587),
        secure: false,
        // No auth - will fail on send, but won't error on init
      });
      return;
    }

    this.transporter = nodemailer.createTransport({
      host: this.configService.get<string>('EMAIL_HOST', 'smtp.gmail.com'),
      port: this.configService.get<number>('EMAIL_PORT', 587),
      secure: false, // true for 465, false for other ports
      auth: {
        user: emailUser,
        pass: emailPass,
      },
    });

    // Verify connection configuration (only in non-test environments)
    if (!isTest) {
      void this.verifyConnection(); // logs its own failures
    }
  }

  /**
   * Verify email connection
   */
  private async verifyConnection() {
    try {
      await this.transporter.verify();
      this.logger.log('Email server connection verified');
    } catch (error) {
      // Only log as warning, not error, to avoid cluttering test output
      this.logger.warn(
        'Email server connection verification failed (emails may not work):',
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  /**
   * Send a single email
   */
  async sendEmail(sendEmailDto: SendEmailDto & { from?: string }): Promise<void> {
    const { to, subject, html, text, from } = sendEmailDto;

    const { from: emailFrom, replyTo } = this.senderFor(from);

    const maxAttempts = EmailService.RETRY_DELAYS_MS.length + 1;
    const logoUrl = publicLogoUrl({
      EMAIL_LOGO_URL: this.configService.get<string>('EMAIL_LOGO_URL'),
      BACKEND_URL: this.configService.get<string>('BACKEND_URL'),
    });

    for (let attempt = 1; ; attempt++) {
      try {
        const info = await this.transporter.sendMail({
          from: emailFrom,
          ...(replyTo ? { replyTo } : {}),
          to,
          subject,
          html: html ? withLogo(html, !!LOGO_PATH, logoUrl) : html,
          text,
          attachments: html && LOGO_PATH && !logoUrl ? [{ filename: 'atom-logo.png', path: LOGO_PATH, cid: LOGO_CID, contentDisposition: 'inline' as const }] : undefined,
        });

        // Accepted by our SMTP server is not the same as delivered: a recipient server can still
        // reject it later (the bounce goes to the sending mailbox). Log what was refused up front.
        if (info.rejected?.length) {
          this.logger.warn(`SMTP server rejected recipient(s) ${info.rejected.join(', ')}: ${info.response}`);
        }
        this.logger.log(
          `Email sent successfully: ${info.messageId} to ${to}` +
            (attempt > 1 ? ` (attempt ${attempt})` : ''),
        );
        return;
      } catch (error) {
        if (attempt < maxAttempts && this.isTransientError(error)) {
          const delay = EmailService.RETRY_DELAYS_MS[attempt - 1];
          this.logger.warn(
            `Transient failure sending email to ${to} (attempt ${attempt}/${maxAttempts}): ` +
              `${error instanceof Error ? error.message : String(error)}. Retrying in ${delay}ms`,
          );
          await new Promise((resolve) => setTimeout(resolve, delay));
          continue;
        }

        this.logger.error(
          `Failed to send email to ${to} after ${attempt} attempt(s):`,
          error,
        );
        throw error;
      }
    }
  }

  /**
   * Who an email is from. Strict providers (Proton, Outlook, corporate filters) check that the
   * From domain matches the server that sent it (SPF/DKIM/DMARC). We send through EMAIL_USER's
   * mailbox (e.g. Gmail), so From must be that address; a different EMAIL_FROM domain without
   * its own SPF/DKIM for that server gets mail rejected or filed as spam. EMAIL_FROM is used as
   * Reply-To instead, so replies still reach it. Set EMAIL_FROM_NAME for the display name.
   */
  private senderFor(explicitFrom?: string): { from: string; replyTo?: string } {
    if (explicitFrom) return { from: explicitFrom };
    const user = this.configService.get<string>('EMAIL_USER', '');
    const configuredFrom = this.configService.get<string>('EMAIL_FROM') || '';
    const name = this.configService.get<string>('EMAIL_FROM_NAME') || 'Atom';
    if (!user) return { from: configuredFrom };
    const domain = (addr: string) => addr.replace(/.*<|>.*/g, '').split('@')[1]?.toLowerCase().trim();
    const replyTo = configuredFrom && domain(configuredFrom) !== domain(user) ? configuredFrom : undefined;
    return { from: `"${name.replace(/"/g, '')}" <${user}>`, replyTo };
  }

  /** Delays between retries; attempts = delays + 1. */
  private static readonly RETRY_DELAYS_MS = [1000, 3000];

  /** Network errors that may succeed on a fresh connection. */
  private static readonly TRANSIENT_ERROR_CODES = new Set([
    'ECONNECTION',
    'ETIMEDOUT',
    'ESOCKET',
    'ECONNRESET',
    'EDNS',
  ]);

  /**
   * SMTP 4xx replies (e.g. Gmail's "451 4.3.0 temporarily rejected") and
   * network errors are worth retrying; 5xx and auth failures are not.
   */
  private isTransientError(error: unknown): boolean {
    if (!error || typeof error !== 'object') return false;
    const { responseCode, code } = error as {
      responseCode?: number;
      code?: string;
    };
    if (typeof responseCode === 'number') {
      return responseCode >= 400 && responseCode < 500;
    }
    return !!code && EmailService.TRANSIENT_ERROR_CODES.has(code);
  }

  /**
   * Send welcome email to new user
   */
  async sendWelcomeEmail(
    to: string,
    firstName: string,
    role: string,
  ): Promise<void> {
    const subject = 'Welcome to SchoolPay+';
    const html = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #333;">Welcome to SchoolPay+, ${firstName}!</h1>
        <p style="color: #666; font-size: 16px;">
          Your account has been successfully created as a <strong>${role}</strong>.
        </p>
        <p style="color: #666; font-size: 16px;">
          You can now log in to start managing your school payments.
        </p>
        <div style="margin-top: 30px; padding: 20px; background-color: #f9f9f9; border-radius: 5px;">
          <p style="color: #666;">Welcome aboard!</p>
        </div>
        <p style="color: #666; font-size: 14px; margin-top: 30px;">
          If you have any questions, please don't hesitate to contact our support team.
        </p>
      </div>
    `;

    await this.sendEmail({ to, subject, html });
  }

  /**
   * Send password reset email
   */
  /**
   * Invitation to choose a password for an account created by someone else (or restored),
   * where the user hasn't set a password yet. Not a "reset": there is nothing to reset.
   */
  async sendSetPasswordEmail(
    to: string,
    firstName: string,
    token: string,
    options: { schoolName?: string | null; reason?: 'new' | 'restored'; expiresInHours?: number } = {},
  ): Promise<void> {
    const url = `${this.configService.get<string>('FRONTEND_URL', 'http://localhost:3000').replace(/\/+$/, '')}/forgot-password?token=${token}&invite=1`;
    const restored = options.reason === 'restored';
    const hours = options.expiresInHours ?? 72;
    const subject = restored ? 'Your Atom account has been restored: set a new password' : 'Set your password for Atom';
    const intro = restored
      ? 'Your Atom account has been restored. For your security, your old password no longer works, so please choose a new one.'
      : `An account has been created for you on Atom${options.schoolName ? ` for <strong>${options.schoolName}</strong>` : ''}. To start using it, choose your password.`;
    const html = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #333;">${restored ? 'Set a new password' : 'Set your password'}</h1>
        <p style="color: #666; font-size: 16px;">Hello ${firstName},</p>
        <p style="color: #666; font-size: 16px;">${intro}</p>
        <div style="text-align: center; margin: 30px 0;">
          <a href="${url}" style="display: inline-block; padding: 12px 30px; background-color: #4CAF50; color: white; text-decoration: none; border-radius: 5px;">
            Set password
          </a>
        </div>
        <p style="color: #666; font-size: 14px;">
          Or copy and paste this link into your browser:
        </p>
        <p style="color: #666; font-size: 12px; word-break: break-all;">
          ${url}
        </p>
        <p style="color: #999; font-size: 12px; margin-top: 30px;">
          This link will expire in ${hours} hours. If it expires, ask your school admin to send a new one.
          If you weren't expecting this email, you can ignore it.
        </p>
      </div>
    `;

    await this.sendEmail({ to, subject, html });
  }

  async sendPasswordResetEmail(
    to: string,
    firstName: string,
    resetToken: string,
  ): Promise<void> {
    const resetUrl = `${this.configService.get<string>('FRONTEND_URL', 'http://localhost:3000').replace(/\/+$/, '')}/forgot-password?token=${resetToken}`;
    const subject = 'Password Reset Request';
    const html = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #333;">Password Reset Request</h1>
        <p style="color: #666; font-size: 16px;">Hello ${firstName},</p>
        <p style="color: #666; font-size: 16px;">
          You requested to reset your password. Click the button below to create a new password:
        </p>
        <div style="text-align: center; margin: 30px 0;">
          <a href="${resetUrl}" style="display: inline-block; padding: 12px 30px; background-color: #4CAF50; color: white; text-decoration: none; border-radius: 5px;">
            Reset Password
          </a>
        </div>
        <p style="color: #666; font-size: 14px;">
          Or copy and paste this link into your browser:
        </p>
        <p style="color: #666; font-size: 12px; word-break: break-all;">
          ${resetUrl}
        </p>
        <p style="color: #999; font-size: 12px; margin-top: 30px;">
          This link will expire in 1 hour. If you didn't request a password reset, please ignore this email.
        </p>
      </div>
    `;

    await this.sendEmail({ to, subject, html });
  }

  /**
   * Send school creation notification
   */
  async sendSchoolCreatedNotification(
    to: string,
    schoolName: string,
    schoolCode: string,
  ): Promise<void> {
    const subject = `New School Created: ${schoolName}`;
    const html = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #333;">School Successfully Created!</h1>
        <p style="color: #666; font-size: 16px;">
          Congratulations! Your school has been successfully registered in SchoolPay+.
        </p>
        <div style="margin: 30px 0; padding: 20px; background-color: #f0f7ff; border-left: 4px solid #4CAF50;">
          <p style="margin: 0;"><strong>School Name:</strong> ${schoolName}</p>
          <p style="margin: 5px 0;"><strong>School Code:</strong> ${schoolCode}</p>
        </div>
        <p style="color: #666; font-size: 16px;">
          You can now start managing your school's fee payments and user accounts.
        </p>
      </div>
    `;

    await this.sendEmail({ to, subject, html });
  }

  /**
   * Send payment notification
   */
  async sendPaymentNotification(
    to: string,
    firstName: string,
    amount: string,
    description: string,
  ): Promise<void> {
    const subject = 'Payment Received';
    const html = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #4CAF50;">Payment Received</h1>
        <p style="color: #666; font-size: 16px;">Hello ${firstName},</p>
        <p style="color: #666; font-size: 16px;">
          We have successfully received your payment.
        </p>
        <div style="margin: 30px 0; padding: 20px; background-color: #f9f9f9; border-radius: 5px;">
          <p style="margin: 0;"><strong>Amount:</strong> ${amount}</p>
          <p style="margin: 5px 0;"><strong>Description:</strong> ${description}</p>
        </div>
        <p style="color: #666; font-size: 14px;">
          Thank you for using SchoolPay+!
        </p>
      </div>
    `;

    await this.sendEmail({ to, subject, html });
  }

  /**
   * Send email verification link
   */
  async sendVerificationEmail(
    to: string,
    firstName: string,
    verificationToken: string,
  ): Promise<void> {
    // Use backend verification endpoint so clicking the link verifies immediately.
    // Note: the API uses a global '/api' prefix (see app.setGlobalPrefix('api') in main.ts),
    // so ensure the base URL includes '/api'. If BACKEND_URL or API_URL already contains
    // a path, we avoid duplicating slashes.
    const rawBase =
      this.configService.get<string>('BACKEND_URL') ||
      this.configService.get<string>('API_URL') ||
      'http://localhost:3000/api';
    const base = rawBase.endsWith('/') ? rawBase.slice(0, -1) : rawBase;
    const verificationUrl = `${base}/auth/verify-email?token=${encodeURIComponent(verificationToken)}`;
    const subject = 'Verify Your Email Address';
    const html = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
        <h1 style="color: #333; text-align: center;">Verify Your Email</h1>
        <p style="color: #666; font-size: 16px;">Hello ${firstName},</p>
        <p style="color: #666; font-size: 16px;">
          Thank you for registering with Atom. Please click the button below to verify your email address.
        </p>
        <div style="text-align: center; margin: 30px 0;">
          <a href="${verificationUrl}" style="display: inline-block; padding: 12px 30px; background-color: #2196F3; color: white; text-decoration: none; border-radius: 5px; font-weight: bold;">
            Verify Email Address
          </a>
        </div>
        <p style="color: #666; font-size: 14px;">
          Or copy and paste this link into your browser:
        </p>
        <p style="color: #999; font-size: 12px; word-break: break-all; background-color: #f5f5f5; padding: 10px; border-radius: 3px;">
          ${verificationUrl}
        </p>
        <p style="color: #999; font-size: 12px; margin-top: 30px;">
          If you didn't create an Atom account, you can ignore this email. Every verification link we've sent you works until your email is verified.
        </p>
      </div>
    `;

    await this.sendEmail({ to, subject, html });
  }
}
