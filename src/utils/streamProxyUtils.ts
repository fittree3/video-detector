import { EXTENSION_MIME_MAP, getExtensionFromUrl } from './videoExtractor';

export const MAX_PROXY_CHUNK_BYTES = 4 * 1024 * 1024;

export interface ClampedRangeResult {
  upstreamRange?: string;
  wasClamped: boolean;
}

/**
 * Clamps open-ended or oversized HTTP Range requests to chunks well below
 * reverse-proxy response limits (e.g. Cloud Run 32 MB HTTP/1.1 cap) while
 * staying strictly compliant with RFC 9110 partial-content playback.
 */
export function clampRangeHeader(
  rangeHeader: string | undefined,
  maxChunkBytes: number = MAX_PROXY_CHUNK_BYTES
): ClampedRangeResult {
  if (!rangeHeader || !rangeHeader.trim()) {
    return { wasClamped: false };
  }
  const trimmed = rangeHeader.trim();
  const match = /^bytes=(\d*)-(\d*)$/i.exec(trimmed);
  if (!match) {
    return { upstreamRange: trimmed, wasClamped: false };
  }

  const [, startRaw, endRaw] = match;
  if (!startRaw && !endRaw) {
    return { wasClamped: false };
  }

  // Suffix range (e.g. bytes=-500)
  if (!startRaw && endRaw) {
    const suffix = Number(endRaw);
    if (!Number.isFinite(suffix) || suffix <= 0) {
      return { wasClamped: false };
    }
    if (suffix > maxChunkBytes) {
      return { upstreamRange: `bytes=-${maxChunkBytes}`, wasClamped: true };
    }
    return { upstreamRange: `bytes=-${suffix}`, wasClamped: false };
  }

  const start = Number(startRaw);
  if (!Number.isFinite(start) || start < 0) {
    return { wasClamped: false };
  }

  // Open-ended range (e.g. bytes=0-)
  if (!endRaw) {
    return {
      upstreamRange: `bytes=${start}-${start + maxChunkBytes - 1}`,
      wasClamped: true,
    };
  }

  const end = Number(endRaw);
  if (!Number.isFinite(end) || end < start) {
    return { upstreamRange: trimmed, wasClamped: false };
  }

  if (end - start + 1 > maxChunkBytes) {
    return {
      upstreamRange: `bytes=${start}-${start + maxChunkBytes - 1}`,
      wasClamped: true,
    };
  }

  return { upstreamRange: `bytes=${start}-${end}`, wasClamped: false };
}

/**
 * Ensures mobile/desktop browsers receive a concrete video MIME type when an
 * upstream media server mistakenly returns application/octet-stream or blank.
 */
export function resolveProxyMimeType(upstreamContentType: string, targetUrl: string): string {
  const clean = (upstreamContentType || '').split(';')[0].trim().toLowerCase();
  if (
    clean &&
    clean !== 'application/octet-stream' &&
    clean !== 'binary/octet-stream'
  ) {
    return upstreamContentType;
  }
  const ext = getExtensionFromUrl(targetUrl);
  if (ext && EXTENSION_MIME_MAP[ext]) {
    return EXTENSION_MIME_MAP[ext];
  }
  return clean || 'application/octet-stream';
}

export function isGooglePhotosOriginalUrl(rawUrl: string): boolean {
  return /lh3\.googleusercontent\.com\/[^?#]*=dv(?:[?#]|$)/i.test(rawUrl);
}
