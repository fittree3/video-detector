import type {
  AutoFixEvent,
  DetectedVideo,
  PlaybackEngine,
  VideoFilterCategory,
  VideoQualityFilter,
  VideoSourcePlatform,
} from '../types';

export const VIDEO_EXTENSIONS = [
  'mp4',
  'm4v',
  'webm',
  'mkv',
  'mov',
  'avi',
  'flv',
  'f4v',
  'wmv',
  'asf',
  '3gp',
  '3g2',
  'ogv',
  'ogg',
  'm3u8',
  'mpd',
  'ts',
  'm2ts',
  'mts',
  'rm',
  'rmvb',
  'vob',
  'mpg',
  'mpeg',
  'divx',
  'qt',
] as const;

const EXT_REGEX_GROUP = VIDEO_EXTENSIONS.join('|');

export const EXTENSION_MIME_MAP: Record<string, string> = {
  mp4: 'video/mp4',
  m4v: 'video/x-m4v',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
  mov: 'video/quicktime',
  avi: 'video/x-msvideo',
  flv: 'video/x-flv',
  f4v: 'video/x-f4v',
  wmv: 'video/x-ms-wmv',
  asf: 'video/x-ms-asf',
  '3gp': 'video/3gpp',
  '3g2': 'video/3gpp2',
  ogv: 'video/ogg',
  ogg: 'video/ogg',
  m3u8: 'application/vnd.apple.mpegurl',
  mpd: 'application/dash+xml',
  ts: 'video/mp2t',
  m2ts: 'video/mp2t',
  mts: 'video/mp2t',
  rm: 'application/vnd.rn-realmedia',
  rmvb: 'application/vnd.rn-realmedia-vbr',
  vob: 'video/mpeg',
  mpg: 'video/mpeg',
  mpeg: 'video/mpeg',
  divx: 'video/divx',
  qt: 'video/quicktime',
};

export const EMBED_HOST_PATTERNS: Array<{
  platform: VideoSourcePlatform;
  regex: RegExp;
}> = [
  { platform: 'youtube', regex: /(?:^|\.)(?:youtube\.com|youtu\.be|youtube-nocookie\.com)$/i },
  { platform: 'google-drive', regex: /(?:^|\.)(?:drive\.google\.com|docs\.google\.com)$/i },
  { platform: 'google-photos', regex: /(?:^|\.)(?:photos\.google\.com|photos\.app\.goo\.gl|posts\.gle|lh3\.googleusercontent\.com|share\.google)$/i },
  { platform: 'vimeo', regex: /(?:^|\.)(?:vimeo\.com|player\.vimeo\.com)$/i },
  { platform: 'dailymotion', regex: /(?:^|\.)(?:dailymotion\.com|dai\.ly)$/i },
  { platform: 'tiktok', regex: /(?:^|\.)(?:tiktok\.com|vm\.tiktok\.com)$/i },
  { platform: 'facebook', regex: /(?:^|\.)(?:facebook\.com|fb\.watch|m\.facebook\.com)$/i },
  { platform: 'twitter', regex: /(?:^|\.)(?:twitter\.com|x\.com|fxtwitter\.com|vxtwitter\.com)$/i },
  { platform: 'twitch', regex: /(?:^|\.)(?:twitch\.tv|clips\.twitch\.tv)$/i },
  { platform: 'streamable', regex: /(?:^|\.)streamable\.com$/i },
];

export function makeFixEvent(
  code: string,
  severity: AutoFixEvent['severity'],
  title: string,
  detail: string
): AutoFixEvent {
  return {
    id: `${code}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toLocaleTimeString('th-TH', { hour12: false }),
    code,
    severity,
    title,
    detail,
  };
}

/**
 * Normalizes a user-supplied URL and automatically fixes common paste mistakes
 * (missing https:// scheme, surrounding quotes/whitespace, accidental hxxp://).
 */
export function normalizeInputUrl(rawInput: string): {
  url: string | null;
  fixes: AutoFixEvent[];
  error?: string;
} {
  const fixes: AutoFixEvent[] = [];
  let value = (rawInput || '').trim();

  if (!value) {
    return { url: null, fixes, error: 'กรุณาวางลิงก์ URL ของเว็บไซต์หรือวิดีโอก่อนกดตรวจจับ' };
  }

  // Strip surrounding quotes or angle brackets
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'")) ||
    (value.startsWith('<') && value.endsWith('>'))
  ) {
    value = value.slice(1, -1).trim();
    fixes.push(
      makeFixEvent(
        'TRIM_QUOTES',
        'fixed',
        'ตัดเครื่องหมายครอบลิงก์อัตโนมัติ',
        'พบเครื่องหมายคำพูดหรือวงเล็บครอบ URL ระบบตัดออกให้เรียบร้อยแล้ว'
      )
    );
  }

  // Fix defanged hxxp / hxxps
  if (/^hxxps?:\/\//i.test(value)) {
    value = value.replace(/^hxxp/i, 'http');
    fixes.push(
      makeFixEvent(
        'FIX_SCHEME',
        'fixed',
        'แก้ไขโปรโตคอล URL อัตโนมัติ',
        'แปลง hxxp เป็น http/https มาตรฐานอัตโนมัติ'
      )
    );
  }

  // Fix protocol-relative URLs
  if (value.startsWith('//')) {
    value = `https:${value}`;
    fixes.push(
      makeFixEvent(
        'ADD_PROTOCOL',
        'fixed',
        'เติม https: ให้ลิงก์อัตโนมัติ',
        'ลิงก์ไม่มีโปรโตคอล ระบบเติม https: เพื่อความเข้ากันได้'
      )
    );
  }

  // Disallow explicit dangerous schemes
  if (/^(javascript|data|vbscript|file|ftp|blob):/i.test(value)) {
    return {
      url: null,
      fixes,
      error: 'รองรับเฉพาะลิงก์ http:// และ https:// เท่านั้นเพื่อความปลอดภัย',
    };
  }

  // Auto-prepend https:// when missing scheme
  if (!/^https?:\/\//i.test(value)) {
    if (/^[\w-]+(\.[\w-]+)+(:\d+)?(\/.*)?$/i.test(value)) {
      value = `https://${value}`;
      fixes.push(
        makeFixEvent(
          'AUTO_HTTPS',
          'fixed',
          'เติม https:// ให้อัตโนมัติ',
          'ตรวจพบโดเมนที่ไม่ได้ระบุโปรโตคอล ระบบเติม https:// ให้อัตโนมัติ'
        )
      );
    } else {
      return {
        url: null,
        fixes,
        error: 'รูปแบบลิงก์ URL ไม่ถูกต้อง กรุณาตรวจสอบอีกครั้ง (เช่น https://example.com)',
      };
    }
  }

  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return {
        url: null,
        fixes,
        error: 'รองรับเฉพาะลิงก์ http:// และ https:// เท่านั้น',
      };
    }
    return { url: parsed.toString(), fixes };
  } catch {
    return {
      url: null,
      fixes,
      error: 'ไม่สามารถแปลงรูปแบบ URL ได้ กรุณาตรวจสอบอักขระในลิงก์',
    };
  }
}

