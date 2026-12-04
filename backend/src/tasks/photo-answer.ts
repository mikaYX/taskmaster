/** A photo step holds several pictures; records saved before that hold a single identifier. */
export const MAX_PHOTOS_PER_STEP = 10;

export function photoIdsOf(value: unknown): string[] {
  if (value === undefined || value === null || value === '') return [];
  return (Array.isArray(value) ? (value as unknown[]) : [value]).map(String);
}

const EVIDENCE_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isPhotoAnswer(value: unknown): boolean {
  const ids = Array.isArray(value) ? (value as unknown[]) : [value];
  return (
    ids.length > 0 &&
    ids.length <= MAX_PHOTOS_PER_STEP &&
    new Set(ids).size === ids.length &&
    ids.every((id) => typeof id === 'string' && EVIDENCE_ID.test(id))
  );
}
