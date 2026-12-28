import express, { type Request, type Response } from 'express';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import * as cheerio from 'cheerio';
import dotenv from 'dotenv';
import JSZip from 'jszip';
import {
  normalizeInputUrl,
  isBlockedHostname,
  isSafeHttpUrl,
  isKnownNonVideoAssetUrl,
  resolveCandidateUrl,
  detectKnownPlatformOrDirectVideo,
  extractVideosFromRawHtml,
  extractGooglePhotosBaseUrls,
  extractYoutubeId,
  extractGoogleDriveId,
  extractDailymotionId,
  extractStreamableId,
  extractTwitterStatusId,
  isRedditUrl,
  makeFixEvent,
  sanitizeFilename,
  rewriteM3u8Playlist,
  parseHlsMasterVariants,
  getExtensionFromUrl,
  inferEngineFromExtension,
  inferPlatformFromExtension,
  EXTENSION_MIME_MAP,
  createStableId,
} from './src/utils/videoExtractor';
import {
  buildFfmpegArgs,
  getFormatMeta,
  isValidConvertFormat,
  isValidConvertQuality,
} from './src/utils/convertUtils';
import {
  clampRangeHeader,
  isGooglePhotosOriginalUrl,
  resolveProxyMimeType,
} from './src/utils/streamProxyUtils';
import type { AutoFixEvent, DetectedVideo, ExtractResponse } from './src/types';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT) || 3000;

const USER_AGENTS = {
  desktop:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  mobile:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  bot: 'Mozilla/5.0 (compatible; MediaPreviewBot/1.0; +https://example.org/bot)',
} as const;

const MAX_HTML_BYTES = 10 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const FETCH_TIMEOUT_MS = 14000;

function isPrivateIpAddress(ip: string): boolean {
  const family = net.isIP(ip);
  if (family === 4) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (family === 6) {
    const lower = ip.toLowerCase();
    if (
      lower === '::1' ||
      lower === '::' ||
      lower.startsWith('fc') ||
      lower.startsWith('fd') ||
      lower.startsWith('fe80:') ||
      lower.startsWith('::ffff:')
    ) {
      return true;
    }
    return false;
  }
  return true;
}

