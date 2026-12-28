import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Film,
  Play,
  Search,
} from 'lucide-react';
import type {
  DetectedVideo,
  VideoFilterCategory,
  VideoQualityFilter,
} from '../types';
import {
  formatBytes,
  getFilterCategory,
  getPlatformLabel,
  getQualityBucket,
} from '../utils/videoExtractor';

interface VideoResultsListProps {
  videos: DetectedVideo[];
  isLoading: boolean;
  hasScanned: boolean;
  pageTitle?: string;
  activeVideoId?: string;
  onPlay: (video: DetectedVideo) => void;
  onDownload: (video: DetectedVideo) => void;
  onTrySample?: (sampleUrl: string) => void;
}

const FILTER_TABS: Array<{ id: VideoFilterCategory; label: string }> = [
  { id: 'all', label: 'ทั้งหมด' },
  { id: 'direct', label: 'ไฟล์โดยตรง' },
  { id: 'stream', label: 'สตรีม HLS/DASH' },
  { id: 'youtube', label: 'YouTube' },
  { id: 'google', label: 'Google Drive / Photos' },
  { id: 'other', label: 'เว็บอื่น ๆ' },
];

const QUALITY_FILTERS: Array<{ id: VideoQualityFilter; label: string }> = [
  { id: 'all', label: 'ทุกคุณภาพ' },
  { id: '4k', label: '4K / 1440p' },
  { id: '1080p', label: '1080p' },
  { id: '720p', label: '720p' },
  { id: '480p', label: '480p' },
  { id: '360p', label: '≤ 360p' },
  { id: 'other', label: 'Adaptive / อื่น ๆ' },
];

