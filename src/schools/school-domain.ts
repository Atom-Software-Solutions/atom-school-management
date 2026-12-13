/**
 * A school's domain is a slug made from its name, e.g. "St. Mary's College, Kampala" -> "st-marys-college-kampala".
 * Kept unique by adding -2, -3, ... when it is taken.
 */
export function slugifySchoolName(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '') // accents: "é" -> "e"
    .toLowerCase()
    .replace(/['’]/g, '') // "mary's" -> "marys"
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50)
    .replace(/-+$/, '');
  return slug.length >= 3 ? slug : `school${slug ? `-${slug}` : ''}`;
}

/** The first of `base`, `base-2`, `base-3`, ... not in `taken`. */
export function firstFreeDomain(base: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  if (!used.has(base)) return base;
  for (let n = 2; ; n++) if (!used.has(`${base}-${n}`)) return `${base}-${n}`;
}
