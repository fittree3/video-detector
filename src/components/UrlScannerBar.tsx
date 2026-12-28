import React from 'react';
import { ClipboardPaste, Loader2, Play, RotateCcw, Search, X } from 'lucide-react';

export interface SampleLink {
  id: string;
  label: string;
  url: string;
}

export const QUICK_SAMPLES: SampleLink[] = [
  {
    id: 'sample-mp4',
    label: 'MP4 ทดสอบตรง',
    url: 'https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4',
  },
  {
    id: 'sample-hls',
    label: 'HLS หลายความละเอียด (.m3u8)',
    url: 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8',
  },
  {
    id: 'sample-yt',
    label: 'YouTube',
    url: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ',
  },
  {
    id: 'sample-webm',
    label: 'WebM',
    url: 'https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.webm',
  },
  {
    id: 'sample-gphotos',
    label: 'Google Photos (ตัวอย่าง)',
    url: 'https://photos.app.goo.gl/WETByK6C1Ff3MUVa6',
  },
];

interface UrlScannerBarProps {
  url: string;
  onUrlChange: (val: string) => void;
  onSubmit: (targetUrl?: string) => void;
  isLoading: boolean;
  deepScan: boolean;
  onDeepScanChange: (val: boolean) => void;
  validationError: string | null;
  onAutoFixRetry?: () => void;
}

export const UrlScannerBar: React.FC<UrlScannerBarProps> = ({
  url,
  onUrlChange,
  onSubmit,
  isLoading,
  deepScan,
  onDeepScanChange,
  validationError,
  onAutoFixRetry,
}) => {
  const handlePaste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        onUrlChange(text.trim());
      }
    } catch {
      // Clipboard API may be blocked in sandbox; focus input smoothly
      const el = document.getElementById('video-url-input');
      el?.focus();
    }
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSubmit();
  };

  return (
    <section
      id="scanner"
      className="border-b border-[#232C38] bg-[#141921] px-4 py-6 sm:px-6 sm:py-8"
    >
      <div className="mx-auto max-w-6xl">
        <div className="mb-4 flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="font-[var(--font-display)] text-2xl font-bold tracking-tight text-white sm:text-3xl [text-wrap:balance]">
              ตรวจจับวิดีโอจากทุกเว็บไซต์
            </h1>
            <p className="mt-1 text-sm text-[#94A3B8]">
              วางลิงก์หน้าเว็บ YouTube, Google Drive, Google Photos หรือไฟล์วิดีโอตรงทุกนามสกุล แล้วกดตรวจจับ
            </p>
          </div>
          <label className="mt-2 flex cursor-pointer items-center gap-2 text-xs text-[#94A3B8] select-none sm:mt-0 whitespace-nowrap shrink-0">
            <input
              type="checkbox"
              checked={deepScan}
              onChange={(e) => onDeepScanChange(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-[#334155] bg-[#0D1014] accent-[#FF0046]"
            />
            สแกนเชิงลึกในสคริปต์และ JSON
          </label>
        </div>

        <form onSubmit={handleFormSubmit} className="flex flex-col gap-2.5 sm:flex-row sm:items-stretch">
          <div className="relative flex flex-1 items-center">
            <Search
              className="pointer-events-none absolute left-3.5 h-4 w-4 text-[#64748B]"
              aria-hidden="true"
            />
            <label htmlFor="video-url-input" className="sr-only">
              ลิงก์ URL ของเว็บไซต์หรือวิดีโอ
            </label>
            <input
              id="video-url-input"
              type="text"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              value={url}
              onChange={(e) => onUrlChange(e.target.value)}
              placeholder="วางลิงก์ URL ที่นี่ เช่น https://example.com/watch หรือ YouTube / Google Drive / .m3u8"
              className="h-12 w-full rounded-md border border-[#2C3747] bg-[#0D1014] pl-10 pr-24 font-mono text-sm text-white placeholder-[#526072] transition-colors focus:border-[#FF0046] focus:outline-none focus:ring-2 focus:ring-[#FF0046]/25"
            />
            <div className="absolute right-2 flex items-center gap-1">
              {url && (
                <button
                  type="button"
                  onClick={() => onUrlChange('')}
                  aria-label="ล้างลิงก์ URL"
                  className="flex h-8 w-8 items-center justify-center rounded text-[#64748B] transition-colors hover:bg-[#1E2631] hover:text-white"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                onClick={handlePaste}
                className="flex h-8 items-center gap-1 rounded px-2.5 text-xs font-medium text-[#CBD5E1] transition-colors hover:bg-[#1E2631] hover:text-white whitespace-nowrap shrink-0"
                title="วางจากคลิปบอร์ด"
              >
                <ClipboardPaste className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">วาง</span>
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={isLoading}
            className="flex h-12 items-center justify-center gap-2 rounded-md bg-[#FF0046] px-6 text-sm font-semibold text-white transition-colors hover:bg-[#E0003E] disabled:cursor-wait disabled:opacity-70 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
          >
            {isLoading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                กำลังตรวจจับ...
              </>
            ) : (
              <>
                <Play className="h-4 w-4 fill-current" aria-hidden="true" />
                ตรวจจับวิดีโอ (Run)
              </>
            )}
          </button>

          {onAutoFixRetry && (
            <button
              type="button"
              onClick={onAutoFixRetry}
              disabled={isLoading || !url.trim()}
              title="แก้ไขปัญหาและสแกนใหม่ด้วยโหมดสำรองอัตโนมัติ"
              className="flex h-12 items-center justify-center gap-2 rounded-md border border-[#2C3747] bg-[#1A212B] px-4 text-sm font-medium text-[#E2E8F0] transition-colors hover:border-[#475569] hover:bg-[#232D3B] disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF0046]"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              ซ่อมแซมและลองใหม่
            </button>
          )}
        </form>

        {validationError && (
          <p role="alert" className="mt-2.5 text-sm font-medium text-[#FB7185]">
            {validationError}
          </p>
        )}

        <div className="mt-4 flex flex-wrap items-center gap-x-2 gap-y-2 text-xs text-[#64748B]">
          <span className="shrink-0">ตัวอย่างทดสอบด่วน:</span>
          {QUICK_SAMPLES.map((sample) => (
            <button
              key={sample.id}
              type="button"
              onClick={() => {
                onUrlChange(sample.url);
                onSubmit(sample.url);
              }}
              className="rounded border border-[#26303D] bg-[#0D1014] px-2.5 py-1 text-xs text-[#CBD5E1] transition-colors hover:border-[#FF0046]/60 hover:text-white whitespace-nowrap shrink-0"
            >
              {sample.label}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
};