async function assertPublicUrl(rawUrl: string): Promise<URL> {
  if (!isSafeHttpUrl(rawUrl)) {
    throw new Error('URL ไม่ปลอดภัยหรือชี้ไปยังเครือข่ายภายใน (บล็อกเพื่อความปลอดภัย)');
  }
  const parsed = new URL(rawUrl);
  const host = parsed.hostname.replace(/^\[|\]$/g, '');
  if (isBlockedHostname(host)) {
    throw new Error('ไม่อนุญาตให้เชื่อมต่อไปยังเครื่อง Local หรือ Private IP');
  }
  // If IP literal, check directly
  if (net.isIP(host)) {
    if (isPrivateIpAddress(host)) {
      throw new Error('ไม่อนุญาตให้เชื่อมต่อไปยัง Private IP');
    }
    return parsed;
  }
  try {
    const records = await dns.lookup(host, { all: true });
    if (records.length === 0) {
      throw new Error('ไม่พบที่อยู่ DNS ของโดเมนนี้');
    }
    for (const rec of records) {
      if (isPrivateIpAddress(rec.address)) {
        throw new Error('โดเมนปลายทางชี้ไปยัง IP ภายในที่ถูกบล็อก');
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('IP ภายใน') || msg.includes('ไม่พบที่อยู่ DNS')) {
      throw err;
    }
    // Proceed only if DNS error is transient? Better to fail closed with clear message
    throw new Error(`ไม่สามารถตรวจสอบโดเมนปลายทางได้ (${host})`);
  }
  return parsed;
}

async function safeFetch(
  initialUrl: string,
  options: RequestInit & { maxRedirects?: number; timeoutMs?: number } = {}
): Promise<{ response: globalThis.Response; finalUrl: string; redirectCount: number }> {
  const maxRedirects = options.maxRedirects ?? MAX_REDIRECTS;
  const timeoutMs = options.timeoutMs ?? FETCH_TIMEOUT_MS;
  let currentUrl = initialUrl;
  let redirectCount = 0;

  while (redirectCount <= maxRedirects) {
    await assertPublicUrl(currentUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const { maxRedirects: _mr, timeoutMs: _tm, ...fetchOpts } = options;
      const response = await fetch(currentUrl, {
        ...fetchOpts,
        redirect: 'manual',
        signal: controller.signal,
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location) {
          return { response, finalUrl: currentUrl, redirectCount };
        }
        const nextUrl = resolveCandidateUrl(location, currentUrl);
        if (!nextUrl) {
          throw new Error('Redirect URL ปลายทางไม่ถูกต้อง');
        }
        currentUrl = nextUrl;
        redirectCount++;
        continue;
      }

      return { response, finalUrl: currentUrl, redirectCount };
    } finally {
      clearTimeout(timer);
    }
  }

  throw new Error('ลิงก์มีการเปลี่ยนเส้นทาง (Redirect) มากเกินกำหนด');
}

async function readResponseTextCapped(res: globalThis.Response, maxBytes = MAX_HTML_BYTES): Promise<string> {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        chunks.push(value.subarray(0, Math.max(0, value.byteLength - (total - maxBytes))));
        await reader.cancel();
        break;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = Buffer.concat(chunks.map((c) => Buffer.from(c)));
  return merged.toString('utf8');
}

function applyUpstreamMediaHeaders(
  targetUrl: string,
  referer: string,
  headers: Record<string, string>
): void {
  const isGoogleMedia = /(?:googlevideo\.com|googleusercontent\.com)$/i.test(
    (() => {
      try {
        return new URL(targetUrl).hostname;
      } catch {
        return '';
      }
    })()
  );

  if (referer && isSafeHttpUrl(referer)) {
    headers.Referer = referer;
    try {
      headers.Origin = new URL(referer).origin;
    } catch {
      // ignore
    }
  } else if (isGoogleMedia) {
    headers.Referer = 'https://photos.google.com/';
    headers.Origin = 'https://photos.google.com';
  }
}

function guessExtFromContentType(contentType: string): string {
  const ct = contentType.toLowerCase();
  if (ct.includes('mpegurl') || ct.includes('m3u8')) return 'm3u8';
  if (ct.includes('dash+xml')) return 'mpd';
  if (ct.includes('webm')) return 'webm';
  if (ct.includes('quicktime')) return 'mov';
  if (ct.includes('x-matroska') || ct.includes('mkv')) return 'mkv';
  if (ct.includes('x-flv')) return 'flv';
  if (ct.includes('mp2t')) return 'ts';
  if (ct.includes('ogg')) return 'ogv';
  if (ct.includes('3gpp')) return '3gp';
  if (ct.includes('x-msvideo') || ct.includes('avi')) return 'avi';
  if (ct.includes('x-ms-wmv')) return 'wmv';
  if (ct.includes('mp4') || ct.includes('m4v')) return 'mp4';
  return '';
}

function extractVideosWithCheerio(
  html: string,
  baseUrl: string
): { pageTitle: string; videos: DetectedVideo[]; ogImage?: string } {
  const $ = cheerio.load(html);
  const pageTitle = (
    $('meta[property="og:title"]').attr('content') ||
    $('meta[name="twitter:title"]').attr('content') ||
    $('title').first().text() ||
    ''
  )
    .replace(/\s+/g, ' ')
    .trim();

  const ogImage =
    $('meta[property="og:image"]').attr('content') ||
    $('meta[name="twitter:image"]').attr('content') ||
    undefined;

  const videos: DetectedVideo[] = [];
  const seen = new Set<string>();

  const push = (item: DetectedVideo | null) => {
    if (!item) return;
    const key = (item.embedUrl || item.url).toLowerCase();
    if (seen.has(key) || seen.has(item.url.toLowerCase())) return;
    seen.add(key);
    seen.add(item.url.toLowerCase());
    if (!item.referer) item.referer = baseUrl;
    if (!item.thumbnailUrl && ogImage) {
      const resolvedThumb = resolveCandidateUrl(ogImage, baseUrl);
      if (resolvedThumb) item.thumbnailUrl = resolvedThumb;
    }
    videos.push(item);
  };

  // 1. <video> and <source>
  $('video').each((_, el) => {
    const posterRaw = $(el).attr('poster');
    const poster = posterRaw ? resolveCandidateUrl(posterRaw, baseUrl) || undefined : undefined;
    const attrs = [
      $(el).attr('src'),
      $(el).attr('data-src'),
      $(el).attr('data-video'),
      $(el).attr('data-hls'),
    ];
    for (const raw of attrs) {
      if (!raw) continue;
      const resolved = resolveCandidateUrl(raw, baseUrl);
      if (!resolved) continue;
      const detected =
        detectKnownPlatformOrDirectVideo(resolved, pageTitle, 'HTML5 <video> Tag') ||
        ({
          id: createStableId(`vtag:${resolved}`),
          title: pageTitle || 'HTML5 Video Stream',
          url: resolved,
          downloadUrl: resolved,
          thumbnailUrl: poster,
          platform: inferPlatformFromExtension(getExtensionFromUrl(resolved) || 'mp4'),
          engine: inferEngineFromExtension(getExtensionFromUrl(resolved) || 'mp4', 'direct'),
          extension: getExtensionFromUrl(resolved) || 'mp4',
          mimeType: EXTENSION_MIME_MAP[getExtensionFromUrl(resolved) || 'mp4'] || 'video/mp4',
          sourceMethod: 'HTML5 <video> Tag',
          canDirectDownload: true,
          canProxyStream: true,
        } satisfies DetectedVideo);
      if (poster) detected.thumbnailUrl = poster;
      push(detected);
    }

    $(el)
      .find('source')
      .each((__, srcEl) => {
        const sRaw = $(srcEl).attr('src') || $(srcEl).attr('data-src');
        if (!sRaw) return;
        const resolved = resolveCandidateUrl(sRaw, baseUrl);
        if (!resolved) return;
        const typeAttr = $(srcEl).attr('type') || '';
        const ext = getExtensionFromUrl(resolved) || guessExtFromContentType(typeAttr) || 'mp4';
        const label = $(srcEl).attr('label') || $(srcEl).attr('size') || $(srcEl).attr('res') || '';
        const detected = detectKnownPlatformOrDirectVideo(resolved, pageTitle, 'HTML5 <source> Tag');
        if (detected) {
          if (label) detected.quality = label;
          if (poster) detected.thumbnailUrl = poster;
          if (typeAttr) detected.mimeType = typeAttr;
          push(detected);
        } else {
          const platform = inferPlatformFromExtension(ext);
          push({
            id: createStableId(`src:${resolved}`),
            title: pageTitle || 'HTML5 Video Source',
            url: resolved,
            downloadUrl: resolved,
            thumbnailUrl: poster,
            platform,
            engine: inferEngineFromExtension(ext, platform),
            extension: ext,
            mimeType: typeAttr || EXTENSION_MIME_MAP[ext] || 'video/mp4',
            quality: label || undefined,
            sourceMethod: 'HTML5 <source> Tag',
            canDirectDownload: ext !== 'm3u8' && ext !== 'mpd',
            canProxyStream: true,
          });
        }
      });
  });

  // 2. OpenGraph / Twitter meta tags
  const metaSelectors = [
    'meta[property="og:video"]',
    'meta[property="og:video:url"]',
    'meta[property="og:video:secure_url"]',
    'meta[name="twitter:player:stream"]',
    'meta[name="twitter:player"]',
  ];
  for (const sel of metaSelectors) {
    $(sel).each((_, el) => {
      const content = $(el).attr('content');
      if (!content) return;
      const resolved = resolveCandidateUrl(content, baseUrl);
      if (!resolved) return;
      const known = detectKnownPlatformOrDirectVideo(resolved, pageTitle, 'OpenGraph / Meta Video');
      if (known) {
        push(known);
      } else if (/player|embed|video/i.test(resolved)) {
        push({
          id: createStableId(`meta:${resolved}`),
          title: pageTitle || 'Embedded Meta Player',
          url: resolved,
          embedUrl: resolved,
          platform: 'iframe',
          engine: 'embed',
          extension: 'embed',
          mimeType: 'text/html',
          sourceMethod: 'OpenGraph / Meta Player',
          canDirectDownload: false,
          canProxyStream: false,
        });
      }
    });
  }

  // 3. JSON-LD VideoObject
  $('script[type="application/ld+json"]').each((_, el) => {
    const rawJson = $(el).html();
    if (!rawJson) return;
    try {
      const data = JSON.parse(rawJson);
      const stack: unknown[] = Array.isArray(data) ? [...data] : [data];
      while (stack.length > 0) {
        const node = stack.pop();
        if (!node || typeof node !== 'object') continue;
        const rec = node as Record<string, unknown>;
        if (Array.isArray(rec['@graph'])) {
          stack.push(...rec['@graph']);
        }
        const typeVal = String(rec['@type'] || '');
        if (/VideoObject/i.test(typeVal)) {
          const vName = typeof rec.name === 'string' ? rec.name : pageTitle;
          const thumb =
            typeof rec.thumbnailUrl === 'string'
              ? rec.thumbnailUrl
              : Array.isArray(rec.thumbnailUrl) && typeof rec.thumbnailUrl[0] === 'string'
                ? rec.thumbnailUrl[0]
                : undefined;
          const duration = typeof rec.duration === 'string' ? rec.duration : undefined;

          for (const field of ['contentUrl', 'embedUrl']) {
            const val = rec[field];
            if (typeof val !== 'string') continue;
            const resolved = resolveCandidateUrl(val, baseUrl);
            if (!resolved) continue;
            const item =
              detectKnownPlatformOrDirectVideo(resolved, vName, `JSON-LD VideoObject (${field})`) ||
              ({
                id: createStableId(`ld:${resolved}`),
                title: vName || 'VideoObject Stream',
                url: resolved,
                embedUrl: field === 'embedUrl' ? resolved : undefined,
                downloadUrl: field === 'contentUrl' ? resolved : undefined,
                platform: field === 'embedUrl' ? 'iframe' : 'direct',
                engine: field === 'embedUrl' ? 'embed' : 'html5',
                extension: field === 'embedUrl' ? 'embed' : getExtensionFromUrl(resolved) || 'mp4',
                mimeType: field === 'embedUrl' ? 'text/html' : 'video/mp4',
                sourceMethod: `JSON-LD VideoObject (${field})`,
                canDirectDownload: field === 'contentUrl',
                canProxyStream: field === 'contentUrl',
              } satisfies DetectedVideo);
            if (thumb) item.thumbnailUrl = resolveCandidateUrl(thumb, baseUrl) || item.thumbnailUrl;
            if (duration) item.durationText = duration;
            push(item);
          }
        }
      }
    } catch {
      // Ignore malformed JSON-LD blocks
    }
  });

  // 4. <iframe> video players
  $('iframe').each((_, el) => {
    const raw = $(el).attr('src') || $(el).attr('data-src') || $(el).attr('data-lazy-src');
    if (!raw) return;
    const resolved = resolveCandidateUrl(raw, baseUrl);
    if (!resolved) return;
    const known = detectKnownPlatformOrDirectVideo(resolved, pageTitle, 'Embedded <iframe>');
    if (known) {
      push(known);
      return;
    }
    if (/(embed|player|video|watch|stream|play|jw|plyr|vdo|drive|media)/i.test(resolved)) {
      push({
        id: createStableId(`iframe:${resolved}`),
        title: $(el).attr('title') || pageTitle || 'Embedded Video Player',
        url: resolved,
        embedUrl: resolved,
        platform: 'iframe',
        engine: 'embed',
        extension: 'embed',
        mimeType: 'text/html',
        sourceMethod: 'Embedded <iframe>',
        canDirectDownload: false,
        canProxyStream: false,
        notes: 'เครื่องเล่นแบบฝัง (iframe) จากเว็บไซต์ต้นทาง',
      });
    }
  });

  // 5. <a href> links directly pointing to video files, Drive, YouTube, Photos
  $('a[href]').each((_, el) => {
    const href = $(el).attr('href');
    if (!href) return;
    const resolved = resolveCandidateUrl(href, baseUrl);
    if (!resolved) return;
    const ext = getExtensionFromUrl(resolved);
    const isGoogleDrive = Boolean(extractGoogleDriveId(resolved));
    const isYoutube = Boolean(extractYoutubeId(resolved));
    if (ext || isGoogleDrive || isYoutube) {
      const linkText = $(el).text().replace(/\s+/g, ' ').trim();
      const item = detectKnownPlatformOrDirectVideo(
        resolved,
        linkText && linkText.length > 2 ? linkText.slice(0, 90) : pageTitle,
        'Hyperlink (<a href>)'
      );
      push(item);
    }
  });

  return { pageTitle, videos, ogImage };
}

async function fetchYoutubeOembed(videoUrl: string): Promise<{ title?: string; thumbnailUrl?: string } | null> {
  try {
    const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(videoUrl)}&format=json`;
    const { response } = await safeFetch(oembedUrl, {
      timeoutMs: 6000,
      headers: { 'User-Agent': USER_AGENTS.desktop },
    });
    if (!response.ok) return null;
    const json = (await response.json()) as { title?: string; thumbnail_url?: string };
    return { title: json.title, thumbnailUrl: json.thumbnail_url };
  } catch {
    return null;
  }
}

async function fetchVimeoOembed(videoUrl: string): Promise<{ title?: string; thumbnailUrl?: string; duration?: number } | null> {
  try {
    const oembedUrl = `https://vimeo.com/api/oembed.json?url=${encodeURIComponent(videoUrl)}`;
    const { response } = await safeFetch(oembedUrl, {
      timeoutMs: 6000,
      headers: { 'User-Agent': USER_AGENTS.desktop },
    });
    if (!response.ok) return null;
    const json = (await response.json()) as { title?: string; thumbnail_url?: string; duration?: number };
    return { title: json.title, thumbnailUrl: json.thumbnail_url, duration: json.duration };
  } catch {
    return null;
  }
}

