export const MAX_CHART_IMAGE_STORAGE_BYTES = 22 * 1024 * 1024;

export function serializeChartImages(images: string[]): string {
  if (images.length > 1) return JSON.stringify(images);
  return images[0] ?? "";
}

export function isChartImageStorageWithinLimit(images: string[]): boolean {
  return new TextEncoder().encode(serializeChartImages(images)).byteLength <= MAX_CHART_IMAGE_STORAGE_BYTES;
}
