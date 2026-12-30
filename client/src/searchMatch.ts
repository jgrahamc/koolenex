import type { EnrichedGA } from '../../shared/types.ts';

type SearchField = string | number | null | undefined;

/** Case-, accent- and whitespace-insensitive text. Keep KNX punctuation (/, ., -). */
export function normalizeSearch(value: SearchField): string {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** Every term must occur in this record, in any order, possibly across fields. */
export function matchesSearch(
  query: string,
  ...fields: SearchField[]
): boolean {
  const tokens = normalizeSearch(query).split(' ').filter(Boolean);
  if (!tokens.length) return true;
  const normalized = fields.map(normalizeSearch);
  return tokens.every((token) =>
    normalized.some((field) => field.includes(token)),
  );
}

/** Relevance within a single field: exact > prefix > phrase > unordered terms. */
export function searchFieldRank(query: string, field: SearchField): number {
  const q = normalizeSearch(query);
  const f = normalizeSearch(field);
  if (!q || !f) return 0;
  if (f === q) return 4;
  if (f.startsWith(q)) return 3;
  if (f.includes(q)) return 2;
  return matchesSearch(q, f) ? 1 : 0;
}

/** All searchable metadata for a single GA; reused by every GA picker/filter. */
export function gaSearchFields(ga: EnrichedGA | undefined): SearchField[] {
  return ga
    ? [
        ga.address,
        ga.name,
        ga.dpt,
        ga.description,
        ga.comment,
        ga.main_group_name,
        ga.middle_group_name,
      ]
    : [];
}