async function fetchDailymotionApi(videoId: string): Promise<{ title?: string; thumbnailUrl?: string; duration?: number } | null> {
  try {
    const apiUrl = `https://api.dailymotion.com/video/${encodeURIComponent(videoId)}?fields=title,thumbnail_720_url,duration`;
    const { response } = await safeFetch(apiUrl, {
      timeoutMs: 6000,
      headers: { 'User-Agent': USER_AGENTS.desktop },
    });
    if (!response.ok) return null;
    const json = (await response.json()) as { title?: string; thumbnail_720_url?: string; duration?: number };
    return { title: json.title, thumbnailUrl: json.thumbnail_720_url, duration: json.duration };
  } catch {
    return null;
  }
}

async function fetchStreamableApi(videoId: string): Promise<{
  title?: string;
  thumbnailUrl?: string;
  mp4Url?: string;
  sizeBytes?: number;
} | null> {
  try {
    const apiUrl = `https://api.streamable.com/videos/${encodeURIComponent(videoId)}`;
    const { response } = await safeFetch(apiUrl, {
      timeoutMs: 6000,
      headers: { 'User-Agent': USER_AGENTS.desktop },
    });
    if (!response.ok) return null;
    const json = (await response.json()) as {
      title?: string;
      thumbnail_url?: string;
      files?: { mp4?: { url?: string; size?: number } };
    };
    const rawMp4 = json.files?.mp4?.url;
    return {
      title: json.title,
      thumbnailUrl: json.thumbnail_url?.startsWith('//') ? `https:${json.thumbnail_url}` : json.thumbnail_url,
      mp4Url: rawMp4?.startsWith('//') ? `https:${rawMp4}` : rawMp4,
      sizeBytes: json.files?.mp4?.size,
    };
  } catch {
    return null;
  }
}

async function fetchTikTokOembed(videoUrl: string): Promise<{ title?: string; thumbnailUrl?: string; authorName?: string } | null> {
  try {
    const oembedUrl = `https://www.tiktok.com/oembed?url=${encodeURIComponent(videoUrl)}`;
    const { response } = await safeFetch(oembedUrl, {
      timeoutMs: 6000,
      headers: { 'User-Agent': USER_AGENTS.desktop },
    });
    if (!response.ok) return null;
    const json = (await response.json()) as { title?: string; thumbnail_url?: string; author_name?: string };
    return { title: json.title, thumbnailUrl: json.thumbnail_url, authorName: json.author_name };
  } catch {
    return null;
  }
}

async function fetchTwitterVideoApi(statusId: string): Promise<{ videos: DetectedVideo[]; pageTitle: string }> {
  const videos: DetectedVideo[] = [];
  let pageTitle = '';
  try {
    const apiUrl = `https://api.fxtwitter.com/status/${encodeURIComponent(statusId)}`;
    const { response } = await safeFetch(apiUrl, {
      timeoutMs: 7000,
      headers: { 'User-Agent': USER_AGENTS.desktop },
    });
    if (!response.ok) return { videos, pageTitle };
    const json = (await response.json()) as {
      tweet?: {
        text?: string;
        author?: { name?: string };
        media?: {
          videos?: Array<{
            url?: string;
            thumbnail_url?: string;
            width?: number;
            height?: number;
            format?: string;
          }>;
        };
      };
    };
    const tweet = json.tweet;
    pageTitle = tweet?.text?.slice(0, 90) || (tweet?.author?.name ? `X Post by ${tweet.author.name}` : `X Video (${statusId})`);
    const mediaVideos = tweet?.media?.videos || [];
    mediaVideos.forEach((mv, idx) => {
      if (!mv.url) return;
      videos.push({
        id: createStableId(`xapi:${statusId}:${idx}:${mv.url}`),
        title: mediaVideos.length > 1 ? `${pageTitle} (${idx + 1})` : pageTitle,
        url: mv.url,
        downloadUrl: mv.url,
        thumbnailUrl: mv.thumbnail_url,
        platform: 'twitter',
        engine: mv.url.toLowerCase().includes('.m3u8') ? 'hls' : 'html5',
        extension: mv.url.toLowerCase().includes('.m3u8') ? 'm3u8' : 'mp4',
        mimeType: mv.format || 'video/mp4',
        quality: mv.height ? `${mv.height}p` : 'HD',
        sourceMethod: 'X / Twitter API',
        canDirectDownload: !mv.url.toLowerCase().includes('.m3u8'),
        canProxyStream: true,
      });
    });
  } catch {
    // fallback handled by caller
  }
  return { videos, pageTitle };
}

async function fetchRedditVideoApi(postUrl: string): Promise<{ videos: DetectedVideo[]; pageTitle: string }> {
  const videos: DetectedVideo[] = [];
  let pageTitle = '';
  try {
    const clean = new URL(postUrl);
    clean.search = '';
    const jsonUrl = `${clean.toString().replace(/\/$/, '')}.json`;
    const { response } = await safeFetch(jsonUrl, {
      timeoutMs: 7000,
      headers: { 'User-Agent': USER_AGENTS.desktop },
    });
    if (!response.ok) return { videos, pageTitle };
    const data = (await response.json()) as Array<{
      data?: {
        children?: Array<{
          data?: {
            title?: string;
            thumbnail?: string;
            secure_media?: { reddit_video?: { fallback_url?: string; hls_url?: string; height?: number } };
            media?: { reddit_video?: { fallback_url?: string; hls_url?: string; height?: number } };
            crosspost_parent_list?: Array<{
              secure_media?: { reddit_video?: { fallback_url?: string; hls_url?: string; height?: number } };
            }>;
          };
        }>;
      };
    }>;
    const post = data?.[0]?.data?.children?.[0]?.data;
    if (!post) return { videos, pageTitle };
    pageTitle = post.title || 'Reddit Video';
    const rv =
      post.secure_media?.reddit_video ||
      post.media?.reddit_video ||
      post.crosspost_parent_list?.[0]?.secure_media?.reddit_video;
    const thumb = post.thumbnail && post.thumbnail.startsWith('http') ? post.thumbnail : undefined;
    if (rv?.hls_url) {
      videos.push({
        id: createStableId(`rdhls:${rv.hls_url}`),
        title: `${pageTitle} (HLS + เสียง)`,
        url: rv.hls_url,
        downloadUrl: rv.hls_url,
        thumbnailUrl: thumb,
        platform: 'hls',
        engine: 'hls',
        extension: 'm3u8',
        mimeType: 'application/vnd.apple.mpegurl',
        quality: rv.height ? `${rv.height}p HLS` : 'Adaptive HLS',
        sourceMethod: 'Reddit JSON API',
        canDirectDownload: false,
        canProxyStream: true,
      });
    }
    if (rv?.fallback_url) {
      videos.push({
        id: createStableId(`rdmp4:${rv.fallback_url}`),
        title: pageTitle,
        url: rv.fallback_url,
        downloadUrl: rv.fallback_url,
        thumbnailUrl: thumb,
        platform: 'direct',
        engine: 'html5',
        extension: 'mp4',
        mimeType: 'video/mp4',
        quality: rv.height ? `${rv.height}p` : 'MP4',
        sourceMethod: 'Reddit JSON API',
        canDirectDownload: true,
        canProxyStream: true,
      });
    }
  } catch {
    // ignore
  }
  return { videos, pageTitle };
}