export const VideoResultsList: React.FC<VideoResultsListProps> = ({
  videos,
  isLoading,
  hasScanned,
  pageTitle,
  activeVideoId,
  onPlay,
  onDownload,
  onTrySample,
}) => {
  const [activeTab, setActiveTab] = useState<VideoFilterCategory>('all');
  const [qualityFilter, setQualityFilter] = useState<VideoQualityFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [brokenThumbs, setBrokenThumbs] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setActiveTab('all');
    setQualityFilter('all');
    setSearchQuery('');
  }, [videos]);

  const filteredVideos = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = videos.filter((v) => {
      if (activeTab !== 'all' && getFilterCategory(v) !== activeTab) {
        return false;
      }
      if (qualityFilter !== 'all' && getQualityBucket(v) !== qualityFilter) {
        return false;
      }
      if (!q) return true;
      return (
        v.title.toLowerCase().includes(q) ||
        v.url.toLowerCase().includes(q) ||
        v.extension.toLowerCase().includes(q) ||
        (v.quality || '').toLowerCase().includes(q) ||
        getPlatformLabel(v.platform).toLowerCase().includes(q)
      );
    });
    const qualityScore = (v: DetectedVideo): number => {
      const label = (v.quality || '').toLowerCase();
      if (label.includes('original')) return 6000;
      if (label.includes('adaptive')) return 5000;
      if (label.includes('4k') || label.includes('2160')) return 2160;
      if (label.includes('1440') || label.includes('2k')) return 1440;
      const m = /(\d{3,4})\s*p/.exec(label);
      if (m) return Number(m[1]);
      return 100;
    };
    return [...list].sort((a, b) => qualityScore(b) - qualityScore(a));
  }, [videos, activeTab, qualityFilter, searchQuery]);

  const counts = useMemo(() => {
    const map: Record<VideoFilterCategory, number> = {
      all: videos.length,
      direct: 0,
      stream: 0,
      youtube: 0,
      google: 0,
      other: 0,
    };
    for (const v of videos) {
      map[getFilterCategory(v)]++;
    }
    return map;
  }, [videos]);

  const qualityCounts = useMemo(() => {
    const map: Record<VideoQualityFilter, number> = {
      all: 0,
      '4k': 0,
      '1080p': 0,
      '720p': 0,
      '480p': 0,
      '360p': 0,
      other: 0,
    };
    for (const v of videos) {
      if (activeTab !== 'all' && getFilterCategory(v) !== activeTab) continue;
      map.all++;
      map[getQualityBucket(v)]++;
    }
    return map;
  }, [videos, activeTab]);

  const hasActiveFilter =
    activeTab !== 'all' || qualityFilter !== 'all' || searchQuery.trim().length > 0;

  const handleCopy = async (video: DetectedVideo) => {
    try {
      await navigator.clipboard.writeText(video.url);
    } catch {
      // Fallback hidden textarea copy
      const ta = document.createElement('textarea');
      ta.value = video.url;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    setCopiedId(video.id);
    window.setTimeout(() => {
      setCopiedId((curr) => (curr === video.id ? null : curr));
    }, 1800);
  };

  return (
    <section id="results" className="mx-auto max-w-6xl px-4 pb-16 pt-2 sm:px-6">
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="font-[var(--font-display)] text-lg font-semibold text-white">
            รายการวิดีโอที่ตรวจพบ
          </h2>
          <p className="mt-0.5 text-xs text-[#64748B] tabular-nums">
            {hasScanned
              ? `พบทั้งหมด ${videos.length} รายการ${pageTitle ? ` · จาก "${pageTitle}"` : ''}`
              : 'ยังไม่ได้เริ่มสแกน — วางลิงก์ด้านบนแล้วกดปุ่ม "ตรวจจับวิดีโอ (Run)"'}
          </p>
        </div>

        {videos.length > 0 && (
          <div className="relative w-full sm:w-64">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B]"
              aria-hidden="true"
            />
            <label htmlFor="video-filter-search" className="sr-only">
              ค้นหาวิดีโอในรายการ
            </label>
            <input
              id="video-filter-search"
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="กรองชื่อไฟล์ นามสกุล หรือ URL"
              className="h-9 w-full rounded-md border border-[#232C38] bg-[#141921] pl-8 pr-3 text-xs text-white placeholder-[#526072] focus:border-[#FF0046] focus:outline-none"
            />
          </div>
        )}
      </div>

      {videos.length > 0 && (
        <div className="mb-4 space-y-2.5">
          <div
            role="tablist"
            aria-label="ตัวกรองประเภทวิดีโอ"
            className="flex items-center gap-1 overflow-x-auto border-b border-[#232C38] pb-2"
          >
            {FILTER_TABS.map((tab) => {
              const count = counts[tab.id];
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  role="tab"
                  type="button"
                  aria-selected={isActive}
                  onClick={() => setActiveTab(tab.id)}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                    isActive
                      ? 'bg-[#FF0046] text-white'
                      : 'text-[#94A3B8] hover:bg-[#1A212B] hover:text-white'
                  }`}
                >
                  {tab.label} ({count})
                </button>
              );
            })}
          </div>

          <div
            role="group"
            aria-label="ตัวกรองคุณภาพวิดีโอ"
            className="overflow-hidden rounded-md border border-[#232C38] bg-[#11161E]"
          >
            <div className="flex items-center justify-between border-b border-[#1E2631] bg-[#0F141B] px-3.5 py-2">
              <span className="text-xs font-semibold text-[#CBD5E1]">
                คุณภาพวิดีโอ (เรียงจากบนลงล่าง)
              </span>
              {hasActiveFilter && (
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('all');
                    setQualityFilter('all');
                    setSearchQuery('');
                  }}
                  className="text-xs text-[#94A3B8] transition-colors hover:text-[#FB7185] whitespace-nowrap"
                >
                  ล้างตัวกรอง
                </button>
              )}
            </div>
            <div className="flex flex-col divide-y divide-[#1E2631]">
              {QUALITY_FILTERS.map((qf) => {
                const count = qualityCounts[qf.id];
                const isActive = qualityFilter === qf.id;
                const isDisabled = qf.id !== 'all' && count === 0 && !isActive;
                return (
                  <button
                    key={qf.id}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => setQualityFilter(qf.id)}
                    className={`flex w-full items-center justify-between px-3.5 py-2 text-left text-xs font-medium transition-colors tabular-nums ${
                      isActive
                        ? 'bg-[#FF0046]/15 text-white'
                        : isDisabled
                          ? 'bg-[#0F1319] text-[#475569] hover:bg-[#141A23] hover:text-[#94A3B8]'
                          : 'bg-[#11161E] text-[#CBD5E1] hover:bg-[#18202B] hover:text-white'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <span
                        className={`h-2 w-2 rounded-full ${
                          isActive
                            ? 'bg-[#FF0046]'
                            : count > 0
                              ? 'bg-[#475569]'
                              : 'bg-[#1E2631]'
                        }`}
                        aria-hidden="true"
                      />
                      <span>{qf.label}</span>
                    </span>
                    <span
                      className={`font-mono text-[11px] ${
                        isActive ? 'text-[#FDA4AF]' : 'text-[#64748B]'
                      }`}
                    >
                      {count} รายการ
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {isLoading ? (
        <div className="divide-y divide-[#1E2631] rounded-md border border-[#232C38] bg-[#141921]">
          {[1, 2, 3].map((i) => (
            <div key={i} className="flex items-center gap-4 p-4">
              <div className="h-16 w-28 shrink-0 animate-pulse rounded bg-[#1E2631]" />
              <div className="flex-1 space-y-2">
                <div className="h-4 w-1/2 animate-pulse rounded bg-[#1E2631]" />
                <div className="h-3 w-3/4 animate-pulse rounded bg-[#1A212B]" />
                <div className="h-3 w-1/3 animate-pulse rounded bg-[#1A212B]" />
              </div>
              <div className="h-9 w-24 shrink-0 animate-pulse rounded bg-[#1E2631]" />
            </div>
          ))}
        </div>
      ) : filteredVideos.length > 0 ? (
        <div className="divide-y divide-[#1E2631] rounded-md border border-[#232C38] bg-[#141921]">
          {filteredVideos.map((video) => {
            const isPlayingThis = activeVideoId === video.id;
            const thumbFailed = brokenThumbs[video.id];
            const sizeStr = formatBytes(video.sizeBytes);
            const platformLabel = getPlatformLabel(video.platform);

            return (
              <article
                key={video.id}
                className={`flex flex-col gap-4 p-4 transition-colors sm:flex-row sm:items-center ${
                  isPlayingThis ? 'bg-[#1A161E]' : 'hover:bg-[#181E27]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onPlay(video)}
                  aria-label={`เล่นวิดีโอ ${video.title}`}
                  className="group relative h-24 w-full shrink-0 overflow-hidden rounded bg-[#0D1014] sm:h-18 sm:w-32 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF0046]"
                >
                  {video.thumbnailUrl && !thumbFailed ? (
                    <img
                      src={video.thumbnailUrl}
                      alt={video.title}
                      referrerPolicy="no-referrer"
                      onError={() =>
                        setBrokenThumbs((prev) => ({ ...prev, [video.id]: true }))
                      }
                      className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                    />
                  ) : (
                    <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-[#1B222E] to-[#0D1014] text-[#64748B]">
                      <Film className="h-5 w-5" aria-hidden="true" />
                      <span className="mt-1 font-mono text-[10px] uppercase text-[#94A3B8]">
                        {video.extension || 'VIDEO'}
                      </span>
                    </div>
                  )}
                  <div className="absolute inset-0 flex items-center justify-center bg-black/35 transition-colors group-hover:bg-black/50">
                    <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[#FF0046]/95 text-white shadow-md transition-transform group-hover:scale-110">
                      <Play className="ml-0.5 h-4 w-4 fill-current" aria-hidden="true" />
                    </span>
                  </div>
                </button>

                <div className="min-w-0 flex-1 space-y-1.5">
                  <h3 className="truncate text-sm font-semibold text-white">
                    {video.title}
                  </h3>
                  <div className="flex flex-col gap-1 text-xs text-[#94A3B8] tabular-nums">
                    <div className="flex flex-wrap items-center gap-2">
                      {video.quality && (
                        <span className="rounded border border-[#FF0046]/40 bg-[#FF0046]/10 px-2 py-0.5 font-mono text-[11px] font-semibold text-[#FDA4AF]">
                          คุณภาพ: {video.quality}
                        </span>
                      )}
                      {sizeStr && (
                        <span className="font-mono text-[11px] text-[#CBD5E1]">
                          ขนาด: {sizeStr}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#64748B]">
                      <span className="text-[#CBD5E1]">{platformLabel}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono uppercase">{video.extension}</span>
                      <span aria-hidden="true">·</span>
                      <span>{video.sourceMethod}</span>
                    </div>
                  </div>
                  <p
                    className="truncate font-mono text-[11px] text-[#64748B]"
                    title={video.url}
                  >
                    {video.url}
                  </p>
                  {video.notes && (
                    <p className="text-[11px] text-[#FDE68A]/85">{video.notes}</p>
                  )}
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-2 sm:flex-nowrap">
                  <button
                    type="button"
                    onClick={() => onPlay(video)}
                    className="flex h-9 items-center gap-1.5 rounded-md bg-[#FF0046] px-3.5 text-xs font-semibold text-white transition-colors hover:bg-[#E0003E] whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
                  >
                    <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                    เล่น
                  </button>

                  <button
                    type="button"
                    onClick={() => handleCopy(video)}
                    aria-label={`คัดลอกลิงก์ ${video.title}`}
                    className="flex h-9 items-center gap-1.5 rounded-md border border-[#2C3747] bg-[#0D1014] px-3 text-xs font-medium text-[#CBD5E1] transition-colors hover:border-[#475569] hover:text-white whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF0046]"
                  >
                    {copiedId === video.id ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-[#22C55E]" aria-hidden="true" />
                        คัดลอกแล้ว
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                        คัดลอก
                      </>
                    )}
                  </button>

                  {video.canDirectDownload ? (
                    <button
                      type="button"
                      onClick={() => onDownload(video)}
                      aria-label={`ดาวน์โหลด ${video.title}`}
                      className="flex h-9 items-center gap-1.5 rounded-md border border-[#2C3747] bg-[#1A212B] px-3 text-xs font-medium text-white transition-colors hover:border-[#475569] hover:bg-[#242E3C] whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF0046]"
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      ดาวน์โหลด
                    </button>
                  ) : (
                    <a
                      href={video.downloadUrl || video.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`เปิดลิงก์ต้นทาง ${video.title}`}
                      className="flex h-9 items-center gap-1.5 rounded-md border border-[#2C3747] bg-[#1A212B] px-3 text-xs font-medium text-[#CBD5E1] transition-colors hover:border-[#475569] hover:text-white whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF0046]"
                    >
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                      เปิดต้นทาง
                    </a>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <div className="flex flex-col items-center justify-center rounded-md border border-dashed border-[#2A3442] bg-[#11151B] px-6 py-14 text-center">
          <Film className="h-9 w-9 text-[#475569]" aria-hidden="true" />
          <p className="mt-3 text-sm font-medium text-[#E2E8F0]">
            {hasScanned
              ? videos.length > 0
                ? 'ไม่พบรายการที่ตรงกับตัวกรองหรือคำค้นหา'
                : 'ยังไม่พบวิดีโอในหน้าเว็บนี้'
              : 'พร้อมตรวจจับวิดีโอจากทุกเว็บไซต์'}
          </p>
          <p className="mt-1 max-w-md text-xs text-[#64748B]">
            {hasScanned
              ? videos.length > 0
                ? 'ลองสลับแถบคุณภาพ (เช่น 1080p, 720p, 480p) หรือกดล้างตัวกรองเพื่อดูทั้งหมด'
                : 'ลองสลับไปใช้ลิงก์วิดีโอจริง (เช่น HLS หลายความละเอียด หรือ MP4) เพื่อทดสอบเครื่องเล่น JW Player 8 และตัวกรองคุณภาพ'
              : 'รองรับ MP4, MKV, WebM, MOV, AVI, FLV, TS, WMV, 3GP, OGV, M3U8 (HLS), MPD (DASH), YouTube, Google Drive, Google Photos และเว็บทั่วไป'}
          </p>
          {hasScanned && videos.length > 0 && hasActiveFilter && (
            <button
              type="button"
              onClick={() => {
                setActiveTab('all');
                setQualityFilter('all');
                setSearchQuery('');
              }}
              className="mt-4 rounded-md border border-[#2C3747] bg-[#1A212B] px-4 py-1.5 text-xs font-medium text-white transition-colors hover:border-[#FF0046] hover:bg-[#242E3C]"
            >
              แสดงรายการทั้งหมด ({videos.length})
            </button>
          )}
          {hasScanned && videos.length === 0 && onTrySample && (
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() =>
                  onTrySample('https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8')
                }
                className="rounded-md bg-[#FF0046] px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#E0003E]"
              >
                ทดสอบสตรีม HLS หลายความละเอียด
              </button>
              <button
                type="button"
                onClick={() =>
                  onTrySample(
                    'https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4'
                  )
                }
                className="rounded-md border border-[#2C3747] bg-[#1A212B] px-4 py-1.5 text-xs font-medium text-[#E2E8F0] transition-colors hover:border-[#475569] hover:text-white"
              >
                ทดสอบวิดีโอ MP4 ตรง
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
