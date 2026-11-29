import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomBytes } from 'crypto';
import { EmailService } from '../../email/email.service';
import { RequestContext } from '../request-context';

export interface ErrorReportContext {
  method?: string;
  /** Path only: the query string can hold personal data */
  path?: string;
}

/** The same problem (error code + route) is emailed at most once per window. */
export const REPORT_DEDUPE_MS = 15 * 60 * 1000;
/** And never more than this many emails per hour, e.g. when the database is down. */
export const MAX_REPORTS_PER_HOUR = 20;

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export const newErrorReference = () => `ERR-${randomBytes(4).toString('hex').toUpperCase()}`;

/**
 * Sends unexpected server errors to the support email for review. Users only ever see the
 * reference, which support can search for in the email and the logs.
 */
@Injectable()
export class ErrorReporterService {
  private readonly logger = new Logger('ErrorReporter');
  private readonly lastSent = new Map<string, number>();
  private sentThisHour: number[] = [];

  constructor(
    private readonly email: EmailService,
    private readonly config: ConfigService,
  ) {}

  /** Logs the error, emails support (deduplicated, never throws) and returns the reference. */
  report(err: unknown, ctx: ErrorReportContext = {}): string {
    const reference = newErrorReference();
    const e = err as { name?: string; code?: string; message?: string; stack?: string; meta?: unknown };
    this.logger.error(`${reference} ${ctx.method ?? ''} ${ctx.path ?? ''} ${e?.name ?? 'Error'} ${e?.code ?? ''}`, e?.stack);

    if (this.shouldEmail(`${e?.code ?? e?.name}|${ctx.method}|${ctx.path}`)) {
      void this.sendEmail(reference, e, ctx).catch((mailErr) =>
        this.logger.error(`${reference}: could not email the error report`, mailErr as Error),
      );
    }
    return reference;
  }

  /** Visible for tests. */
  shouldEmail(signature: string, now = Date.now()): boolean {
    if (this.config.get<string>('NODE_ENV') === 'test') return false;
    const last = this.lastSent.get(signature);
    if (last !== undefined && now - last < REPORT_DEDUPE_MS) return false;
    this.sentThisHour = this.sentThisHour.filter((t) => now - t < 60 * 60 * 1000);
    if (this.sentThisHour.length >= MAX_REPORTS_PER_HOUR) return false;
    this.lastSent.set(signature, now);
    this.sentThisHour.push(now);
    if (this.lastSent.size > 500) this.lastSent.clear();
    return true;
  }

  private async sendEmail(
    reference: string,
    e: { name?: string; code?: string; message?: string; stack?: string; meta?: unknown },
    ctx: ErrorReportContext,
  ) {
    const who = RequestContext.get();
    const to = this.config.get<string>('SUPPORT_EMAIL') || 'info.atomsoftware@gmail.com';
    const env = this.config.get<string>('NODE_ENV') || 'development';
    const rows: [string, string | undefined][] = [
      ['Reference', reference],
      ['Time', new Date().toISOString()],
      ['Environment', env],
      ['Request', `${ctx.method ?? ''} ${ctx.path ?? ''}`],
      ['User id', who?.userId],
      ['Role', who?.role],
      ['School id', who?.schoolId ?? undefined],
      ['Error', `${e?.name ?? 'Error'}${e?.code ? ` (${e.code})` : ''}`],
    ];
    const meta = e?.meta ? JSON.stringify(e.meta, null, 2) : '';
    const html = `
      <div style="font-family: Arial, sans-serif; max-width: 800px;">
        <h2>Server error ${reference}</h2>
        <p>A user got a generic error message with this reference. Details for review:</p>
        <table style="border-collapse: collapse;">
          ${rows
            .filter(([, v]) => v)
            .map(([k, v]) => `<tr><td style="padding:2px 12px 2px 0;color:#666">${k}</td><td>${escapeHtml(String(v))}</td></tr>`)
            .join('')}
        </table>
        <h3>Message</h3>
        <pre style="white-space:pre-wrap;background:#f6f6f6;padding:8px">${escapeHtml((e?.message ?? '').slice(0, 4000))}</pre>
        ${meta ? `<h3>Details</h3><pre style="white-space:pre-wrap;background:#f6f6f6;padding:8px">${escapeHtml(meta.slice(0, 2000))}</pre>` : ''}
        <h3>Stack</h3>
        <pre style="white-space:pre-wrap;background:#f6f6f6;padding:8px;font-size:11px">${escapeHtml((e?.stack ?? '').slice(0, 6000))}</pre>
        <p style="color:#999;font-size:12px">Similar errors on the same route are emailed at most once every 15 minutes.</p>
      </div>`;
    await this.email.sendEmail({ to, subject: `[Atom error ${env}] ${reference} ${e?.code ?? e?.name ?? 'Error'} on ${ctx.method} ${ctx.path}`, html });
  }
}
