/**
 * Images on printed report cards. The header boxes are 96px; Cloudinary images are fetched at
 * 3x that for sharp printing, as JPEG for photos and PNG for logos (keeps transparency), so the
 * PDF stays small and Chrome never has to embed a full-size upload.
 */
const CLOUDINARY_UPLOAD = /^(https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\/)(.*)$/;
const PRINT_PX = 288;

export function reportCardImage(url: string | null | undefined, kind: 'logo' | 'photo'): string | null {
  if (!url) return null;
  const m = CLOUDINARY_UPLOAD.exec(url);
  if (m) {
    const t = kind === 'logo' ? `f_png,q_auto,c_fit,w_${PRINT_PX},h_${PRINT_PX}` : `f_jpg,q_auto,c_fill,g_face,w_${PRINT_PX},h_${PRINT_PX}`;
    return `${m[1]}${t}/${m[2]}`;
  }
  // Older photos stored inline, or images on other https hosts, are used as they are
  return url.startsWith('data:image/') || url.startsWith('https://') ? url : null;
}
