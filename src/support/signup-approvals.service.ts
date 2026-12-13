import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EmailService } from '../email/email.service';
import { PrismaService } from '../prisma/prisma.service';
import { DEFAULT_SUPPORT_EMAIL } from './support-tickets.service';

export const APPROVAL_STATUSES = ['PENDING', 'APPROVED', 'REJECTED'] as const;
export type ApprovalStatusValue = (typeof APPROVAL_STATUSES)[number];
export const APPROVAL_DECISIONS = ['APPROVE', 'REJECT'] as const;
export type ApprovalDecision = (typeof APPROVAL_DECISIONS)[number];

export const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Only an approved account may create a school. */
export const canCreateSchool = (status: string | null | undefined) => (status ?? 'APPROVED') === 'APPROVED';

/**
 * Email to support about a new sign-up. Table layout + inline styles so it renders in Gmail/Outlook.
 * The only link opens the Sign-ups page (log-in required); approving happens there, never from the email.
 */
export function signupNotificationHtml(s: {
  name: string;
  email: string;
  phone: string | null;
  emailVerified: boolean;
  signedUpAt: Date;
  pendingCount: number;
  reviewUrl: string | null;
}): string {
  const when = s.signedUpAt.toLocaleString('en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Africa/Kampala',
  });
  const row = (label: string, value: string) => `
              <tr>
                <td style="padding:10px 0;border-bottom:1px solid #eef0f3;color:#6b7280;font-size:14px;width:130px;vertical-align:top;">${label}</td>
                <td style="padding:10px 0;border-bottom:1px solid #eef0f3;color:#111827;font-size:14px;">${value}</td>
              </tr>`;
  const verified = s.emailVerified
    ? '<span style="display:inline-block;padding:2px 8px;border-radius:10px;background:#e8f5e9;color:#2e7d32;font-size:12px;">Verified</span>'
    : '<span style="display:inline-block;padding:2px 8px;border-radius:10px;background:#fff4e5;color:#b45309;font-size:12px;">Not verified yet</span>';
  const others = s.pendingCount - 1;
  const queue =
    others > 0
      ? `${others} other sign-up${others === 1 ? ' is' : 's are'} also waiting for review.`
      : 'This is the only sign-up waiting for review.';
  const action = s.reviewUrl
    ? `<a href="${escapeHtml(s.reviewUrl)}" style="display:inline-block;padding:12px 28px;background:#2196F3;color:#ffffff;text-decoration:none;border-radius:6px;font-weight:bold;font-size:15px;">Review sign-ups in Atom</a>`
    : '<span style="color:#374151;font-size:14px;">Open the Sign-ups page in Atom support to review it.</span>';

  return `
  <div style="background:#f4f6f8;padding:24px 12px;font-family:Arial,Helvetica,sans-serif;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:8px;overflow:hidden;">
      <tr>
        <td style="background:#2196F3;padding:18px 28px;color:#ffffff;font-size:13px;letter-spacing:0.5px;text-transform:uppercase;">Atom support</td>
      </tr>
      <tr>
        <td style="padding:28px;">
          <h1 style="margin:0 0 8px;color:#111827;font-size:22px;">New sign-up awaiting approval</h1>
          <p style="margin:0 0 20px;color:#4b5563;font-size:15px;line-height:1.5;">
            Someone has registered and wants to create a school. They can't create one until it's approved.
          </p>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #eef0f3;">
            ${row('Name', escapeHtml(s.name))}
            ${row('Email', `${escapeHtml(s.email)} &nbsp;${verified}`)}
            ${row('Phone', escapeHtml(s.phone ?? 'Not given'))}
            ${row('Signed up', `${escapeHtml(when)} (Kampala time)`)}
          </table>
          <div style="text-align:center;margin:28px 0 12px;">${action}</div>
          <p style="margin:0;text-align:center;color:#6b7280;font-size:13px;">${queue}</p>
        </td>
      </tr>
      <tr>
        <td style="padding:16px 28px;background:#f9fafb;color:#9ca3af;font-size:12px;line-height:1.5;">
          Approve or reject sign-ups only from inside Atom, signed in as support. This email never contains approval links.
        </td>
      </tr>
    </table>
  </div>`;
}

const SIGNUP_SELECT = {
  id: true,
  email: true,
  first_name: true,
  last_name: true,
  phone: true,
  email_verified: true,
  created_at: true,
  approval_status: true,
  approval_decided_at: true,
  approval_decided_by: true,
  approval_reason: true,
} as const;

/**
 * Self-registered accounts wait for support (SUPER_ADMIN) to approve them in the app before they can
 * create a school. Support is emailed about each sign-up; the email has no approve/reject links.
 */