/**
 * Checks whether a hostname or IP literal targets loopback, private, or link-local metadata ranges.
 */
export function isBlockedHostname(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;

  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::' ||
    host === '::1' ||
    host === 'metadata.google.internal' ||
    host.endsWith('.local') ||
    host.endsWith('.localhost') ||
    host.endsWith('.internal') ||
    host.endsWith('.home.arpa')
  ) {
    return true;
  }

  // IPv6 private / link-local / loopback / mapped IPv4
  if (host.includes(':')) {
    if (
      host.startsWith('fc') ||
      host.startsWith('fd') ||
      host.startsWith('fe80:') ||
      host.startsWith('::ffff:')
    ) {
      return true;
    }
  }

  // IPv4 private/reserved checks
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const parts = ipv4Match.slice(1).map((n) => Number(n));
    if (parts.some((n) => n < 0 || n > 255)) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
  }

  return false;
}

export function isSafeHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    return !isBlockedHostname(parsed.hostname);
  } catch {
    return false;
  }
}

/**
 * Filters out known non-video static assets (JS/CSS bundles, fonts, Google OneGoogle scripts,
 * and common image/document extensions) that sometimes contain substrings like ".qt" or ".ts".
 */
export function isKnownNonVideoAssetUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    const pathLower = parsed.pathname.toLowerCase();

    // Google OneGoogle / static JS & CSS loader URLs (e.g. gstatic.com/og/_/js/k=og.qtm...)
    if (
      host.endsWith('gstatic.com') &&
      /\/_\/(?:js|ss|scs)\//i.test(pathLower)
    ) {
      return true;
    }
    if (
      host === 'apis.google.com' ||
      host === 'fonts.googleapis.com' ||
      host === 'fonts.gstatic.com' ||
      host === 'ssl.gstatic.com'
    ) {
      return true;
    }
    // Obvious non-video static file extensions
    if (/\.(?:js|mjs|cjs|css|map|json|xml|svg|png|jpe?g|gif|webp|avif|ico|woff2?|ttf|eot|otf|pdf|txt|html?)$/i.test(pathLower)) {
      return true;
    }
    // TypeScript source files on code hosts or paths
    if (/\.ts$/i.test(pathLower) && /\/(?:src|lib|types|node_modules|dist|components|utils)\//i.test(pathLower)) {
      return true;
    }
    return false;
  } catch {
    return true;
  }
}

/**
 * Extracts unique base Google Photos media item URLs (lh3.googleusercontent.com/pw/...)
 * so the server can probe =m37/=m22/=m18/=dv video streams accurately.
 */
