export const DEFAULT_ROTATION_WEEKS = 8;
export const ROTATION_WEEK_OPTIONS = [4, 6, 8, 10, 12, 16];

export function parseRotationWeeks(value) {
  const weeks = typeof value === 'string' ? Number(value) : value;
  return ROTATION_WEEK_OPTIONS.includes(weeks) ? weeks : null;
}

export function getRotationWeeks(profile) {
  return parseRotationWeeks(profile?.rotationWeeks) ?? DEFAULT_ROTATION_WEEKS;
}
