import type {
  ImageSlice,
  PreparedImagePayload,
  PreparedVideoPayload,
} from '../shared/types.ts';

export type MediaFormat = 'gif' | 'png' | 'jpeg' | 'webp' | 'mp4' | 'webm' | 'unknown';

const MAX_FIGMA_IMAGE_DIM = 4096;
const SLICE_HEIGHT = 4000;
const MAX_VIDEO_BYTES = 100 * 1024 * 1024; // 100 MB

export function sniffMediaFormat(
  bytes: Uint8Array,
  contentType = '',
  url = ''
): MediaFormat {
  // Magic bytes take priority
  if (bytes.length >= 6) {
    // GIF87a / GIF89a
    if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
      return 'gif';
    }
    // PNG
    if (
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47
    ) {
      return 'png';
    }
    // JPEG
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
      return 'jpeg';
    }
  }

  if (bytes.length >= 12) {
    // RIFF....WEBP
    if (
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    ) {
      return 'webp';
    }
    // MP4 / MOV ftyp box
    if (bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) {
      return 'mp4';
    }
    // WebM EBML header
    if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
      return 'webm';
    }
  }

  const ct = contentType.toLowerCase();
  if (ct.includes('image/gif')) return 'gif';
  if (ct.includes('image/png')) return 'png';
  if (ct.includes('image/jpeg') || ct.includes('image/jpg')) return 'jpeg';
  if (ct.includes('image/webp')) return 'webp';
  if (ct.includes('video/webm')) return 'webm';
  if (ct.includes('video/mp4') || ct.includes('video/quicktime')) return 'mp4';

  const lowerUrl = url.toLowerCase();
  if (/\.gif(?:[?#]|$)/.test(lowerUrl)) return 'gif';
  if (/\.png(?:[?#]|$)/.test(lowerUrl)) return 'png';
  if (/\.jpe?g(?:[?#]|$)/.test(lowerUrl)) return 'jpeg';
  if (/\.webp(?:[?#]|$)/.test(lowerUrl)) return 'webp';
  if (/\.webm(?:[?#]|$)/.test(lowerUrl)) return 'webm';
  if (/\.(?:mp4|mov|m4v)(?:[?#]|$)/.test(lowerUrl)) return 'mp4';

  return 'unknown';
}

export function parseGifDimensions(
  bytes: Uint8Array
): { width: number; height: number } | null {
  if (bytes.length < 10) return null;
  if (bytes[0] !== 0x47 || bytes[1] !== 0x49 || bytes[2] !== 0x46 || bytes[3] !== 0x38) {
    return null;
  }
  const width = bytes[6] | (bytes[7] << 8);
  const height = bytes[8] | (bytes[9] << 8);
  if (width <= 0 || height <= 0) return null;
  return { width, height };
}

export function normalizeProxyUrl(proxyUrl: string): string {
  return proxyUrl.trim().replace(/\/+$/, '');
}

export async function fetchMediaBytes(
  urls: string[],
  proxyUrl: string,
  allowDirectFirst = true
): Promise<{ bytes: Uint8Array; contentType: string; sourceUrl: string }> {
  const cleanUrls = urls.filter((u) => typeof u === 'string' && u.trim().length > 0);
  if (cleanUrls.length === 0) {
    throw new Error('No media URL available.');
  }

  const baseProxy = normalizeProxyUrl(proxyUrl);
  const errors: string[] = [];

  for (const url of cleanUrls) {
    const attempts = allowDirectFirst
      ? [
          { target: url, label: 'direct' },
          ...(baseProxy
            ? [{ target: `${baseProxy}/api/media?url=${encodeURIComponent(url)}`, label: 'proxy' }]
            : []),
        ]
      : [
          ...(baseProxy
            ? [{ target: `${baseProxy}/api/media?url=${encodeURIComponent(url)}`, label: 'proxy' }]
            : []),
          { target: url, label: 'direct' },
        ];

    for (const attempt of attempts) {
      try {
        const res = await fetch(attempt.target, { method: 'GET' });
        if (!res.ok) {
          errors.push(`${attempt.label} HTTP ${res.status}`);
          // Fast-skip proxy retry on definitive 404/410 from CDN when probing higher-res tiers
          if (attempt.label === 'direct' && (res.status === 404 || res.status === 410)) {
            break;
          }
          continue;
        }
        const buf = await res.arrayBuffer();
        if (buf.byteLength === 0) {
          errors.push(`${attempt.label} empty body`);
          continue;
        }
        return {
          bytes: new Uint8Array(buf),
          contentType: res.headers.get('content-type') ?? '',
          sourceUrl: url,
        };
      } catch (err) {
        errors.push(`${attempt.label}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  throw new Error(`Failed to download media (${errors.slice(0, 3).join('; ')})`);
}

async function decodeImageElement(
  bytes: Uint8Array,
  mimeType: string
): Promise<{ width: number; height: number; draw: (ctx: CanvasRenderingContext2D, sx: number, sy: number, sw: number, sh: number, dx: number, dy: number, dw: number, dh: number) => void; cleanup: () => void }> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy.buffer], { type: mimeType || 'application/octet-stream' });

  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(blob);
    return {
      width: bitmap.width,
      height: bitmap.height,
      draw: (ctx, sx, sy, sw, sh, dx, dy, dw, dh) => {
        ctx.drawImage(bitmap, sx, sy, sw, sh, dx, dy, dw, dh);
      },
      cleanup: () => bitmap.close(),
    };
  }

  const objUrl = URL.createObjectURL(blob);
  const img = new Image();
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('Image decoding failed.'));
    img.src = objUrl;
  });

  return {
    width: img.naturalWidth,
    height: img.naturalHeight,
    draw: (ctx, sx, sy, sw, sh, dx, dy, dw, dh) => {
      ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
    },
    cleanup: () => URL.revokeObjectURL(objUrl),
  };
}

async function canvasToPngBytes(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => {
      if (b) resolve(b);
      else reject(new Error('Canvas PNG export failed.'));
    }, 'image/png');
  });
  const ab = await blob.arrayBuffer();
  return new Uint8Array(ab);
}

export async function prepareImageForFigma(
  bytes: Uint8Array,
  format: MediaFormat,
  sourceUrl: string,
  sliceTallImages: boolean,
  fallbackWidth: number,
  fallbackHeight: number
): Promise<PreparedImagePayload> {
  // CRITICAL: Never pass GIFs through <canvas> — preserve raw bytes for animation
  if (format === 'gif') {
    const dims = parseGifDimensions(bytes);
    return {
      kind: 'gif',
      bytes,
      width: dims?.width ?? Math.max(1, fallbackWidth),
      height: dims?.height ?? Math.max(1, fallbackHeight),
      sourceUrl,
    };
  }

  const mimeMap: Record<MediaFormat, string> = {
    gif: 'image/gif',
    png: 'image/png',
    jpeg: 'image/jpeg',
    webp: 'image/webp',
    mp4: 'video/mp4',
    webm: 'video/webm',
    unknown: 'application/octet-stream',
  };

  let decoded;
  try {
    decoded = await decodeImageElement(bytes, mimeMap[format]);
  } catch {
    // If native PNG/JPEG decode fails in browser context, still pass raw bytes to Figma
    if (format === 'png' || format === 'jpeg') {
      return {
        kind: 'image',
        bytes,
        width: Math.max(1, fallbackWidth),
        height: Math.max(1, fallbackHeight),
        sourceUrl,
      };
    }
    throw new Error(`Unsupported or unreadable image format: ${format}`);
  }

  try {
    const origW = decoded.width || fallbackWidth;
    const origH = decoded.height || fallbackHeight;
    const needsTranscode = format !== 'png' && format !== 'jpeg';
    const exceedsMax = origW > MAX_FIGMA_IMAGE_DIM || origH > MAX_FIGMA_IMAGE_DIM;

    // Fast path: supported PNG/JPEG already within Figma's 4096px limit
    if (!needsTranscode && !exceedsMax) {
      return {
        kind: 'image',
        bytes,
        width: origW,
        height: origH,
        sourceUrl,
      };
    }

    // Slice tall images vertically into <=4000px PNG chunks to keep full sharpness
    if (sliceTallImages && origH > MAX_FIGMA_IMAGE_DIM) {
      const widthScale = origW > MAX_FIGMA_IMAGE_DIM ? MAX_FIGMA_IMAGE_DIM / origW : 1;
      const targetW = Math.max(1, Math.round(origW * widthScale));
      const totalTargetH = Math.max(1, Math.round(origH * widthScale));

      const slices: ImageSlice[] = [];
      let y = 0;
      while (y < totalTargetH) {
        const chunkH = Math.min(SLICE_HEIGHT, totalTargetH - y);
        const srcY = y / widthScale;
        const srcH = chunkH / widthScale;

        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = chunkH;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Could not initialize 2D canvas context.');
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        decoded.draw(ctx, 0, srcY, origW, srcH, 0, 0, targetW, chunkH);

        const sliceBytes = await canvasToPngBytes(canvas);
        slices.push({ bytes: sliceBytes, width: targetW, height: chunkH });
        y += chunkH;
      }

      return {
        kind: 'sliced-image',
        slices,
        totalWidth: targetW,
        totalHeight: totalTargetH,
        sourceUrl,
      };
    }

    // Scale proportionally down to fit within 4096x4096 or transcode WebP/AVIF to PNG
    const scale = Math.min(1, MAX_FIGMA_IMAGE_DIM / Math.max(origW, origH));
    const targetW = Math.max(1, Math.round(origW * scale));
    const targetH = Math.max(1, Math.round(origH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Could not initialize 2D canvas context.');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    decoded.draw(ctx, 0, 0, origW, origH, 0, 0, targetW, targetH);

    const pngBytes = await canvasToPngBytes(canvas);
    return {
      kind: 'image',
      bytes: pngBytes,
      width: targetW,
      height: targetH,
      sourceUrl,
    };
  } finally {
    decoded.cleanup();
  }
}

async function probeVideoDimensions(
  bytes: Uint8Array,
  mimeType: string
): Promise<{ width: number; height: number } | null> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy.buffer], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const video = document.createElement('video');
  video.muted = true;
  video.preload = 'metadata';

  try {
    const dims = await new Promise<{ width: number; height: number } | null>((resolve) => {
      const timer = setTimeout(() => resolve(null), 3500);
      video.onloadedmetadata = () => {
        clearTimeout(timer);
        if (video.videoWidth > 0 && video.videoHeight > 0) {
          resolve({ width: video.videoWidth, height: video.videoHeight });
        } else {
          resolve(null);
        }
      };
      video.onerror = () => {
        clearTimeout(timer);
        resolve(null);
      };
      video.src = url;
    });
    return dims;
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
}

export async function prepareVideoForFigma(
  videoUrls: string[],
  posterUrl: string | undefined,
  proxyUrl: string,
  fallbackWidth: number,
  fallbackHeight: number,
  embedUrl?: string,
  provider?: string
): Promise<PreparedVideoPayload> {
  let width = Math.max(1, fallbackWidth);
  let height = Math.max(1, fallbackHeight);
  let videoBytes: Uint8Array | undefined;
  let sourceUrl: string | undefined;
  let errorNote: string | undefined;

  if (videoUrls.length > 0) {
    try {
      const fetched = await fetchMediaBytes(videoUrls, proxyUrl, false);
      if (fetched.bytes.byteLength > MAX_VIDEO_BYTES) {
        errorNote = 'Video exceeds Figma 100 MB limit; placed poster fallback.';
      } else {
        const format = sniffMediaFormat(fetched.bytes, fetched.contentType, fetched.sourceUrl);
        if (format === 'mp4' || format === 'webm' || fetched.contentType.startsWith('video/')) {
          videoBytes = fetched.bytes;
          sourceUrl = fetched.sourceUrl;
          const probed = await probeVideoDimensions(
            fetched.bytes,
            format === 'webm' ? 'video/webm' : 'video/mp4'
          );
          if (probed) {
            width = probed.width;
            height = probed.height;
          }
        } else {
          errorNote = `Video URL returned unsupported format (${format}); placed poster fallback.`;
        }
      }
    } catch (err) {
      errorNote = err instanceof Error ? err.message : String(err);
    }
  } else {
    errorNote = 'No direct video stream found; placed poster placeholder.';
  }

  let posterBytes: Uint8Array | undefined;
  let posterWidth: number | undefined;
  let posterHeight: number | undefined;

  if (posterUrl) {
    try {
      const posterFetched = await fetchMediaBytes([posterUrl], proxyUrl, true);
      const format = sniffMediaFormat(
        posterFetched.bytes,
        posterFetched.contentType,
        posterFetched.sourceUrl
      );
      const preparedPoster = await prepareImageForFigma(
        posterFetched.bytes,
        format,
        posterFetched.sourceUrl,
        false,
        width,
        height
      );
      if (preparedPoster.kind === 'image' || preparedPoster.kind === 'gif') {
        posterBytes = preparedPoster.bytes;
        posterWidth = preparedPoster.width;
        posterHeight = preparedPoster.height;
      }
    } catch {
      // Poster is optional
    }
  }

  return {
    kind: 'video',
    videoBytes,
    posterBytes,
    posterWidth,
    posterHeight,
    width,
    height,
    sourceUrl: sourceUrl ?? videoUrls[0],
    embedUrl,
    provider,
    errorNote,
  };
}
