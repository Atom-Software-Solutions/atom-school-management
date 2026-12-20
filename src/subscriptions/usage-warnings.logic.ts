/** Usage warnings at 80% and 100% of a month's allowance (Phase 4b). Pure; the service loads the numbers. */

export type UsageWarningKind = 'CREDITS' | 'CHAT';
export interface UsageWarning {
  kind: UsageWarningKind;
  level: 80 | 100;
  used: number;
  limit: number;
}

/** Highest level reached for one allowance, or null. A limit of 0 or none never warns. */
export function warningLevel(used: number, limit: number | null): 80 | 100 | null {
  if (!limit || limit <= 0) return null;
  if (used >= limit) return 100;
  if (used >= limit * 0.8) return 80;
  return null;
}

/** The warnings that apply now: message credits from this month's allowance, and Ask Atom questions. */
export function currentWarnings(v: { credits: { allowance: number; used: number }; chat: { used: number; limit: number | null } }): UsageWarning[] {
  const out: UsageWarning[] = [];
  const c = warningLevel(v.credits.used, v.credits.allowance);
  if (c) out.push({ kind: 'CREDITS', level: c, used: v.credits.used, limit: v.credits.allowance });
  const q = warningLevel(v.chat.used, v.chat.limit);
  if (q) out.push({ kind: 'CHAT', level: q, used: v.chat.used, limit: v.chat.limit! });
  return out;
}

/** Sent once per school, kind, level and month: e.g. "CREDITS_80:2026-12". */
export const warningKey = (w: Pick<UsageWarning, 'kind' | 'level'>, month: string) => `${w.kind}_${w.level}:${month}`;

export function warningEmail(
  w: UsageWarning,
  v: { school: string; firstName: string; resetsOn: string; hasTopup: boolean; app: string },
): { subject: string; html: string } {
  const n = (x: number) => x.toLocaleString('en-US');
  const link = v.app ? ` (<a href="${v.app}">${v.app}</a>)` : '';
  const p = (t: string) => `<p style="color:#444;font-size:15px;line-height:1.5">${t}</p>`;
  let subject: string;
  let body: string;
  if (w.kind === 'CREDITS' && w.level === 80) {
    subject = `${v.school} has used 80% of this month's message credits`;
    body =
      p(`${v.school} has used ${n(w.used)} of this month's ${n(w.limit)} message credits. They reset on ${v.resetsOn}.`) +
      p(
        `When they run out, SMS and WhatsApp messages stop until the reset${v.hasTopup ? ', or until your bought credits are used' : ''}. Email messages are always free.`,
      );
  } else if (w.kind === 'CREDITS') {
    subject = `${v.school} has used all of this month's message credits`;
    body =
      p(`${v.school} has used all ${n(w.limit)} of this month's message credits. They reset on ${v.resetsOn}.`) +
      p(
        v.hasTopup
          ? 'SMS and WhatsApp messages now use your bought credits.'
          : "SMS and WhatsApp messages can't be sent until then. Email messages still send, and everything else in Atom keeps working.",
      );
  } else if (w.level === 80) {
    subject = `${v.school} has used 80% of this month's Ask Atom questions`;
    body = p(`Your staff have asked ${n(w.used)} of this month's ${n(w.limit)} Ask Atom questions. They reset on ${v.resetsOn}.`);
  } else {
    subject = `${v.school} has used all of this month's Ask Atom questions`;
    body = p(
      `Your staff have asked all ${n(w.limit)} of this month's Ask Atom questions, so Ask Atom will answer again on ${v.resetsOn}. Support tickets still work.`,
    );
  }
  const html =
    `<div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;padding:20px">` +
    p(`Hello ${v.firstName},`) +
    body +
    p(`A School Admin can see the plan and usage in Atom${link}, or reply to this email and we'll help with a bigger plan.`) +
    `</div>`;
  return { subject, html };
}
