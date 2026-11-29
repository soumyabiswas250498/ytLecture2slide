export const SUPPORTED_VIDEO_HEIGHTS = [360, 480, 720] as const;
export const MAX_CAPTURE_HEIGHT = Math.max(...SUPPORTED_VIDEO_HEIGHTS);

export function assertSupportedResolution(height: number): void {
  if (!SUPPORTED_VIDEO_HEIGHTS.some((supported) => supported === height)) {
    throw new Error(
      `Select 360p, 480p or 720p in YouTube, wait for buffering, then start/resume (current ${height}p)`,
    );
  }
}