export function extractGooglePhotosBaseUrls(html: string): string[] {
  const normalized = html
    .replace(/\\u002F/gi, '/')
    .replace(/\\\//g, '/')
    .replace(/&amp;/gi, '&');
  const matches = normalized.match(/https:\/\/lh3\.googleusercontent\.com\/pw\/[a-zA-Z0-9_\-]{20,}/g) || [];
  return Array.from(new Set(matches));
}

export function decodeEscapedUrl(raw: string): string {
  let out = raw.trim();
  out = out
    .replace(/\\u002F/gi, '/')
    .replace(/\\u002f/g, '/')
    .replace(/\\u003A/gi, ':')
    .replace(/\\u0026/gi, '&')
    .replace(/\\u003D/gi, '=')
    .replace(/\\u003F/gi, '?')
    .replace(/\\u0025/gi, '%')
    .replace(/\\\//g, '/')
    .replace(/&amp;/gi, '&')
    .replace(/&#x2F;/gi, '/')
    .replace(/&#47;/g, '/')
    .replace(/&#38;/g, '&')
    .replace(/&quot;/gi, '')
    .replace(/['"`]+$/g, '');
  // Trim trailing punctuation commonly captured by regex
  out = out.replace(/[),.;\]]+$/g, '');
  return out.trim();
}

export function resolveCandidateUrl(candidate: string, baseUrl: string): string | null {
  const cleaned = decodeEscapedUrl(candidate);
  if (!cleaned) return null;
  if (/^(javascript|data|vbscript|blob|mailto|tel|about):/i.test(cleaned)) {
    return null;
  }
  try {
    const resolved = cleaned.startsWith('//')
      ? new URL(`https:${cleaned}`)
      : new URL(cleaned, baseUrl);
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
      return null;
    }
    return resolved.toString();
  } catch {
    return null;
  }
}

export function getExtensionFromUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const pathname = parsed.pathname.toLowerCase();
    const match = pathname.match(/\.([a-z0-9]{2,5})$/i);
    if (match && (VIDEO_EXTENSIONS as readonly string[]).includes(match[1])) {
      return match[1];
    }
    // Check query param hints like ?format=mp4 or ?ext=m3u8
    const qFormat =
      parsed.searchParams.get('format') ||
      parsed.searchParams.get('ext') ||
      parsed.searchParams.get('mime');
    if (qFormat) {
      const lower = qFormat.toLowerCase();
      for (const ext of VIDEO_EXTENSIONS) {
        if (lower.includes(ext)) return ext;
      }
    }
    if (pathname.includes('.m3u8') || rawUrl.toLowerCase().includes('.m3u8')) return 'm3u8';
    if (pathname.includes('.mpd') || rawUrl.toLowerCase().includes('.mpd')) return 'mpd';
    if (/lh3\.googleusercontent\.com/i.test(parsed.hostname) && /=m\d+|=dv/i.test(rawUrl)) {
      return 'mp4';
    }
  } catch {
    // Fallback below
  }
  return '';
}

export function inferEngineFromExtension(ext: string, platform: VideoSourcePlatform): PlaybackEngine {
  if (
    platform === 'youtube' ||
    platform === 'google-drive' ||
    platform === 'vimeo' ||
    platform === 'dailymotion' ||
    platform === 'tiktok' ||
    platform === 'facebook' ||
    platform === 'twitter' ||
    platform === 'twitch' ||
    platform === 'streamable' ||
    platform === 'iframe'
  ) {
    return 'embed';
  }
  const lower = ext.toLowerCase();
  if (lower === 'm3u8') return 'hls';
  if (lower === 'mpd') return 'dash';
  if (lower === 'flv' || lower === 'f4v' || lower === 'ts' || lower === 'm2ts' || lower === 'mts') {
    return 'mpegts';
  }
  return 'html5';
}

export function inferPlatformFromExtension(ext: string): VideoSourcePlatform {
  const lower = ext.toLowerCase();
  if (lower === 'm3u8') return 'hls';
  if (lower === 'mpd') return 'dash';
  if (lower === 'flv' || lower === 'f4v' || lower === 'ts' || lower === 'm2ts' || lower === 'mts') {
    return 'flv-ts';
  }
  return 'direct';
}

export function inferQualityHint(rawUrl: string, label = ''): string | undefined {
  const combined = `${rawUrl} ${label}`.toLowerCase();
  const dimMatch = combined.match(/(?:^|[^\d])(\d{3,4})\s*x\s*(\d{3,4})(?=[^\d]|$)/);
  const heightFromDim = dimMatch ? Number(dimMatch[2]) : 0;

  if (/2160p|4k|uhd/.test(combined) || heightFromDim >= 2160) return '4K UHD';
  if (/1440p|2k/.test(combined) || (heightFromDim >= 1400 && heightFromDim < 2160)) return '1440p';
  if (/1080p|fhd|fullhd|=m37\b/.test(combined) || (heightFromDim >= 1000 && heightFromDim < 1400)) return '1080p HD';
  if (/720p|=m22\b/.test(combined) || (heightFromDim >= 700 && heightFromDim < 1000)) return '720p HD';
  if (/540p/.test(combined) || (heightFromDim >= 520 && heightFromDim < 700)) return '540p';
  if (/480p|\bsd\b/.test(combined) || (heightFromDim >= 450 && heightFromDim < 520)) return '480p';
  if (/360p|=m18\b/.test(combined) || (heightFromDim >= 320 && heightFromDim < 450)) return '360p';
  if (/240p|180p/.test(combined) || (heightFromDim > 0 && heightFromDim < 320)) return `${heightFromDim || 240}p`;
  if (/\.m3u8/.test(combined)) return 'Adaptive HLS';
  if (/\.mpd/.test(combined)) return 'Adaptive DASH';
  return undefined;
}

function classifyQualityText(text: string): Exclude<VideoQualityFilter, 'all'> | null {
  const lower = text.toLowerCase();
  const dimMatch = lower.match(/(?:^|[^\d])(\d{3,4})\s*x\s*(\d{3,4})(?=[^\d]|$)/);
  const pMatch = lower.match(/(?:^|[^\d])(\d{3,4})p(?=[^a-z0-9]|$)/);
  const h = dimMatch ? Number(dimMatch[2]) : pMatch ? Number(pMatch[1]) : 0;

  if (/(?:^|[^a-z0-9])(?:2160p|4k|uhd|1440p|2k)(?=[^a-z0-9]|$)/.test(lower) || h >= 1400) {
    return '4k';
  }
  if (/(?:^|[^a-z0-9])(?:1080p|fhd|fullhd)(?=[^a-z0-9]|$)|=m37(?=[^0-9]|$)/.test(lower) || (h >= 960 && h < 1400)) {
    return '1080p';
  }
  if (/(?:^|[^a-z0-9])720p(?=[^a-z0-9]|$)|=m22(?=[^0-9]|$)/.test(lower) || (h >= 680 && h < 960)) {
    return '720p';
  }
  if (/(?:^|[^a-z0-9])(?:480p|540p)(?=[^a-z0-9]|$)/.test(lower) || (h >= 440 && h < 680)) {
    return '480p';
  }
  if (/(?:^|[^a-z0-9])(?:360p|288p|240p|184p|180p)(?=[^a-z0-9]|$)|=m18(?=[^0-9]|$)/.test(lower) || (h > 0 && h < 440)) {
    return '360p';
  }
  return null;
}

export function getQualityBucket(video: DetectedVideo): Exclude<VideoQualityFilter, 'all'> {
  // 1. Trust explicit quality label first (e.g. "1080p HD", "720p HD", "360p", "Original")
  if (video.quality) {
    const fromQuality = classifyQualityText(video.quality);
    if (fromQuality) return fromQuality;
    if (/original|adaptive/i.test(video.quality)) return 'other';
  }

  // 2. Check clean title
  if (video.title) {
    const fromTitle = classifyQualityText(video.title);
    if (fromTitle) return fromTitle;
  }

  // 3. Check URL pathname only (ignore random query tokens like ?eaua=54KnF9cyMFk)
  try {
    const parsed = new URL(video.url);
    const fromPath = classifyQualityText(parsed.pathname);
    if (fromPath) return fromPath;
    if (/=m37(?=[^0-9]|$)/i.test(parsed.pathname)) return '1080p';
    if (/=m22(?=[^0-9]|$)/i.test(parsed.pathname)) return '720p';
    if (/=m18(?=[^0-9]|$)/i.test(parsed.pathname)) return '360p';
  } catch {
    // ignore malformed URL
  }

  return 'other';
}

export function parseHlsMasterVariants(
  playlistText: string,
  masterUrl: string,
  baseTitle = 'HLS Stream'
): DetectedVideo[] {
  const lines = playlistText.split(/\r?\n/);
  const variants: Array<{ height: number; bandwidth: number; video: DetectedVideo }> = [];
  const seenUrls = new Set<string>();

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line.startsWith('#EXT-X-STREAM-INF:')) continue;

    // Find next non-empty, non-comment URI line
    let uriLine = '';
    for (let j = i + 1; j < lines.length; j++) {
      const candidate = lines[j].trim();
      if (!candidate) continue;
      if (candidate.startsWith('#')) break;
      uriLine = candidate;
      break;
    }
    if (!uriLine) continue;

    const resolved = resolveCandidateUrl(uriLine, masterUrl);
    if (!resolved || seenUrls.has(resolved.toLowerCase())) continue;
    seenUrls.add(resolved.toLowerCase());

    const resMatch = line.match(/RESOLUTION\s*=\s*(\d+)\s*x\s*(\d+)/i);
    const bwMatch = line.match(/BANDWIDTH\s*=\s*(\d+)/i);
    const height = resMatch ? Number(resMatch[2]) : 0;
    const width = resMatch ? Number(resMatch[1]) : 0;
    const bandwidth = bwMatch ? Number(bwMatch[1]) : 0;
    const kbps = bandwidth > 0 ? Math.round(bandwidth / 1000) : 0;

    let qualityLabel = 'Adaptive HLS';
    if (height >= 2160) qualityLabel = '4K UHD';
    else if (height >= 1440) qualityLabel = '1440p';
    else if (height >= 1000) qualityLabel = '1080p HD';
    else if (height >= 700) qualityLabel = '720p HD';
    else if (height >= 450) qualityLabel = `${height}p`;
    else if (height > 0) qualityLabel = `${height}p`;
    else if (kbps > 0) qualityLabel = `${kbps} kbps`;

    const suffix = height > 0 ? `${width}×${height}` : kbps > 0 ? `${kbps} kbps` : 'Variant';

    variants.push({
      height,
      bandwidth,
      video: {
        id: createStableId(`hlsvar:${resolved}`),
        title: `${baseTitle} (${qualityLabel})`,
        url: resolved,
        downloadUrl: resolved,
        platform: 'hls',
        engine: 'hls',
        extension: 'm3u8',
        mimeType: 'application/vnd.apple.mpegurl',
        quality: qualityLabel,
        sourceMethod: `HLS Variant (${suffix})`,
        canDirectDownload: false,
        canProxyStream: true,
        referer: masterUrl,
      },
    });
  }

  variants.sort((a, b) => b.height - a.height || b.bandwidth - a.bandwidth);
  return variants.map((v) => v.video);
}

