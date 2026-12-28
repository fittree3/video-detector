export type VideoSourcePlatform =
  | 'direct'
  | 'hls'
  | 'dash'
  | 'flv-ts'
  | 'youtube'
  | 'google-drive'
  | 'google-photos'
  | 'vimeo'
  | 'dailymotion'
  | 'tiktok'
  | 'facebook'
  | 'twitter'
  | 'twitch'
  | 'streamable'
  | 'iframe';

export type PlaybackEngine = 'html5' | 'hls' | 'dash' | 'mpegts' | 'embed';

export type VideoFilterCategory =
  | 'all'
  | 'direct'
  | 'stream'
  | 'youtube'
  | 'google'
  | 'other';

export type VideoQualityFilter =
  | 'all'
  | '4k'
  | '1080p'
  | '720p'
  | '480p'
  | '360p'
  | 'other';

export interface DetectedVideo {
  id: string;
  title: string;
  url: string;
  embedUrl?: string;
  downloadUrl?: string;
  thumbnailUrl?: string;
  platform: VideoSourcePlatform;
  engine: PlaybackEngine;
  extension: string;
  mimeType: string;
  quality?: string;
  sizeBytes?: number;
  durationText?: string;
  sourceMethod: string;
  canDirectDownload: boolean;
  canProxyStream: boolean;
  referer?: string;
  headersHint?: string;
  altUrls?: string[];
  notes?: string;
}

export interface AutoFixEvent {
  id: string;
  timestamp: string;
  code: string;
  severity: 'info' | 'fixed' | 'warn';
  title: string;
  detail: string;
}

export interface ExtractResponse {
  ok: boolean;
  sourceUrl: string;
  finalUrl: string;
  pageTitle: string;
  videos: DetectedVideo[];
  autoFixes: AutoFixEvent[];
  warnings: string[];
  error?: string;
  scanDurationMs: number;
  strategyUsed: string;
}

export type ConvertFormat = 'original' | 'mp4' | 'webm' | 'avi' | 'mov' | 'mkv';
export type ConvertQuality = 'high' | 'medium' | 'fast';

export interface ScanHistoryItem {
  id: string;
  url: string;
  pageTitle: string;
  videoCount: number;
  scannedAt: string;
  detectedAtIso?: string;
}

export interface DownloadHistoryItem {
  id: string;
  title: string;
  url: string;
  sourceExt: string;
  targetFormat: ConvertFormat;
  quality: ConvertQuality;
  filename: string;
  downloadedAt: string;
  downloadedAtIso: string;
  referer?: string;
}

export interface ProbeResponse {
  ok: boolean;
  url: string;
  finalUrl: string;
  contentType: string;
  contentLength?: number;
  acceptRanges?: boolean;
  extension?: string;
  statusCode: number;
  autoFixed?: string;
}