async function probeDirectVideo(
  video: DetectedVideo
): Promise<{ fix: AutoFixEvent | null; invalidNonVideo: boolean }> {
  if (!video.canProxyStream || video.engine === 'embed') {
    return { fix: null, invalidNonVideo: false };
  }
  if (isKnownNonVideoAssetUrl(video.url)) {
    return {
      fix: makeFixEvent(
        'AUTO_REMOVE_NON_VIDEO',
        'fixed',
        `กรองลิงก์ระบบ "${video.title}" ออกอัตโนมัติ`,
        'ตรวจพบว่าเป็นไฟล์สคริปต์หรือสไตล์ชีต ไม่ใช่วิดีโอที่เล่นได้'
      ),
      invalidNonVideo: true,
    };
  }
  try {
    const { response, finalUrl } = await safeFetch(video.url, {
      method: 'HEAD',
      timeoutMs: 5000,
      headers: {
        'User-Agent': USER_AGENTS.desktop,
        ...(video.referer ? { Referer: video.referer } : {}),
      },
    });
    if (!response.ok) return { fix: null, invalidNonVideo: false };
    const ct = (response.headers.get('content-type') || '').toLowerCase();
    // Auto-remove false-positive URLs that actually return HTML, JS, CSS, JSON, or images
    if (
      ct.includes('text/html') ||
      ct.includes('javascript') ||
      ct.includes('text/css') ||
      ct.includes('application/json') ||
      ct.startsWith('image/')
    ) {
      return {
        fix: makeFixEvent(
          'AUTO_REMOVE_NON_VIDEO',
          'fixed',
          `ตัดรายการที่ไม่ใช่วิดีโอออกอัตโนมัติ (${video.title})`,
          `เซิร์ฟเวอร์ตอบกลับชนิดไฟล์ ${ct.split(';')[0]} ซึ่งไม่ใช่ไฟล์วิดีโอ`
        ),
        invalidNonVideo: true,
      };
    }
    const cl = response.headers.get('content-length');
    if (cl && /^\d+$/.test(cl)) {
      video.sizeBytes = Number(cl);
    }
    const guessedExt = guessExtFromContentType(ct);
    if (guessedExt && (!video.extension || video.extension === 'bin')) {
      video.extension = guessedExt;
      video.mimeType = EXTENSION_MIME_MAP[guessedExt] || ct;
      video.platform = inferPlatformFromExtension(guessedExt);
      video.engine = inferEngineFromExtension(guessedExt, video.platform);
      return {
        fix: makeFixEvent(
          'MIME_FIX',
          'fixed',
          `ตรวจสอบและแก้นามสกุลไฟล์เป็น .${guessedExt}`,
          `เซิร์ฟเวอร์แจ้งชนิดไฟล์ ${ct} ระบบปรับเครื่องเล่นให้ตรงกับนามสกุลจริงอัตโนมัติ`
        ),
        invalidNonVideo: false,
      };
    }
    if (ct && !ct.includes('text/html')) {
      video.mimeType = ct.split(';')[0].trim();
    }
    if (finalUrl !== video.url) {
      video.url = finalUrl;
      video.downloadUrl = finalUrl;
      return {
        fix: makeFixEvent(
          'REDIRECT_FOLLOW',
          'fixed',
          'อัปเดตลิงก์วิดีโอปลายทางหลัง Redirect',
          'พบการเปลี่ยนเส้นทางไฟล์วิดีโอ ระบบอัปเดตเป็นลิงก์จริงเรียบร้อยแล้ว'
        ),
        invalidNonVideo: false,
      };
    }
  } catch {
    // Ignore probe errors silently
  }
  return { fix: null, invalidNonVideo: false };
}

/**
 * Probes Google Photos shared album items (lh3.googleusercontent.com/pw/...) for
 * real video streams (=m37, =m22, =m18, =dv) vs still images.
 */
async function resolveGooglePhotosMedia(
  html: string,
  baseUrl: string,
  pageTitle: string
): Promise<{ videos: DetectedVideo[]; fixes: AutoFixEvent[]; imageOnlyCount: number }> {
  const baseUrls = extractGooglePhotosBaseUrls(html).slice(0, 5);
  const videos: DetectedVideo[] = [];
  const fixes: AutoFixEvent[] = [];
  let imageOnlyCount = 0;

  if (baseUrls.length === 0) {
    return { videos, fixes, imageOnlyCount };
  }

  const videoSuffixes: Array<{ suffix: string; label: string }> = [
    { suffix: '=m37', label: '1080p HD' },
    { suffix: '=m22', label: '720p HD' },
    { suffix: '=m18', label: '360p' },
    { suffix: '=dv', label: 'Original' },
  ];

  for (let i = 0; i < baseUrls.length; i++) {
    const mediaBase = baseUrls[i];
    let foundVideo = false;
    for (const candidate of videoSuffixes) {
      const testUrl = `${mediaBase}${candidate.suffix}`;
      try {
        const { response } = await safeFetch(testUrl, {
          method: 'HEAD',
          timeoutMs: 4500,
          headers: { 'User-Agent': USER_AGENTS.desktop },
        });
        const ct = (response.headers.get('content-type') || '').toLowerCase();
        if (response.ok && ct.startsWith('video/')) {
          const cl = response.headers.get('content-length');
          videos.push({
            id: createStableId(`gp-resolved:${testUrl}`),
            title:
              baseUrls.length > 1
                ? `${pageTitle || 'Google Photos Video'} (${i + 1})`
                : pageTitle || 'Google Photos Video',
            url: testUrl,
            downloadUrl: testUrl,
            thumbnailUrl: `${mediaBase}=w640-h360-k-no`,
            platform: 'google-photos',
            engine: 'html5',
            extension: 'mp4',
            mimeType: ct.split(';')[0].trim(),
            quality: candidate.label,
            sizeBytes: cl && /^\d+$/.test(cl) ? Number(cl) : undefined,
            sourceMethod: 'Google Photos Stream Probe',
            canDirectDownload: true,
            canProxyStream: true,
            referer: 'https://photos.google.com/',
            notes: isGooglePhotosOriginalUrl(testUrl)
              ? 'ไฟล์ต้นฉบับ (อาจมีขนาดใหญ่/Codec HEVC และไม่รองรับการกรอ — แนะนำเล่น 1080p, 720p หรือ 360p บนเบราว์เซอร์)'
              : undefined,
          });
          foundVideo = true;
        }
      } catch {
        // try next suffix
      }
    }
    if (!foundVideo) {
      try {
        const { response } = await safeFetch(`${mediaBase}=d`, {
          method: 'HEAD',
          timeoutMs: 4000,
          headers: { 'User-Agent': USER_AGENTS.desktop },
        });
        const ct = (response.headers.get('content-type') || '').toLowerCase();
        if (response.ok && ct.startsWith('image/')) {
          imageOnlyCount++;
        }
      } catch {
        // ignore
      }
    }
  }

  if (videos.length > 0) {
    fixes.push(
      makeFixEvent(
        'GPHOTOS_VIDEO_RESOLVED',
        'fixed',
        `ดึงสตรีมวิดีโอจาก Google Photos สำเร็จ (${videos.length} รายการ)`,
        'ตรวจสอบไฟล์วิดีโอจริงผ่านพารามิเตอร์ =m37/=m22/=m18/=dv เพื่อให้เล่นใน JW Player 8 และดาวน์โหลดได้'
      )
    );
  } else if (imageOnlyCount > 0) {
    fixes.push(
      makeFixEvent(
        'GPHOTOS_IMAGE_ONLY',
        'warn',
        `ลิงก์ Google Photos นี้เป็นไฟล์รูปภาพ (${imageOnlyCount} รูป)`,
        'ไม่พบสตรีมวิดีโอในอัลบั้มหรือรายการที่แชร์นี้ (เซิร์ฟเวอร์ส่งคืน image/jpeg เท่านั้น) — หากต้องการเล่นหรือดาวน์โหลดวิดีโอ กรุณาวางลิงก์ที่แชร์เป็นไฟล์วิดีโอ'
      )
    );
  }

  return { videos, fixes, imageOnlyCount };
}

async function expandHlsMasterVariants(
  video: DetectedVideo
): Promise<{ variants: DetectedVideo[]; fix: AutoFixEvent | null }> {
  if (video.engine !== 'hls' && video.extension !== 'm3u8') {
    return { variants: [], fix: null };
  }
  try {
    const { response, finalUrl } = await safeFetch(video.url, {
      timeoutMs: 6000,
      headers: {
        'User-Agent': USER_AGENTS.desktop,
        Accept: 'application/vnd.apple.mpegurl, application/x-mpegURL, text/plain, */*',
        ...(video.referer ? { Referer: video.referer } : {}),
      },
    });
    if (!response.ok) return { variants: [], fix: null };
    const text = await readResponseTextCapped(response, 1024 * 1024);
    if (!text.includes('#EXT-X-STREAM-INF:')) {
      return { variants: [], fix: null };
    }
    const cleanBaseTitle = video.title.replace(/\s*\(Adaptive HLS\)\s*$/i, '').trim() || 'HLS Stream';
    const variants = parseHlsMasterVariants(text, finalUrl, cleanBaseTitle);
    if (variants.length === 0) return { variants: [], fix: null };
    return {
      variants,
      fix: makeFixEvent(
        'HLS_MULTI_QUALITY',
        'fixed',
        `แยกความละเอียด HLS สำเร็จ (${variants.length} ระดับ)`,
        `ตรวจพบสตรีมย่อย: ${variants.map((v) => v.quality).filter(Boolean).join(', ')} — สามารถกรองตามความละเอียดด้านล่างได้ทันที`
      ),
    };
  } catch {
    return { variants: [], fix: null };
  }
}

const app = express();
app.use(express.json({ limit: '1mb' }));

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({ status: 'ok', service: 'VidSniff JW8' });
});

const BACKUP_ROOT_FILES = [
  'index.html',
  'package.json',
  'tsconfig.json',
  'vite.config.ts',
  'metadata.json',
  'server.ts',
  '.env.example',
];
const MAX_BACKUP_BYTES = 10 * 1024 * 1024;