@Injectable()
export class SignupApprovalsService {
  private readonly logger = new Logger(SignupApprovalsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly email: EmailService,
    private readonly config: ConfigService,
  ) {}

  private get supportEmail() {
    return this.config.get<string>('SUPPORT_EMAIL') || DEFAULT_SUPPORT_EMAIL;
  }

  private get appUrl() {
    return (this.config.get<string>('FRONTEND_URL') ?? '').replace(/\/+$/, '');
  }

  /** Called right after self-registration: marks the account PENDING and tells support. */
  async markPendingAndNotify(userId: string): Promise<void> {
    await this.prisma.user.update({ where: { id: userId }, data: { approval_status: 'PENDING' } });
    await this.notifySupport(userId);
  }

  /** Emails support about a pending sign-up; sets `approval_notified_at` on success. Never throws. */
  async notifySupport(userId: string): Promise<boolean> {
    const u = await this.prisma.user.findUnique({ where: { id: userId }, select: SIGNUP_SELECT });
    if (!u || u.approval_status !== 'PENDING') return false;
    const pendingCount = await this.prisma.user.count({ where: { approval_status: 'PENDING', deleted_at: null } });
    const html = signupNotificationHtml({
      name: `${u.first_name} ${u.last_name}`,
      email: u.email,
      phone: u.phone,
      emailVerified: u.email_verified,
      signedUpAt: u.created_at,
      pendingCount,
      reviewUrl: this.appUrl ? `${this.appUrl}/support/signups` : null,
    });
    try {
      await this.email.sendEmail({ to: this.supportEmail, subject: `[Atom] New sign-up awaiting approval`, html });
      await this.prisma.user.update({ where: { id: u.id }, data: { approval_notified_at: new Date() } });
      return true;
    } catch (err) {
      this.logger.error(`Sign-up ${u.id} saved but the support email failed; will retry`, err as Error);
      return false;
    }
  }

  /** Daily job: re-send support emails for pending sign-ups that failed earlier. */
  async retryUnsentNotifications(): Promise<number> {
    const pending = await this.prisma.user.findMany({
      where: { approval_status: 'PENDING', approval_notified_at: null, deleted_at: null },
      select: { id: true },
      take: 50,
      orderBy: { created_at: 'asc' },
    });
    let sent = 0;
    for (const p of pending) if (await this.notifySupport(p.id)) sent++;
    return sent;
  }

  list(status: ApprovalStatusValue = 'PENDING') {
    return this.prisma.user.findMany({
      where: { approval_status: status, deleted_at: null },
      select: SIGNUP_SELECT,
      orderBy: { created_at: status === 'PENDING' ? 'asc' : 'desc' },
      take: 200,
    });
  }

  async decide(actorId: string, userId: string, decision: ApprovalDecision, reason?: string) {
    const u = await this.prisma.user.findFirst({ where: { id: userId, deleted_at: null }, select: SIGNUP_SELECT });
    if (!u) throw new NotFoundException('Sign-up not found');
    const status: ApprovalStatusValue = decision === 'APPROVE' ? 'APPROVED' : 'REJECTED';
    if (u.approval_status === status) throw new BadRequestException(`This sign-up is already ${status.toLowerCase()}`);
    const cleanReason = reason?.trim().slice(0, 1000) || null;

    const updated = await this.prisma.user.update({
      where: { id: u.id },
      data: {
        approval_status: status,
        approval_decided_at: new Date(),
        approval_decided_by: actorId,
        approval_reason: cleanReason,
      },
      select: SIGNUP_SELECT,
    });

    const login = this.appUrl ? `<p><a href="${escapeHtml(this.appUrl)}">Open Atom</a></p>` : '';
    const html =
      status === 'APPROVED'
        ? `<div style="font-family: Arial, sans-serif; max-width: 600px;">
             <p>Hi ${escapeHtml(u.first_name)},</p>
             <p>Your Atom account has been approved. You can now create your school.</p>${login}
           </div>`
        : `<div style="font-family: Arial, sans-serif; max-width: 600px;">
             <p>Hi ${escapeHtml(u.first_name)},</p>
             <p>Your request to create a school on Atom was not approved.</p>
             ${cleanReason ? `<p><b>Reason:</b> ${escapeHtml(cleanReason)}</p>` : ''}
             <p>If you think this is a mistake, reply to this email or contact ${escapeHtml(this.supportEmail)}.</p>
           </div>`;
    try {
      await this.email.sendEmail({
        to: u.email,
        subject: status === 'APPROVED' ? 'Your Atom account is approved' : 'Your Atom sign-up',
        html,
      });
    } catch (err) {
      // The decision is saved; the user sees it in the app anyway
      this.logger.error(`Sign-up ${u.id} ${status} but the email to the user failed`, err as Error);
    }
    return updated;
  }
}
