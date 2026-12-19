import { MAX_PHOTO_BYTES, PHOTO_TYPES } from './reportApi';

const MAX_ORIGINAL_BYTES = 30 * 1024 * 1024;
const MAX_EDGE_PX = 2048;

export type PhotoProblem = 'type' | 'size' | 'read';

export class PhotoError extends Error {
  constructor(public readonly problem: PhotoProblem) {
    super(problem);
  }
}

/**
 * Re-encodes the picture as JPEG on a canvas. This drops EXIF (including GPS) and metadata, applies the
 * camera orientation, and keeps the upload under the 5 MB limit. The original file is never uploaded.
 */
export async function cleanPhoto(file: File): Promise<Blob> {
  if (!PHOTO_TYPES.includes(file.type)) throw new PhotoError('type');
  if (file.size > MAX_ORIGINAL_BYTES) throw new PhotoError('size');
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new PhotoError('read');
  }
  try {
    const scale = Math.min(1, MAX_EDGE_PX / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new PhotoError('read');
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
    if (!blob) throw new PhotoError('read');
    if (blob.size > MAX_PHOTO_BYTES) throw new PhotoError('size');
    return blob;
  } finally {
    bitmap.close();
  }
}