async function collectBackupFiles(
  dirPath: string,
  relPrefix: string,
  zip: JSZip,
  state: { totalBytes: number }
): Promise<void> {
  const entries = await fs.promises.readdir(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.name === 'dist') {
      continue;
    }
    const fullPath = path.join(dirPath, entry.name);
    const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      await collectBackupFiles(fullPath, relPath, zip, state);
    } else if (entry.isFile()) {
      const stat = await fs.promises.stat(fullPath);
      if (state.totalBytes + stat.size > MAX_BACKUP_BYTES) continue;
      const content = await fs.promises.readFile(fullPath);
      state.totalBytes += content.byteLength;
      zip.file(relPath, content);
    }
  }
}

app.get('/api/app-backup', async (_req: Request, res: Response) => {
  try {
    const zip = new JSZip();
    const state = { totalBytes: 0 };
    const projectRoot = __dirname;

    for (const fileName of BACKUP_ROOT_FILES) {
      const fullPath = path.join(projectRoot, fileName);
      if (fs.existsSync(fullPath)) {
        const content = await fs.promises.readFile(fullPath);
        state.totalBytes += content.byteLength;
        zip.file(fileName, content);
      }
    }

    const srcDir = path.join(projectRoot, 'src');
    if (fs.existsSync(srcDir)) {
      await collectBackupFiles(srcDir, 'src', zip, state);
    }

    zip.file(
      'README.txt',
      [
        'VidSniff JW8 — App Source Backup',
        `Exported: ${new Date().toISOString()}`,
        '',
        'วิธีใช้งาน:',
        '1. แตกไฟล์ ZIP นี้',
        '2. รัน npm install',
        '3. รัน npm run dev แล้วเปิด http://localhost:3000',
        '',
        'หมายเหตุ: ไฟล์สำรองนี้ไม่รวมไฟล์ลับ (.env) และโฟลเดอร์ node_modules',
      ].join('\n')
    );

    const buffer = await zip.generateAsync({
      type: 'nodebuffer',
      compression: 'DEFLATE',
      compressionOptions: { level: 6 },
    });

    const dateStamp = new Date().toISOString().slice(0, 10);
    const filename = `VidSniff-JW8-App-${dateStamp}.zip`;
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Length', String(buffer.byteLength));
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    res.send(buffer);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'ไม่สามารถสร้างไฟล์สำรองแอปได้',
    });
  }
});

