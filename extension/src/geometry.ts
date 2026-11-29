export function objectFitFrame(
  rect: { x: number; y: number; width: number; height: number },
  videoWidth: number,
  videoHeight: number,
): { x: number; y: number; width: number; height: number } {
  const scale = Math.min(rect.width / videoWidth, rect.height / videoHeight);
  const width = videoWidth * scale,
    height = videoHeight * scale;
  return {
    x: rect.x + (rect.width - width) / 2,
    y: rect.y + (rect.height - height) / 2,
    width,
    height,
  };
}

export function isSafeVideoTransform(matrix: {
  a: number;
  b: number;
  c: number;
  d: number;
  is2D: boolean;
}): boolean {
  return (
    matrix.is2D &&
    matrix.a > 0 &&
    matrix.d > 0 &&
    Math.abs(matrix.a - matrix.d) < 1e-6 &&
    Math.abs(matrix.b) < 1e-6 &&
    Math.abs(matrix.c) < 1e-6
  );
}
export function fitPreservesFrame(
  fit: string,
  rectAspect: number,
  videoAspect: number,
): boolean {
  return (
    fit === "contain" ||
    (["fill", "cover"].includes(fit) &&
      Math.abs(rectAspect - videoAspect) < 1e-6)
  );
}
