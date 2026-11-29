export const TARGET_QUALITY_HEIGHTS = [480, 360] as const;
export type TargetQualityHeight = (typeof TARGET_QUALITY_HEIGHTS)[number];

export interface ParsedQualityOption {
  height: number;
  isAuto: boolean;
}

export function parseQualityLabel(raw: string): ParsedQualityOption | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const isAuto = /^auto\b/i.test(trimmed);
  const match = /\b(\d{3,4})p(?:\d+)?\b/i.exec(trimmed);
  if (!match) {
    return isAuto ? { height: 0, isAuto: true } : null;
  }
  const height = Number(match[1]);
  if (!Number.isFinite(height) || height <= 0) return null;
  return { height, isAuto };
}

export function selectTargetQualityHeight(
  availableHeights: readonly number[],
): TargetQualityHeight | null {
  for (const preferred of TARGET_QUALITY_HEIGHTS) {
    if (availableHeights.includes(preferred)) {
      return preferred;
    }
  }
  return null;
}

export function assertPreparedResolution(
  actualHeight: number,
  targetHeight: TargetQualityHeight,
): void {
  if (!Number.isFinite(actualHeight) || actualHeight !== targetHeight) {
    throw new Error(
      `Video resolution mismatch: expected ${targetHeight}p, got ${actualHeight}p`,
    );
  }
}
