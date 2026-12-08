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
  return createHash('sha1').update(toSign + apiSecret).digest('hex');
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
  if (start < 0 || parts[start + 2] !== schoolId) return "That image belongs to a different school.";
  return null;
}