app.post('/api/extract', async (req: Request, res: Response) => {
  const startedAt = Date.now();
  const autoFixes: AutoFixEvent[] = [];
  const warnings: string[] = [];
  const rawUrl = typeof req.body?.url === 'string' ? req.body.url : '';
  const deepScan = req.body?.deepScan !== false;

  const normalized = normalizeInputUrl(rawUrl);
  autoFixes.push(...normalized.fixes);

  if (!normalized.url) {
    const payload: ExtractResponse = {
      ok: false,
      sourceUrl: rawUrl,
      finalUrl: rawUrl,
      pageTitle: '',
      videos: [],
      autoFixes,
      warnings,
      error: normalized.error || 'URL ไม่ถูกต้อง',
      scanDurationMs: Date.now() - startedAt,
      strategyUsed: 'Validation',
    };
    res.status(400).json(payload);
    return;
  }

  const targetUrl = normalized.url;

  try {
    await assertPublicUrl(targetUrl);
  } catch (err) {
    res.status(400).json({
      ok: false,
      sourceUrl: rawUrl,
      finalUrl: targetUrl,
      pageTitle: '',
      videos: [],
      autoFixes,
      warnings,
      error: err instanceof Error ? err.message : 'URL ปลายทางไม่ปลอดภัย',
      scanDurationMs: Date.now() - startedAt,
      strategyUsed: 'Security Check',
    } satisfies ExtractResponse);
    return;
  }

  // Case 1: Direct YouTube / Google Drive / Vimeo / Direct video URL
  const directMatch = detectKnownPlatformOrDirectVideo(targetUrl, '', 'Direct Link Recognition');
  if (directMatch && (directMatch.platform !== 'google-photos' || /lh3\.googleusercontent\.com/i.test(targetUrl))) {
    let pageTitle = directMatch.title;

    if (directMatch.platform === 'youtube') {
      const oembed = await fetchYoutubeOembed(directMatch.url);
      if (oembed?.title) {
        directMatch.title = oembed.title;
        pageTitle = oembed.title;
        autoFixes.push(
          makeFixEvent(
            'YT_OEMBED',
            'fixed',
            'ดึงข้อมูลชื่อและรูปปก YouTube อัตโนมัติ',
            `เชื่อมต่อ YouTube oEmbed สำเร็จ: "${oembed.title}"`
          )
        );
      }
      if (oembed?.thumbnailUrl) {
        directMatch.thumbnailUrl = oembed.thumbnailUrl;
      }
    } else if (directMatch.platform === 'google-drive') {
      // Try fetching Drive view page to grab real filename
      try {
        const { response } = await safeFetch(directMatch.url, {
          timeoutMs: 7000,
          headers: { 'User-Agent': USER_AGENTS.desktop },
        });
        if (response.ok) {
          const html = await readResponseTextCapped(response, 1024 * 1024);
          const $ = cheerio.load(html);
          const titleText = $('title').text().replace(/\s*-\s*Google (?:Drive|ドライブ)$/i, '').trim();
          if (titleText && !/Google Drive/i.test(titleText)) {
            directMatch.title = titleText;
            pageTitle = titleText;
          }
          if (/spreadsheet|presentation|document|form|sheets|docs|slides/i.test(titleText)) {
            warnings.push(`ลิงก์ Google Drive นี้อาจเป็นไฟล์เอกสาร ("${titleText}") ไม่ใช่ไฟล์วิดีโอ — หากต้องการเล่นวิดีโอกรุณาวางลิงก์ไฟล์วิดีโอที่แชร์สาธารณะ`);
          }
          autoFixes.push(
            makeFixEvent(
              'GDRIVE_BYPASS',
              'fixed',
              'สร้างลิงก์ Google Drive Preview และดาวน์โหลดอัตโนมัติ',
              'แปลงลิงก์แชร์ Google Drive ให้เล่นผ่าน JW Player 8 Frame และเตรียมลิงก์ดาวน์โหลดตรงแล้ว'
            )
          );
        }
      } catch {
        warnings.push('ไม่สามารถอ่านชื่อไฟล์จากหน้า Google Drive ได้โดยตรง แต่ยังสามารถเล่นและดาวน์โหลดผ่าน ID ได้');
      }
    } else if (directMatch.platform === 'vimeo') {
      const vo = await fetchVimeoOembed(directMatch.url);
      if (vo?.title) {
        directMatch.title = vo.title;
        pageTitle = vo.title;
        autoFixes.push(
          makeFixEvent('VIMEO_API', 'fixed', 'ดึงข้อมูลวิดีโอจาก Vimeo oEmbed API สำเร็จ', vo.title)
        );
      }
      if (vo?.thumbnailUrl) directMatch.thumbnailUrl = vo.thumbnailUrl;
    } else if (directMatch.platform === 'dailymotion') {
      const dmId = extractDailymotionId(directMatch.url);
      if (dmId) {
        const dm = await fetchDailymotionApi(dmId);
        if (dm?.title) {
          directMatch.title = dm.title;
          pageTitle = dm.title;
          autoFixes.push(
            makeFixEvent('DAILYMOTION_API', 'fixed', 'ดึงข้อมูลวิดีโอจาก Dailymotion API สำเร็จ', dm.title)
          );
        }
        if (dm?.thumbnailUrl) directMatch.thumbnailUrl = dm.thumbnailUrl;
      }
    } else if (directMatch.platform === 'streamable') {
      const stId = extractStreamableId(directMatch.url);
      if (stId) {
        const st = await fetchStreamableApi(stId);
        if (st?.mp4Url) {
          directMatch.url = st.mp4Url;
          directMatch.downloadUrl = st.mp4Url;
          directMatch.engine = 'html5';
          directMatch.extension = 'mp4';
          directMatch.mimeType = 'video/mp4';
          directMatch.canDirectDownload = true;
          directMatch.canProxyStream = true;
          directMatch.sizeBytes = st.sizeBytes;
          directMatch.sourceMethod = 'Streamable Public API';
          if (st.title) {
            directMatch.title = st.title;
            pageTitle = st.title;
          }
          if (st.thumbnailUrl) directMatch.thumbnailUrl = st.thumbnailUrl;
          autoFixes.push(
            makeFixEvent(
              'STREAMABLE_API',
              'fixed',
              'ดึงไฟล์ MP4 โดยตรงจาก Streamable API สำเร็จ',
              'พร้อมเล่นใน JW Player 8 และดาวน์โหลด/แปลงไฟล์ได้ทันที'
            )
          );
        }
      }
    } else if (directMatch.platform === 'tiktok') {
      const tt = await fetchTikTokOembed(directMatch.url);
      if (tt?.title) {
        directMatch.title = tt.title;
        pageTitle = tt.title;
        autoFixes.push(
          makeFixEvent('TIKTOK_API', 'fixed', 'ดึงข้อมูลวิดีโอจาก TikTok oEmbed API สำเร็จ', tt.title)
        );
      }
      if (tt?.thumbnailUrl) directMatch.thumbnailUrl = tt.thumbnailUrl;
    } else if (directMatch.canProxyStream) {
      const probeResult = await probeDirectVideo(directMatch);
      if (probeResult.fix) autoFixes.push(probeResult.fix);
      if (probeResult.invalidNonVideo) {
        warnings.push('ลิงก์นี้ไม่ใช่ไฟล์วิดีโอที่เล่นได้ (ระบบตรวจสอบชนิดไฟล์อัตโนมัติ)');
        res.json({
          ok: true,
          sourceUrl: rawUrl,
          finalUrl: targetUrl,
          pageTitle,
          videos: [],
          autoFixes,
          warnings,
          scanDurationMs: Date.now() - startedAt,
          strategyUsed: 'Auto-Filter Non-Video',
        } satisfies ExtractResponse);
        return;
      }
    }

    const resultVideos: DetectedVideo[] = [directMatch];
    if (directMatch.engine === 'hls' || directMatch.extension === 'm3u8') {
      const hlsRes = await expandHlsMasterVariants(directMatch);
      if (hlsRes.fix) autoFixes.push(hlsRes.fix);
      for (const variant of hlsRes.variants) {
        if (!resultVideos.some((v) => v.url.toLowerCase() === variant.url.toLowerCase())) {
          resultVideos.push(variant);
        }
      }
    }

    res.json({
      ok: true,
      sourceUrl: rawUrl,
      finalUrl: targetUrl,
      pageTitle,
      videos: resultVideos,
      autoFixes,
      warnings,
      scanDurationMs: Date.now() - startedAt,
      strategyUsed: `Direct API (${directMatch.platform})`,
    } satisfies ExtractResponse);
    return;
  }

  // Case 1.5: Platform API Extractors for X/Twitter and Reddit posts
  const twId = extractTwitterStatusId(targetUrl);
  if (twId) {
    const twRes = await fetchTwitterVideoApi(twId);
    if (twRes.videos.length > 0) {
      autoFixes.push(
        makeFixEvent(
          'TWITTER_API',
          'fixed',
          `ดึงไฟล์วิดีโอจาก X/Twitter API สำเร็จ (${twRes.videos.length} รายการ)`,
          'พร้อมเล่นใน JW Player 8 และดาวน์โหลด/แปลงไฟล์ได้ทันที'
        )
      );
      res.json({
        ok: true,
        sourceUrl: rawUrl,
        finalUrl: targetUrl,
        pageTitle: twRes.pageTitle,
        videos: twRes.videos,
        autoFixes,
        warnings,
        scanDurationMs: Date.now() - startedAt,
        strategyUsed: 'X / Twitter API',
      } satisfies ExtractResponse);
      return;
    }
  }

  if (isRedditUrl(targetUrl)) {
    const rdRes = await fetchRedditVideoApi(targetUrl);
    if (rdRes.videos.length > 0) {
      autoFixes.push(
        makeFixEvent(
          'REDDIT_API',
          'fixed',
          `ดึงสตรีมวิดีโอจาก Reddit JSON API สำเร็จ (${rdRes.videos.length} รายการ)`,
          'รองรับทั้งไฟล์ MP4 และสตรีม HLS พร้อมเสียง'
        )
      );
      res.json({
        ok: true,
        sourceUrl: rawUrl,
        finalUrl: targetUrl,
        pageTitle: rdRes.pageTitle,
        videos: rdRes.videos,
        autoFixes,
        warnings,
        scanDurationMs: Date.now() - startedAt,
        strategyUsed: 'Reddit JSON API',
      } satisfies ExtractResponse);
      return;
    }
  }

  // Case 2: Universal Webpage Scraping with Auto-Retry Strategies
  const strategies: Array<{ name: string; ua: string; label: string }> = [
    { name: 'Desktop Browser', ua: USER_AGENTS.desktop, label: 'โหมดเบราว์เซอร์คอมพิวเตอร์' },
    { name: 'Mobile Safari', ua: USER_AGENTS.mobile, label: 'โหมดมือถือ (Fallback)' },
    { name: 'Meta Preview', ua: USER_AGENTS.bot, label: 'โหมดดึงเมตาแท็ก (Fallback)' },
  ];

  let finalUrl = targetUrl;
  let pageTitle = '';
  let strategyUsed = strategies[0].name;
  let collected: DetectedVideo[] = [];
  let lastStatusError = '';

  for (let i = 0; i < strategies.length; i++) {
    const strat = strategies[i];
    try {
      const { response, finalUrl: resolvedFinal, redirectCount } = await safeFetch(targetUrl, {
        headers: {
          'User-Agent': strat.ua,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'th-TH,th;q=0.9,en-US;q=0.8,en;q=0.7',
          'Cache-Control': 'no-cache',
        },
      });

      finalUrl = resolvedFinal;
      if (i > 0) {
        autoFixes.push(
          makeFixEvent(
            'RETRY_UA',
            'fixed',
            `สลับเป็น${strat.label}อัตโนมัติ`,
            'หน้าเว็บจำกัดการเข้าถึงหรือให้ผลลัพธ์ไม่ครบในรอบแรก ระบบสลับ User-Agent และสแกนใหม่อัตโนมัติ'
          )
        );
      }
      if (redirectCount > 0) {
        autoFixes.push(
          makeFixEvent(
            'FOLLOW_REDIRECT',
            'info',
            `ตามลิงก์เปลี่ยนเส้นทาง ${redirectCount} ครั้ง`,
            `ปลายทางจริงคือ ${new URL(finalUrl).hostname}`
          )
        );
      }

      const contentType = (response.headers.get('content-type') || '').toLowerCase();

      // If the URL actually returns a video file directly!
      if (contentType.startsWith('video/') || contentType.includes('mpegurl') || contentType.includes('dash+xml')) {
        const ext = guessExtFromContentType(contentType) || getExtensionFromUrl(finalUrl) || 'mp4';
        const platform = inferPlatformFromExtension(ext);
        const cl = response.headers.get('content-length');
        collected = [
          {
            id: createStableId(`ct:${finalUrl}`),
            title: new URL(finalUrl).pathname.split('/').pop() || 'Direct Video Stream',
            url: finalUrl,
            downloadUrl: finalUrl,
            platform,
            engine: inferEngineFromExtension(ext, platform),
            extension: ext,
            mimeType: contentType.split(';')[0].trim(),
            sizeBytes: cl && /^\d+$/.test(cl) ? Number(cl) : undefined,
            sourceMethod: 'Content-Type Auto-Detect',
            canDirectDownload: ext !== 'm3u8' && ext !== 'mpd',
            canProxyStream: true,
          },
        ];
        strategyUsed = 'Content-Type Auto-Detect';
        autoFixes.push(
          makeFixEvent(
            'CT_DETECT',
            'fixed',
            `ตรวจพบสตรีมวิดีโอโดยตรง (.${ext})`,
            `ลิงก์นี้ส่งคืนข้อมูลชนิด ${contentType.split(';')[0]} โดยตรง แม้ไม่มีนามสกุลต่อท้าย URL`
          )
        );
        break;
      }

      if (!response.ok) {
        lastStatusError = `เว็บไซต์ตอบกลับด้วยสถานะ HTTP ${response.status}`;
        if (response.status === 403 || response.status === 406 || response.status === 429 || response.status >= 500) {
          continue;
        }
        break;
      }

      const html = await readResponseTextCapped(response);
      const parsed = extractVideosWithCheerio(html, finalUrl);
      const rawScan = deepScan
        ? extractVideosFromRawHtml(html, finalUrl, parsed.pageTitle)
        : { videos: [], fixes: [] };

      pageTitle = parsed.pageTitle || pageTitle || new URL(finalUrl).hostname;
      strategyUsed = strat.name;

      const mergedMap = new Map<string, DetectedVideo>();
      for (const v of [...parsed.videos, ...rawScan.videos]) {
        const key = (v.embedUrl || v.url).toLowerCase();
        if (!mergedMap.has(key)) {
          mergedMap.set(key, v);
        }
      }
      const isGooglePhotos = /(?:^|\.)(?:photos\.google\.com|photos\.app\.goo\.gl)$/i.test(
        new URL(finalUrl).hostname
      );
      if (isGooglePhotos) {
        const gpResult = await resolveGooglePhotosMedia(html, finalUrl, parsed.pageTitle);
        for (const gv of gpResult.videos) {
          const key = gv.url.toLowerCase();
          if (!mergedMap.has(key)) mergedMap.set(key, gv);
        }
        autoFixes.push(...gpResult.fixes);
        if (gpResult.videos.length === 0 && gpResult.imageOnlyCount > 0) {
          lastStatusError =
            'ลิงก์ Google Photos นี้มีเฉพาะไฟล์รูปภาพ (image/jpeg) ไม่พบไฟล์วิดีโอในหน้านี้';
          collected = Array.from(mergedMap.values());
          break;
        }
      }

      collected = Array.from(mergedMap.values());
      autoFixes.push(...rawScan.fixes);

      if (collected.length > 0) {
        break;
      }
    } catch (err) {
      lastStatusError = err instanceof Error ? err.message : 'ไม่สามารถเชื่อมต่อเว็บไซต์ปลายทางได้';
      if (i === strategies.length - 1) {
        break;
      }
    }
  }

  // Enrich up to 6 direct videos via HEAD probe & auto-remove false positives
  // Skip items already verified by Google Photos Stream Probe to keep stable =m37/=m22/=m18/=dv URLs
  const invalidIds = new Set<string>();
  const probeTargets = collected
    .filter(
      (v) =>
        v.canProxyStream &&
        v.engine !== 'embed' &&
        v.sourceMethod !== 'Google Photos Stream Probe'
    )
    .slice(0, 6);
  const probeResults = await Promise.allSettled(probeTargets.map((v) => probeDirectVideo(v)));
  probeResults.forEach((r, idx) => {
    if (r.status === 'fulfilled') {
      if (r.value.fix) autoFixes.push(r.value.fix);
      if (r.value.invalidNonVideo) invalidIds.add(probeTargets[idx].id);
    }
  });
  collected = collected.filter((v) => !invalidIds.has(v.id));

  // Deduplicate by URL
  const uniqueVideos: DetectedVideo[] = [];
  const seenFinal = new Set<string>();
  for (const v of collected) {
    const key = v.url.toLowerCase();
    if (seenFinal.has(key)) continue;
    seenFinal.add(key);
    uniqueVideos.push(v);
  }

  // Expand up to 2 HLS master playlists into multi-quality items for filtering
  const hlsMasters = uniqueVideos.filter((v) => v.engine === 'hls' || v.extension === 'm3u8').slice(0, 2);
  if (hlsMasters.length > 0) {
    const expandedList = await Promise.allSettled(hlsMasters.map((m) => expandHlsMasterVariants(m)));
    for (const r of expandedList) {
      if (r.status === 'fulfilled') {
        if (r.value.fix) autoFixes.push(r.value.fix);
        for (const variant of r.value.variants) {
          const key = variant.url.toLowerCase();
          if (!seenFinal.has(key)) {
            seenFinal.add(key);
            uniqueVideos.push(variant);
          }
        }
      }
    }
  }

  if (uniqueVideos.length === 0) {
    warnings.push(
      lastStatusError ||
        'ไม่พบแท็กวิดีโอหรือสตรีมใน HTML เริ่มต้นของหน้าเว็บนี้ (เว็บไซต์อาจโหลดวิดีโอผ่าน JavaScript/DRM หรือจำเป็นต้องล็อกอิน)'
    );
    autoFixes.push(
      makeFixEvent(
        'NO_STATIC_VIDEO',
        'warn',
        'คำแนะนำจากระบบแก้ไขอัตโนมัติ',
        'หากเป็นหน้า YouTube, Google Drive, Google Photos (ที่เป็นไฟล์วิดีโอ) หรือไฟล์ .m3u8/.mp4 ให้ลองวางลิงก์วิดีโอหรือลิงก์แชร์โดยตรงในช่องด้านบน'
      )
    );
  }

  res.json({
    ok: true,
    sourceUrl: rawUrl,
    finalUrl,
    pageTitle: pageTitle || new URL(finalUrl).hostname,
    videos: uniqueVideos,
    autoFixes,
    warnings,
    scanDurationMs: Date.now() - startedAt,
    strategyUsed,
  } satisfies ExtractResponse);
});