export function extractYoutubeId(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    if (host.endsWith('youtu.be')) {
      const id = parsed.pathname.split('/').filter(Boolean)[0];
      return id && /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
    }
    if (host.includes('youtube.com') || host.includes('youtube-nocookie.com')) {
      const v = parsed.searchParams.get('v');
      if (v && /^[a-zA-Z0-9_-]{11}$/.test(v)) return v;
      const pathMatch = parsed.pathname.match(/\/(?:embed|shorts|live|v)\/([a-zA-Z0-9_-]{11})/);
      if (pathMatch) return pathMatch[1];
    }
  } catch {
    return null;
  }
  return null;
}

export function extractGoogleDriveId(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    if (!host.includes('drive.google.com') && !host.includes('docs.google.com')) {
      return null;
    }
    const fileMatch = parsed.pathname.match(/\/file\/d\/([a-zA-Z0-9_-]{10,})/);
    if (fileMatch) return fileMatch[1];
    const idParam = parsed.searchParams.get('id');
    if (idParam && /^[a-zA-Z0-9_-]{10,}$/.test(idParam)) return idParam;
  } catch {
    return null;
  }
  return null;
}

export function extractVimeoId(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    if (!host.includes('vimeo.com')) return null;
    const match = parsed.pathname.match(/(?:video\/|\/)(\d{6,12})(?:$|\/|\?)/);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

export function extractDailymotionId(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    if (host.endsWith('dai.ly')) {
      const id = parsed.pathname.split('/').filter(Boolean)[0];
      return id || null;
    }
    if (host.includes('dailymotion.com')) {
      const match = parsed.pathname.match(/\/(?:video|embed\/video)\/([a-zA-Z0-9]+)/);
      return match ? match[1] : null;
    }
  } catch {
    return null;
  }
  return null;
}

