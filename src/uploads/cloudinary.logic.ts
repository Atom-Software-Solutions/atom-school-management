/**
 * Cloudinary image uploads. The browser uploads straight to Cloudinary with a short-lived
 * signature from us, so files never pass through our server (Vercel caps bodies at 4.5 MB)
 * and the API secret never leaves it. Pure: no network calls.
 */
import { createHash, randomUUID } from 'crypto';

export interface CloudinaryConfig {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
}

/** From CLOUDINARY_URL (cloudinary://key:secret@cloud) or the three separate variables. */
export function cloudinaryConfig(env: Record<string, string | undefined>): CloudinaryConfig | null {
  const url = env.CLOUDINARY_URL?.trim();
  if (url) {
    const m = /^cloudinary:\/\/([^:]+):([^@]+)@([^/?#]+)/.exec(url);
    if (m) return { apiKey: decodeURIComponent(m[1]), apiSecret: decodeURIComponent(m[2]), cloudName: m[3] };
  }
  const cloudName = env.CLOUDINARY_CLOUD_NAME?.trim();
  const apiKey = env.CLOUDINARY_API_KEY?.trim();
  const apiSecret = env.CLOUDINARY_API_SECRET?.trim();
  return cloudName && apiKey && apiSecret ? { cloudName, apiKey, apiSecret } : null;
}

export type ImageKind = 'SCHOOL_LOGO' | 'STUDENT_PHOTO';
export const IMAGE_KINDS: ImageKind[] = ['SCHOOL_LOGO', 'STUDENT_PHOTO'];

/** Everything for one school lives under its own folder, so a URL proves which school it belongs to. */
export const schoolFolder = (schoolId: string) => `atom/schools/${schoolId}`;

export const ALLOWED_FORMATS = 'jpg,jpeg,png,webp';
/** Largest file the app lets people pick (Cloudinary's free plan allows 10 MB). */
export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
/** Applied by Cloudinary on upload, so we never store a huge original. */
const INCOMING = { SCHOOL_LOGO: 'c_limit,w_1000,h_1000', STUDENT_PHOTO: 'c_limit,w_800,h_800' } as const;

/** Cloudinary's signature: SHA-1 of the sorted params (k=v joined with &) followed by the secret. */
export function signParams(params: Record<string, string | number>, apiSecret: string): string {
  const toSign = Object.keys(params)
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join('&');
  return createHash('sha1')
    .update(toSign + apiSecret)
    .digest('hex');
}

export interface UploadTicket {
  upload_url: string;
  api_key: string;
  timestamp: number;
  signature: string;
  /** Send these to Cloudinary exactly as given (they are what was signed) */
  params: Record<string, string>;
  max_bytes: number;
}

/**
 * A signed upload for one image. The logo keeps one fixed id per school (a new upload replaces
 * the old one and the CDN copy is refreshed); student photos get a fresh id each time.
 */
export function uploadTicket(cfg: CloudinaryConfig, schoolId: string, kind: ImageKind, now = new Date(), id: string = randomUUID()): UploadTicket {
  const folder = schoolFolder(schoolId);
  const params: Record<string, string> = {
    allowed_formats: ALLOWED_FORMATS,
    public_id: kind === 'SCHOOL_LOGO' ? `${folder}/logo` : `${folder}/students/${id}`,
    transformation: INCOMING[kind],
    ...(kind === 'SCHOOL_LOGO' ? { overwrite: 'true', invalidate: 'true' } : {}),
  };
  const timestamp = Math.floor(now.getTime() / 1000);
  return {
    upload_url: `https://api.cloudinary.com/v1_1/${cfg.cloudName}/image/upload`,
    api_key: cfg.apiKey,
    timestamp,
    signature: signParams({ ...params, timestamp }, cfg.apiSecret),
    params,
    max_bytes: MAX_UPLOAD_BYTES,
  };
}

/**
 * Checks an image URL a school wants to save. Empty clears it. Otherwise it must be an image
 * in this school's folder on our Cloudinary account: no other schools' images, no data: URLs
 * (they bloat the database and every response), and no arbitrary sites.
 * Returns an error message, or null when the URL is fine.
 */
export function imageUrlProblem(url: string | null | undefined, schoolId: string, cfg: CloudinaryConfig | null): string | null {
  if (url === null || url === undefined || url === '') return null;
  if (url.startsWith('data:')) return 'Upload the image instead of embedding it.';
  if (!cfg) return 'Image uploads are not set up yet.';
  const prefix = `https://res.cloudinary.com/${cfg.cloudName}/image/upload/`;
  if (!url.startsWith(prefix)) return 'The image must be uploaded through Atom.';
  // After /upload/ come optional transformations and a version (v123), then the public id
  const rest = url.slice(prefix.length).split('?')[0];
  const parts = rest.split('/');
  const start = parts.findIndex((p, i) => p === 'atom' && parts[i + 1] === 'schools');
  if (start < 0 || parts[start + 2] !== schoolId) return 'That image belongs to a different school.';
  return null;
}

// ─── Staff chat attachments ─────────────────────────────────────────────────

export type ChatUploadKind = 'image' | 'file';

/** Photos people can attach (resized on upload) */
export const CHAT_IMAGE_FORMATS = 'jpg,jpeg,png,webp,gif';
/** Documents people can attach (stored as-is, downloaded by link) */
export const CHAT_FILE_FORMATS = ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'csv', 'txt'];
/** Largest attachment (Cloudinary's free plan allows 10 MB a file) */
export const MAX_CHAT_UPLOAD_BYTES = 10 * 1024 * 1024;
/** Most attachments on one message */
export const MAX_CHAT_ATTACHMENTS = 5;

/** A chat's own folder, inside the school's */
export const chatFolder = (schoolId: string, chatId: string) => `${schoolFolder(schoolId)}/chat/${chatId}`;

/** The extension of a file name, lower case ("Report.PDF" → "pdf") */
export const extensionOf = (name: string) => (/\.([a-z0-9]{1,5})$/i.exec(name.trim())?.[1] ?? '').toLowerCase();

/**
 * A signed upload for one chat attachment. Photos are resized (longest side 1600px). Documents
 * are stored as raw files; their id keeps the extension so they download with the right type.
 */
export function chatUploadTicket(
  cfg: CloudinaryConfig,
  schoolId: string,
  chatId: string,
  kind: ChatUploadKind,
  fileName: string,
  now = new Date(),
  id: string = randomUUID(),
): UploadTicket {
  const folder = chatFolder(schoolId, chatId);
  let params: Record<string, string>;
  if (kind === 'image') {
    params = { allowed_formats: CHAT_IMAGE_FORMATS, public_id: `${folder}/${id}`, transformation: 'c_limit,w_1600,h_1600' };
  } else {
    const ext = extensionOf(fileName);
    if (!CHAT_FILE_FORMATS.includes(ext)) throw new Error(`Attach a ${CHAT_FILE_FORMATS.map((f) => f.toUpperCase()).join(', ')} file`);
    params = { public_id: `${folder}/${id}.${ext}` };
  }
  const timestamp = Math.floor(now.getTime() / 1000);
  return {
    upload_url: `https://api.cloudinary.com/v1_1/${cfg.cloudName}/${kind === 'image' ? 'image' : 'raw'}/upload`,
    api_key: cfg.apiKey,
    timestamp,
    signature: signParams({ ...params, timestamp }, cfg.apiSecret),
    params,
    max_bytes: MAX_CHAT_UPLOAD_BYTES,
  };
}

export interface ChatAttachment {
  url: string;
  name: string;
  size: number;
  kind: ChatUploadKind;
  width?: number;
  height?: number;
}

/**
 * Checks the attachments on a message: at most 5, each uploaded through Atom into this chat's
 * folder (so nobody can attach another school's or another chat's files, or any other site).
 * Returns an error message, or null when they're fine.
 */
export function chatAttachmentsProblem(list: ChatAttachment[] | undefined, schoolId: string, chatId: string, cfg: CloudinaryConfig | null): string | null {
  if (!list?.length) return null;
  if (list.length > MAX_CHAT_ATTACHMENTS) return `Attach at most ${MAX_CHAT_ATTACHMENTS} files to one message`;
  if (!cfg) return 'File uploads are not set up yet.';
  const folder = `${chatFolder(schoolId, chatId)}/`;
  for (const a of list) {
    const prefix = `https://res.cloudinary.com/${cfg.cloudName}/${a.kind === 'image' ? 'image' : 'raw'}/upload/`;
    if (!a.url?.startsWith(prefix)) return 'Attachments must be uploaded through Atom.';
    // After /upload/ may come a version (v123); then the public id
    const id = a.url
      .slice(prefix.length)
      .split('?')[0]
      .replace(/^v\d+\//, '');
    if (!id.startsWith(folder) || id.includes('..')) return 'That attachment belongs to a different chat.';
    if (!(a.size > 0) || a.size > MAX_CHAT_UPLOAD_BYTES) return 'Attachments must be under 10 MB.';
    if (!a.name?.trim() || a.name.length > 200) return 'Each attachment needs a file name.';
  }
  return null;
}