app.get('/api/probe', async (req: Request, res: Response) => {
  const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
  const referer = typeof req.query.referer === 'string' ? req.query.referer : '';
  try {
    await assertPublicUrl(rawUrl);
    const { response, finalUrl } = await safeFetch(rawUrl, {
      method: 'HEAD',
      timeoutMs: 8000,
      headers: {
        'User-Agent': USER_AGENTS.desktop,
        ...(referer && isSafeHttpUrl(referer) ? { Referer: referer } : {}),
      },
    });
    const contentType = response.headers.get('content-type') || 'application/octet-stream';
    const contentLength = response.headers.get('content-length');
    const acceptRanges = (response.headers.get('accept-ranges') || '').toLowerCase() === 'bytes';
    const extension = guessExtFromContentType(contentType) || getExtensionFromUrl(finalUrl);
    res.json({
      ok: response.ok,
      url: rawUrl,
      finalUrl,
      contentType,
      contentLength: contentLength && /^\d+$/.test(contentLength) ? Number(contentLength) : undefined,
      acceptRanges,
      extension,
      statusCode: response.status,
    });
  } catch (err) {
    res.status(400).json({
      ok: false,
      url: rawUrl,
      finalUrl: rawUrl,
      contentType: '',
      statusCode: 0,
      error: err instanceof Error ? err.message : 'ไม่สามารถตรวจสอบลิงก์ได้',
    });
  }
});

app.get('/api/stream', async (req: Request, res: Response) => {
  const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
  const referer = typeof req.query.referer === 'string' ? req.query.referer : '';
  const isHead = req.method === 'HEAD';

  if (!rawUrl) {
    res.status(400).json({ error: 'Missing url parameter' });
    return;
  }

  try {
    await assertPublicUrl(rawUrl);

    const headers: Record<string, string> = {
      'User-Agent': USER_AGENTS.desktop,
      Accept: '*/*',
      'Accept-Encoding': 'identity',
    };
    applyUpstreamMediaHeaders(rawUrl, referer, headers);

    const isLikelyPlaylist = /\.m3u8(?:[?#]|$)/i.test(rawUrl);
    if (!isHead && !isLikelyPlaylist && typeof req.headers.range === 'string') {
      const { upstreamRange } = clampRangeHeader(req.headers.range);
      if (upstreamRange) {
        headers.Range = upstreamRange;
      }
    }

    const { response, finalUrl } = await safeFetch(rawUrl, {
      method: isHead ? 'HEAD' : 'GET',
      headers,
      timeoutMs: isHead ? 10000 : 25000,
    });

    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Range');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Accel-Buffering', 'no');
    res.setHeader('Cache-Control', 'no-store');

    if (response.status === 416) {
      const cr = response.headers.get('content-range');
      if (cr) res.setHeader('Content-Range', cr);
      res.status(416).end();
      return;
    }

    if (!response.ok && response.status !== 206) {
      res.status(response.status).json({ error: `Upstream returned HTTP ${response.status}` });
      return;
    }

    const rawContentType = response.headers.get('content-type') || 'application/octet-stream';
    const contentType = resolveProxyMimeType(rawContentType, finalUrl);

    // Rewrite HLS playlists so relative .ts chunks and keys route through /api/stream
    const isM3u8 =
      contentType.toLowerCase().includes('mpegurl') ||
      finalUrl.toLowerCase().includes('.m3u8');

    if (isHead) {
      res.status(response.status === 206 ? 200 : response.status);
      res.setHeader('Content-Type', isM3u8 ? 'application/vnd.apple.mpegurl; charset=utf-8' : contentType);
      const cl = response.headers.get('content-length');
      if (cl) res.setHeader('Content-Length', cl);
      const ar = response.headers.get('accept-ranges');
      if (ar) res.setHeader('Accept-Ranges', ar);
      res.end();
      return;
    }

    if (isM3u8) {
      const playlistText = await readResponseTextCapped(response, 4 * 1024 * 1024);
      const rewritten = rewriteM3u8Playlist(playlistText, finalUrl);
      res.status(200);
      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      res.send(rewritten);
      return;
    }

    res.status(response.status);
    res.setHeader('Content-Type', contentType);
    const contentLength = response.headers.get('content-length');
    if (contentLength) res.setHeader('Content-Length', contentLength);
    const contentRange = response.headers.get('content-range');
    if (contentRange) res.setHeader('Content-Range', contentRange);
    const acceptRanges = response.headers.get('accept-ranges');
    if (acceptRanges || response.status === 206) {
      res.setHeader('Accept-Ranges', acceptRanges || 'bytes');
    }

    if (!response.body) {
      res.end();
      return;
    }
    const nodeStream = Readable.fromWeb(response.body as unknown as import('node:stream/web').ReadableStream);
    nodeStream.on('error', () => {
      if (!res.headersSent) {
        res.status(502).end();
      } else if (!res.writableEnded) {
        res.end();
      }
    });
    res.on('close', () => {
      if (!res.writableEnded) {
        nodeStream.destroy();
      }
    });
    nodeStream.pipe(res);
  } catch (err) {
    if (!res.headersSent) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'ไม่สามารถสตรีมวิดีโอผ่านพร็อกซีได้',
      });
    } else if (!res.writableEnded) {
      res.end();
    }
  }
});