export function extractStreamableId(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (!parsed.hostname.toLowerCase().includes('streamable.com')) return null;
    const parts = parsed.pathname.split('/').filter(Boolean);
    const id = parts[0] === 'e' ? parts[1] : parts[0];
    return id && /^[a-zA-Z0-9_-]{4,16}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

export function extractTikTokId(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (!parsed.hostname.toLowerCase().includes('tiktok.com')) return null;
    const match = parsed.pathname.match(/\/video\/(\d{10,24})/);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

export function extractTwitterStatusId(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    if (!/(?:^|\.)(?:twitter\.com|x\.com|fxtwitter\.com|vxtwitter\.com)$/.test(host)) {
      return null;
    }
    const match = parsed.pathname.match(/\/status\/(\d{10,24})/);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

export function isRedditUrl(rawUrl: string): boolean {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return /(?:^|\.)(?:reddit\.com|redd\.it)$/.test(host);
  } catch {
    return false;
  }
}

export function createStableId(seed: string): string {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `vid-${(hash >>> 0).toString(36)}`;
}

export function sanitizeFilename(name: string, fallbackExt = 'mp4'): string {
  const cleaned = name
    .replace(/[\r\n\t/\\:*?"<>|]+/g, ' ')
    .replace(/\s+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80);
  const base = cleaned || 'video_download';
  const ext = fallbackExt.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'mp4';
  if (base.toLowerCase().endsWith(`.${ext}`)) {
    return base;
  }
  return `${base}.${ext}`;
}

export function inferTitleFromUrl(rawUrl: string, fallback = 'วิดีโอที่ตรวจพบ'): string {
  try {
    const parsed = new URL(rawUrl);
    const seg = decodeURIComponent(parsed.pathname.split('/').filter(Boolean).pop() || '');
    if (seg && seg.length > 2) {
      return seg.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[-_]+/g, ' ').slice(0, 90);
    }
  } catch {
    // ignore
  }
  return fallback;
}

/**
 * Inspects a URL directly and returns a structured DetectedVideo if it is already
 * a known platform link (YouTube, Google Drive, Vimeo, etc.) or direct video file.
 */
export function detectKnownPlatformOrDirectVideo(
  rawUrl: string,
  pageTitle = '',
  sourceMethod = 'Direct URL'
): DetectedVideo | null {
  const ytId = extractYoutubeId(rawUrl);
  if (ytId) {
    return {
      id: createStableId(`yt:${ytId}`),
      title: pageTitle || `YouTube Video (${ytId})`,
      url: `https://www.youtube.com/watch?v=${ytId}`,
      embedUrl: `https://www.youtube-nocookie.com/embed/${ytId}?autoplay=1&rel=0&modestbranding=1`,
      downloadUrl: `https://www.youtube.com/watch?v=${ytId}`,
      thumbnailUrl: `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`,
      platform: 'youtube',
      engine: 'embed',
      extension: 'embed',
      mimeType: 'text/html',
      quality: 'HD / Adaptive',
      sourceMethod,
      canDirectDownload: false,
      canProxyStream: false,
      altUrls: [
        `https://www.youtube.com/embed/${ytId}?autoplay=1&rel=0`,
        `https://youtu.be/${ytId}`,
      ],
      notes: 'ตรวจพบลิงก์ YouTube พร้อมเล่นผ่าน JW Player 8 Frame แบบฝังตัว (Embed)',
    };
  }

  const driveId = extractGoogleDriveId(rawUrl);
  if (driveId) {
    const directDownload = `https://drive.google.com/uc?export=download&id=${driveId}&confirm=t`;
    return {
      id: createStableId(`gdrive:${driveId}`),
      title: pageTitle || `Google Drive Video (${driveId.slice(0, 8)}…)`,
      url: `https://drive.google.com/file/d/${driveId}/view`,
      embedUrl: `https://drive.google.com/file/d/${driveId}/preview`,
      downloadUrl: directDownload,
      thumbnailUrl: `https://drive.google.com/thumbnail?id=${driveId}&sz=w640`,
      platform: 'google-drive',
      engine: 'embed',
      extension: 'mp4',
      mimeType: 'video/mp4',
      quality: 'Drive Preview / Original',
      sourceMethod,
      canDirectDownload: true,
      canProxyStream: true,
      altUrls: [directDownload, `https://drive.google.com/uc?id=${driveId}&export=download`],
      notes: 'ตรวจพบลิงก์ Google Drive ระบบเตรียมทั้งโหมด Preview และลิงก์ดาวน์โหลดตรงไว้ให้แล้ว',
    };
  }

  // Google Photos / Google usercontent direct video
  if (/lh3\.googleusercontent\.com/i.test(rawUrl) && (/=m\d+|=dv/i.test(rawUrl) || /video/i.test(rawUrl))) {
    return {
      id: createStableId(`gphotos:${rawUrl}`),
      title: pageTitle || 'Google Photos / Posts Video',
      url: rawUrl,
      downloadUrl: rawUrl,
      platform: 'google-photos',
      engine: 'html5',
      extension: 'mp4',
      mimeType: 'video/mp4',
      quality: inferQualityHint(rawUrl) || 'Original',
      sourceMethod,
      canDirectDownload: true,
      canProxyStream: true,
      notes: 'ดึงสตรีมวิดีโอจาก Google Photos / Google Posts สำเร็จ',
    };
  }

  const vimeoId = extractVimeoId(rawUrl);
  if (vimeoId) {
    return {
      id: createStableId(`vimeo:${vimeoId}`),
      title: pageTitle || `Vimeo Video (${vimeoId})`,
      url: `https://vimeo.com/${vimeoId}`,
      embedUrl: `https://player.vimeo.com/video/${vimeoId}?autoplay=1`,
      platform: 'vimeo',
      engine: 'embed',
      extension: 'embed',
      mimeType: 'text/html',
      quality: 'HD / Adaptive',
      sourceMethod,
      canDirectDownload: false,
      canProxyStream: false,
    };
  }

  const dmId = extractDailymotionId(rawUrl);
  if (dmId) {
    return {
      id: createStableId(`dm:${dmId}`),
      title: pageTitle || `Dailymotion Video (${dmId})`,
      url: `https://www.dailymotion.com/video/${dmId}`,
      embedUrl: `https://www.dailymotion.com/embed/video/${dmId}?autoplay=1`,
      platform: 'dailymotion',
      engine: 'embed',
      extension: 'embed',
      mimeType: 'text/html',
      quality: 'HD / Adaptive',
      sourceMethod,
      canDirectDownload: false,
      canProxyStream: false,
    };
  }

  const streamableId = extractStreamableId(rawUrl);
  if (streamableId) {
    return {
      id: createStableId(`streamable:${streamableId}`),
      title: pageTitle || `Streamable (${streamableId})`,
      url: `https://streamable.com/${streamableId}`,
      embedUrl: `https://streamable.com/e/${streamableId}?autoplay=1`,
      platform: 'streamable',
      engine: 'embed',
      extension: 'embed',
      mimeType: 'text/html',
      sourceMethod,
      canDirectDownload: false,
      canProxyStream: false,
    };
  }

  const ttId = extractTikTokId(rawUrl);
  if (ttId) {
    return {
      id: createStableId(`tiktok:${ttId}`),
      title: pageTitle || `TikTok Video (${ttId})`,
      url: rawUrl,
      embedUrl: `https://www.tiktok.com/embed/v2/${ttId}`,
      platform: 'tiktok',
      engine: 'embed',
      extension: 'embed',
      mimeType: 'text/html',
      sourceMethod,
      canDirectDownload: false,
      canProxyStream: false,
    };
  }

  // Facebook / Twitter / Twitch known video pages
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    if (
      (host.includes('facebook.com') || host.endsWith('fb.watch')) &&
      /\/videos\/|\/watch|\/reel\/|fb\.watch/i.test(rawUrl)
    ) {
      const encoded = encodeURIComponent(rawUrl);
      return {
        id: createStableId(`fb:${rawUrl}`),
        title: pageTitle || 'Facebook Video',
        url: rawUrl,
        embedUrl: `https://www.facebook.com/plugins/video.php?href=${encoded}&show_text=false&autoplay=true`,
        platform: 'facebook',
        engine: 'embed',
        extension: 'embed',
        mimeType: 'text/html',
        sourceMethod,
        canDirectDownload: false,
        canProxyStream: false,
      };
    }
    if (host.includes('twitch.tv') && /\/videos\/(\d+)/.test(parsed.pathname)) {
      const vMatch = parsed.pathname.match(/\/videos\/(\d+)/);
      if (vMatch) {
        return {
          id: createStableId(`twitch:${vMatch[1]}`),
          title: pageTitle || `Twitch Video (${vMatch[1]})`,
          url: rawUrl,
          embedUrl: `https://player.twitch.tv/?video=${vMatch[1]}&parent=localhost&autoplay=true`,
          platform: 'twitch',
          engine: 'embed',
          extension: 'embed',
          mimeType: 'text/html',
          sourceMethod,
          canDirectDownload: false,
          canProxyStream: false,
        };
      }
    }
  } catch {
    // ignore
  }

  // Direct video extension or streaming manifest
  const ext = getExtensionFromUrl(rawUrl);
  if (ext) {
    const platform = inferPlatformFromExtension(ext);
    const engine = inferEngineFromExtension(ext, platform);
    return {
      id: createStableId(`file:${rawUrl}`),
      title: pageTitle || inferTitleFromUrl(rawUrl),
      url: rawUrl,
      downloadUrl: rawUrl,
      platform,
      engine,
      extension: ext,
      mimeType: EXTENSION_MIME_MAP[ext] || 'video/mp4',
      quality: inferQualityHint(rawUrl, pageTitle),
      sourceMethod,
      canDirectDownload: ext !== 'm3u8' && ext !== 'mpd',
      canProxyStream: true,
    };
  }

  return null;
}

/**
 * Pure HTML & script text extractor (works in both Node tests and Express server).
 * Extracts direct video URLs, HLS/DASH manifests, JW Player configs, JSON-LD VideoObject,
 * Google Drive/Photos/Posts links, YouTube embeds, and other iframe players.
 */
export function extractVideosFromRawHtml(
  html: string,
  baseUrl: string,
  pageTitle = ''
): { videos: DetectedVideo[]; fixes: AutoFixEvent[] } {
  const videos: DetectedVideo[] = [];
  const fixes: AutoFixEvent[] = [];
  const seenUrls = new Set<string>();
  let unescapedCount = 0;

  const pushVideo = (item: DetectedVideo | null) => {
    if (!item) return;
    const key = (item.embedUrl || item.url).toLowerCase();
    if (seenUrls.has(key) || seenUrls.has(item.url.toLowerCase())) return;
    seenUrls.add(key);
    seenUrls.add(item.url.toLowerCase());
    if (!item.referer) item.referer = baseUrl;
    videos.push(item);
  };

  // 1. Scan normalized & escaped HTML for absolute video URLs
  const normalizedHtml = html
    .replace(/\\u002F/gi, '/')
    .replace(/\\u003A/gi, ':')
    .replace(/\\u0026/gi, '&')
    .replace(/\\u003D/gi, '=')
    .replace(/\\u003F/gi, '?')
    .replace(/\\\//g, '/')
    .replace(/&amp;/gi, '&');

  if (normalizedHtml !== html) {
    unescapedCount++;
  }

  // Direct absolute video file / manifest URLs in HTML, scripts, JSON configs
  // Require strict boundary after extension so strings like "k=og.qtm" NEVER match ".qt"!
  const absVideoRegex = new RegExp(
    `https?:\\/\\/[^"'\\s<>\\\\]+\\.(?:${EXT_REGEX_GROUP})(?=$|[?#&"'\\s<>\\\\])(?:\\?[^"'\\s<>\\\\]*)?`,
    'gi'
  );
  const absMatches = normalizedHtml.match(absVideoRegex) || [];
  let filteredOutFalsePositives = 0;
  for (const raw of absMatches) {
    const resolved = resolveCandidateUrl(raw, baseUrl);
    if (!resolved) continue;
    if (isKnownNonVideoAssetUrl(resolved)) {
      filteredOutFalsePositives++;
      continue;
    }
    // Skip obvious non-video thumbnails or HLS segment chunks
    if (/\.ts$/i.test(resolved.split('?')[0]) && /\/(seg|chunk|fragment)[_-]?\d+/i.test(resolved)) {
      continue;
    }
    const v = detectKnownPlatformOrDirectVideo(resolved, '', 'Deep Script / HTML Scan');
    pushVideo(v);
  }

  // Also capture Google video-downloads.googleusercontent.com direct MP4 links
  const gVideoDlRegex = /https:\/\/video-downloads\.googleusercontent\.com\/[a-zA-Z0-9_\-/?=&.%]+/gi;
  const gDlMatches = normalizedHtml.match(gVideoDlRegex) || [];
  for (const gdl of gDlMatches) {
    const resolved = resolveCandidateUrl(gdl, baseUrl);
    if (!resolved) continue;
    pushVideo({
      id: createStableId(`gdl:${resolved}`),
      title: pageTitle ? `${pageTitle} (Google Photos Video)` : 'Google Photos Video',
      url: resolved,
      downloadUrl: resolved,
      platform: 'google-photos',
      engine: 'html5',
      extension: 'mp4',
      mimeType: 'video/mp4',
      quality: 'Original / HD',
      sourceMethod: 'Google Photos Direct Stream',
      canDirectDownload: true,
      canProxyStream: true,
      referer: baseUrl,
    });
  }

  // 2. JW Player / Video.js / Plyr style JSON config: "file": "..." or "src": "..."
  const jwFileRegex = /"(?:file|src|contentUrl|videoUrl|video_url|streamUrl|stream_url|hlsUrl|dashUrl|playbackUrl|play_addr|mediaUrl)"\s*:\s*"([^"]+)"/gi;
  let m: RegExpExecArray | null;
  while ((m = jwFileRegex.exec(normalizedHtml)) !== null) {
    const candidate = resolveCandidateUrl(m[1], baseUrl);
    if (!candidate || isKnownNonVideoAssetUrl(candidate)) continue;
    const ext = getExtensionFromUrl(candidate);
    if (ext) {
      pushVideo(detectKnownPlatformOrDirectVideo(candidate, '', 'JW Player / JSON Config'));
    } else {
      const known = detectKnownPlatformOrDirectVideo(candidate, '', 'JSON Config Embed');
      if (known) pushVideo(known);
    }
  }

  // 3. Google Photos / Google Posts lh3.googleusercontent.com video streams (=m18, =m22, =m37, =dv)
  const gPhotosRegex = /https:\/\/lh3\.googleusercontent\.com\/[a-zA-Z0-9_\-/]+(?:=m(?:18|22|37)|=dv)/gi;
  const gMatches = normalizedHtml.match(gPhotosRegex) || [];
  for (const gp of gMatches) {
    pushVideo({
      id: createStableId(`gp:${gp}`),
      title: pageTitle ? `${pageTitle} (Google Video)` : 'Google Photos / Posts Video',
      url: gp,
      downloadUrl: gp,
      platform: 'google-photos',
      engine: 'html5',
      extension: 'mp4',
      mimeType: 'video/mp4',
      quality: inferQualityHint(gp) || 'HD',
      sourceMethod: 'Google Photos / Posts Extractor',
      canDirectDownload: true,
      canProxyStream: true,
      referer: baseUrl,
    });
  }

  // 4. Google Drive links embedded anywhere in HTML
  const driveRegex = /https?:\/\/(?:drive|docs)\.google\.com\/(?:file\/d\/[a-zA-Z0-9_-]{10,}(?:\/[a-z]+)?|(?:open|uc)\?[^"'\s<>]*id=[a-zA-Z0-9_-]{10,})/gi;
  const driveMatches = normalizedHtml.match(driveRegex) || [];
  for (const dr of driveMatches) {
    const resolved = resolveCandidateUrl(dr, baseUrl);
    if (!resolved) continue;
    pushVideo(detectKnownPlatformOrDirectVideo(resolved, '', 'Google Drive Link Scan'));
  }

  // 5. YouTube links embedded anywhere in HTML
  const ytRegex = /https?:\/\/(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?[^"'\s<>]*v=[a-zA-Z0-9_-]{11}|embed\/[a-zA-Z0-9_-]{11}|shorts\/[a-zA-Z0-9_-]{11}|live\/[a-zA-Z0-9_-]{11})|youtu\.be\/[a-zA-Z0-9_-]{11}|youtube-nocookie\.com\/embed\/[a-zA-Z0-9_-]{11})/gi;
  const ytMatches = normalizedHtml.match(ytRegex) || [];
  for (const yt of ytMatches) {
    const resolved = resolveCandidateUrl(yt, baseUrl);
    if (!resolved) continue;
    pushVideo(detectKnownPlatformOrDirectVideo(resolved, '', 'YouTube Link Scan'));
  }

  // 6. Relative video URLs inside src="..." attributes (auto-resolve with baseUrl)
  const relAttrRegex = new RegExp(
    `(?:src|data-src|data-video|href)\\s*=\\s*["']([^"'<>]+\\.(?:${EXT_REGEX_GROUP})(?=$|[?#&"'])(?:\\?[^"'<>]*)?)["']`,
    'gi'
  );
  let relativeFixed = 0;
  while ((m = relAttrRegex.exec(normalizedHtml)) !== null) {
    const raw = m[1];
    const isRelative = !/^https?:\/\//i.test(raw);
    const resolved = resolveCandidateUrl(raw, baseUrl);
    if (!resolved || isKnownNonVideoAssetUrl(resolved)) continue;
    if (isRelative) relativeFixed++;
    pushVideo(detectKnownPlatformOrDirectVideo(resolved, '', isRelative ? 'Relative HTML Source (Auto-Fixed)' : 'HTML Media Attribute'));
  }

  if (filteredOutFalsePositives > 0) {
    fixes.push(
      makeFixEvent(
        'FILTER_NON_VIDEO',
        'fixed',
        `กรองลิงก์ระบบที่ไม่ใช่วิดีโอออกอัตโนมัติ (${filteredOutFalsePositives} รายการ)`,
        'ตัดสคริปต์และไฟล์ระบบ (เช่น Google gstatic JS/CSS) ออกเพื่อไม่ให้แสดงรายการผิดพลาดในเครื่องเล่น JW8'
      )
    );
  }
  if (unescapedCount > 0 && videos.length > 0) {
    fixes.push(
      makeFixEvent(
        'UNESCAPE_JSON',
        'fixed',
        'ถอดรหัส URL ที่ถูกซ่อนในสคริปต์อัตโนมัติ',
        'แปลงอักขระ \\/ และ \\u002F ใน JSON/JavaScript เพื่อดึงลิงก์วิดีโอที่ใช้งานได้จริง'
      )
    );
  }
  if (relativeFixed > 0) {
    fixes.push(
      makeFixEvent(
        'RESOLVE_RELATIVE',
        'fixed',
        `แปลงลิงก์วิดีโอแบบ Relative (${relativeFixed} รายการ)`,
        'เติมโดเมนต้นทางให้ลิงก์วิดีโอที่ไม่สมบูรณ์เพื่อให้เล่นและดาวน์โหลดได้'
      )
    );
  }

  return { videos, fixes };
}

export function getFilterCategory(video: DetectedVideo): VideoFilterCategory {
  if (video.platform === 'youtube') return 'youtube';
  if (video.platform === 'google-drive' || video.platform === 'google-photos') return 'google';
  if (video.platform === 'hls' || video.platform === 'dash' || video.platform === 'flv-ts') {
    return 'stream';
  }
  if (video.platform === 'direct') return 'direct';
  return 'other';
}

export function getPlatformLabel(platform: VideoSourcePlatform): string {
  switch (platform) {
    case 'youtube':
      return 'YouTube';
    case 'google-drive':
      return 'Google Drive';
    case 'google-photos':
      return 'Google Photos / Posts';
    case 'hls':
      return 'HLS Stream';
    case 'dash':
      return 'DASH Stream';
    case 'flv-ts':
      return 'FLV / TS Stream';
    case 'vimeo':
      return 'Vimeo';
    case 'dailymotion':
      return 'Dailymotion';
    case 'tiktok':
      return 'TikTok';
    case 'facebook':
      return 'Facebook';
    case 'twitter':
      return 'X / Twitter';
    case 'twitch':
      return 'Twitch';
    case 'streamable':
      return 'Streamable';
    case 'iframe':
      return 'Embedded Player';
    default:
      return 'Direct File';
  }
}

export function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0 || !Number.isFinite(bytes)) return '';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let value = bytes;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx++;
  }
  return `${value >= 10 ? value.toFixed(1) : value.toFixed(2)} ${units[idx]}`;
}

export function formatSeconds(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '00:00';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

export function rewriteM3u8Playlist(playlistText: string, playlistUrl: string): string {
  const lines = playlistText.split(/\r?\n/);
  return lines
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith('#')) {
        // Rewrite URI="..." inside tags like #EXT-X-KEY, #EXT-X-MAP, #EXT-X-MEDIA
        return line.replace(/URI="([^"]+)"/gi, (_full, uri: string) => {
          const resolved = resolveCandidateUrl(uri, playlistUrl);
          if (!resolved) return `URI="${uri}"`;
          return `URI="/api/stream?url=${encodeURIComponent(resolved)}&referer=${encodeURIComponent(playlistUrl)}"`;
        });
      }
      const resolved = resolveCandidateUrl(trimmed, playlistUrl);
      if (!resolved) return line;
      return `/api/stream?url=${encodeURIComponent(resolved)}&referer=${encodeURIComponent(playlistUrl)}`;
    })
    .join('\n');
}
