/**
 * Where a request came from: IP address, browser, and approximate location. Vercel adds the
 * visitor's city and country to each request (x-vercel-ip-city / -country); elsewhere there is
 * no location. City-level only, by design (personal data).
 */
export function requestOrigin(req: any): { ipAddress?: string; userAgent?: string; location?: string } {
  const h = req?.headers ?? {};
  const forwarded = typeof h['x-forwarded-for'] === 'string' ? h['x-forwarded-for'].split(',')[0].trim() : undefined;
  const decode = (v: unknown) => {
    if (typeof v !== 'string' || !v) return undefined;
    try {
      return decodeURIComponent(v);
    } catch {
      return v;
    }
  };
  const city = decode(h['x-vercel-ip-city']);
  const country = decode(h['x-vercel-ip-country']);
  const location = decode(h['x-geo-location']) ?? ([city, country].filter(Boolean).join(', ') || undefined);
  return { ipAddress: forwarded || req?.ip, userAgent: typeof h['user-agent'] === 'string' ? h['user-agent'] : undefined, location };
}

/** "Kampala, UG" → "UG" (the last part), for spotting sign-ins from a new country */
export const countryOf = (location?: string | null) => (location ? location.split(',').pop()!.trim() || null : null);