app.get('/api/download', async (req: Request, res: Response) => {
  const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
  const requestedName = typeof req.query.filename === 'string' ? req.query.filename : 'video';
  const requestedExt = typeof req.query.ext === 'string' ? req.query.ext : '';
  const referer = typeof req.query.referer === 'string' ? req.query.referer : '';

  if (!rawUrl) {
    res.status(400).json({ error: 'Missing url parameter' });
    return;
  }

  try {
    let targetUrl = rawUrl;
    const driveId = extractGoogleDriveId(targetUrl);
    if (driveId) {
      targetUrl = `https://drive.google.com/uc?export=download&id=${driveId}&confirm=t`;
    }

    await assertPublicUrl(targetUrl);

    const headers: Record<string, string> = {
      'User-Agent': USER_AGENTS.desktop,
      Accept: '*/*',
      'Accept-Encoding': 'identity',
    };
    applyUpstreamMediaHeaders(targetUrl, referer, headers);

    const { response, finalUrl } = await safeFetch(targetUrl, {
      headers,
      timeoutMs: 30000,
    });

    if (!response.ok) {
      res.status(response.status).json({ error: `ไม่สามารถดาวน์โหลดไฟล์ได้ (HTTP ${response.status})` });
      return;
    }

    const ct = response.headers.get('content-type') || 'application/octet-stream';
    const ext =
      requestedExt && requestedExt !== 'embed'
        ? requestedExt
        : guessExtFromContentType(ct) || getExtensionFromUrl(finalUrl) || 'mp4';

    const safeFile = sanitizeFilename(requestedName, ext);
    const asciiFallback = safeFile.replace(/[^\x20-\x7E]/g, '_') || `video.${ext}`;

    res.setHeader('Content-Type', resolveProxyMimeType(ct, finalUrl));
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(safeFile)}`
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Accel-Buffering', 'no');
    const cl = response.headers.get('content-length');
    if (cl) res.setHeader('Content-Length', cl);

    if (!response.body) {
      res.end();
      return;
    }
    const nodeStream = Readable.fromWeb(response.body as unknown as import('node:stream/web').ReadableStream);
    nodeStream.on('error', () => {
      if (!res.writableEnded) {
        res.end();
      }
    });
    res.on('close', () => {
      if (!res.writableEnded) {
        nodeStream.destroy();
      }
    });
    nodeStream.pipe(res);
  } catch (err) {
    if (!res.headersSent) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการดาวน์โหลดวิดีโอ',
      });
    } else if (!res.writableEnded) {
      res.end();
    }
  }
});

const MAX_CONVERT_BYTES = 100 * 1024 * 1024;
const CONVERT_TIMEOUT_MS = 90000;

async function writeResponseToFileCapped(
  res: globalThis.Response,
  destPath: string,
  maxBytes = MAX_CONVERT_BYTES
): Promise<number> {
  if (!res.body) {
    throw new Error('ไม่พบข้อมูลวิดีโอจากเซิร์ฟเวอร์ต้นทาง');
  }
  const reader = res.body.getReader();
  const handle = await fs.promises.open(destPath, 'w');
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error('ไฟล์ต้นฉบับใหญ่เกินขีดจำกัดสำหรับแปลงไฟล์บนเซิร์ฟเวอร์ (สูงสุด 100 MB)');
      }
      await handle.write(value);
    }
  } finally {
    reader.releaseLock();
    await handle.close();
  }
  return total;
}

async function unlinkIfExists(filePath: string): Promise<void> {
  try {
    await fs.promises.unlink(filePath);
  } catch {
    // ignore cleanup errors
  }
}

app.post('/api/convert', async (req: Request, res: Response) => {
  const rawUrl = typeof req.body?.url === 'string' ? req.body.url : '';
  const rawFormat = req.body?.format;
  const rawQuality = req.body?.quality;
  const requestedName = typeof req.body?.filename === 'string' ? req.body.filename : 'video';
  const referer = typeof req.body?.referer === 'string' ? req.body.referer : '';

  if (!rawUrl) {
    res.status(400).json({ error: 'ไม่พบลิงก์ URL ของวิดีโอที่ต้องการแปลง' });
    return;
  }
  if (!isValidConvertFormat(rawFormat)) {
    res.status(400).json({ error: 'นามสกุลไฟล์ที่เลือกไม่รองรับ (รองรับ mp4, webm, avi, mov, mkv)' });
    return;
  }
  const quality = isValidConvertQuality(rawQuality) ? rawQuality : 'medium';
  const formatMeta = getFormatMeta(rawFormat);

  const jobId = crypto.randomUUID();
  const inputPath = path.resolve(os.tmpdir(), `vidsniff-in-${jobId}.bin`);
  const outputPath = path.resolve(os.tmpdir(), `vidsniff-out-${jobId}.${formatMeta.extension}`);
  let cleanupScheduled = false;

  const cleanup = async () => {
    if (cleanupScheduled) return;
    cleanupScheduled = true;
    await unlinkIfExists(inputPath);
    await unlinkIfExists(outputPath);
  };

  try {
    let targetUrl = rawUrl;
    const driveId = extractGoogleDriveId(targetUrl);
    if (driveId) {
      targetUrl = `https://drive.google.com/uc?export=download&id=${driveId}&confirm=t`;
    }

    await assertPublicUrl(targetUrl);

    const headers: Record<string, string> = {
      'User-Agent': USER_AGENTS.desktop,
      Accept: '*/*',
    };
    applyUpstreamMediaHeaders(targetUrl, referer, headers);

    const { response } = await safeFetch(targetUrl, {
      headers,
      timeoutMs: 30000,
    });

    if (!response.ok) {
      await cleanup();
      res.status(response.status).json({
        error: `ไม่สามารถดึงไฟล์ต้นฉบับมาแปลงได้ (HTTP ${response.status})`,
      });
      return;
    }

    const declaredLength = response.headers.get('content-length');
    if (declaredLength && /^\d+$/.test(declaredLength) && Number(declaredLength) > MAX_CONVERT_BYTES) {
      await cleanup();
      res.status(413).json({
        error: 'ไฟล์ต้นฉบับมีขนาดเกิน 100 MB กรุณาดาวน์โหลดไฟล์ต้นฉบับแทน',
      });
      return;
    }

    await writeResponseToFileCapped(response, inputPath, MAX_CONVERT_BYTES);

    const args = buildFfmpegArgs(inputPath, outputPath, rawFormat, quality);

    await new Promise<void>((resolve, reject) => {
      const ffmpeg = spawn('ffmpeg', args, { shell: false });
      let stderrTail = '';
      const timer = setTimeout(() => {
        ffmpeg.kill('SIGKILL');
        reject(new Error('หมดเวลาในการแปลงไฟล์ (เกิน 90 วินาที) กรุณาลองเลือกคุณภาพ "แปลงเร็ว" หรือดาวน์โหลดไฟล์ต้นฉบับ'));
      }, CONVERT_TIMEOUT_MS);

      ffmpeg.stderr.on('data', (chunk: Buffer) => {
        stderrTail = (stderrTail + chunk.toString('utf8')).slice(-800);
      });

      ffmpeg.on('error', (err) => {
        clearTimeout(timer);
        reject(new Error(`ไม่สามารถเริ่มต้นโปรแกรมแปลงไฟล์ FFmpeg ได้: ${err.message}`));
      });

      ffmpeg.on('close', (code) => {
        clearTimeout(timer);
        if (code === 0) {
          resolve();
        } else {
          reject(
            new Error(
              stderrTail
                ? `การแปลงไฟล์ไม่สำเร็จ: ${stderrTail.trim().split('\n').pop()}`
                : `การแปลงไฟล์ไม่สำเร็จ (รหัส ${code})`
            )
          );
        }
      });
    });

    const stat = await fs.promises.stat(outputPath);
    if (!stat.size) {
      throw new Error('ไฟล์ผลลัพธ์ว่างเปล่า กรุณาลองดาวน์โหลดไฟล์ต้นฉบับ');
    }

    const safeFile = sanitizeFilename(requestedName, formatMeta.extension);
    const asciiFallback = safeFile.replace(/[^\x20-\x7E]/g, '_') || `video.${formatMeta.extension}`;

    res.setHeader('Content-Type', formatMeta.mimeType);
    res.setHeader('Content-Length', String(stat.size));
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(safeFile)}`
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');

    const stream = fs.createReadStream(outputPath);
    stream.on('close', () => {
      void cleanup();
    });
    stream.on('error', () => {
      void cleanup();
    });
    res.on('close', () => {
      if (!res.writableEnded) {
        stream.destroy();
        void cleanup();
      }
    });
    stream.pipe(res);
  } catch (err) {
    await cleanup();
    if (!res.headersSent) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการแปลงไฟล์วิดีโอ',
      });
    }
  }
});

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`VidSniff JW8 server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
