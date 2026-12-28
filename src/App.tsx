import { useCallback, useEffect, useState } from 'react';
import { Header } from './components/Header';
import { UrlScannerBar } from './components/UrlScannerBar';
import { AutoFixPanel } from './components/AutoFixPanel';
import { VideoResultsList } from './components/VideoResultsList';
import { JwPlayer8Player } from './components/JwPlayer8Player';
import { ConvertDownloadModal } from './components/ConvertDownloadModal';
import { SaveToDriveModal } from './components/SaveToDriveModal';
import { HistoryBar } from './components/HistoryBar';
import type {
  AutoFixEvent,
  ConvertFormat,
  ConvertQuality,
  DetectedVideo,
  DownloadHistoryItem,
  ExtractResponse,
  ScanHistoryItem,
} from './types';
import { formatThaiDateTime } from './utils/convertUtils';
import {
  makeFixEvent,
  normalizeInputUrl,
  sanitizeFilename,
} from './utils/videoExtractor';

const DETECTION_HISTORY_KEY = 'vidsniff_jw7_history_v1';
const DOWNLOAD_HISTORY_KEY = 'vidsniff_jw7_downloads_v1';

function loadArrayFromStorage<T>(key: string, maxItems: number): T[] {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, maxItems) : [];
  } catch {
    return [];
  }
}

function triggerBrowserDownload(href: string, filename: string) {
  const link = document.createElement('a');
  link.href = href;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export default function App() {
  const [urlInput, setUrlInput] = useState('https://photos.app.goo.gl/WETByK6C1Ff3MUVa6');
  const [deepScan, setDeepScan] = useState(true);
  const [isLoading, setIsLoading] = useState(false);
  const [hasScanned, setHasScanned] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [pageTitle, setPageTitle] = useState('');
  const [strategyUsed, setStrategyUsed] = useState<string | undefined>(undefined);
  const [scanDurationMs, setScanDurationMs] = useState<number | undefined>(undefined);
  const [videos, setVideos] = useState<DetectedVideo[]>([]);
  const [autoFixes, setAutoFixes] = useState<AutoFixEvent[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [activeVideo, setActiveVideo] = useState<DetectedVideo | null>(null);
  const [lastPlayedVideo, setLastPlayedVideo] = useState<DetectedVideo | null>(null);
  const [downloadTarget, setDownloadTarget] = useState<DetectedVideo | null>(null);
  const [driveModalOpen, setDriveModalOpen] = useState(false);
  const [detectionHistory, setDetectionHistory] = useState<ScanHistoryItem[]>(() =>
    loadArrayFromStorage<ScanHistoryItem>(DETECTION_HISTORY_KEY, 20)
  );
  const [downloadHistory, setDownloadHistory] = useState<DownloadHistoryItem[]>(() =>
    loadArrayFromStorage<DownloadHistoryItem>(DOWNLOAD_HISTORY_KEY, 25)
  );

  useEffect(() => {
    try {
      window.localStorage.setItem(DETECTION_HISTORY_KEY, JSON.stringify(detectionHistory));
    } catch {
      // ignore storage quota errors
    }
  }, [detectionHistory]);

  useEffect(() => {
    try {
      window.localStorage.setItem(DOWNLOAD_HISTORY_KEY, JSON.stringify(downloadHistory));
    } catch {
      // ignore storage quota errors
    }
  }, [downloadHistory]);

  const runExtraction = useCallback(
    async (overrideUrl?: string, isAutoFixRetry = false) => {
      const targetRaw = (overrideUrl !== undefined ? overrideUrl : urlInput).trim();
      const check = normalizeInputUrl(targetRaw);

      if (!check.url) {
        setValidationError(check.error || 'กรุณาวางลิงก์ URL ที่ถูกต้อง');
        setAutoFixes(check.fixes);
        return;
      }

      setValidationError(null);
      setIsLoading(true);
      setHasScanned(true);
      setWarnings([]);
      setStrategyUsed(undefined);
      setScanDurationMs(undefined);
      if (isAutoFixRetry) {
        setAutoFixes([
          ...check.fixes,
          makeFixEvent(
            'MANUAL_AUTOFIX',
            'info',
            'เริ่มการซ่อมแซมและสแกนเชิงลึกใหม่',
            'ระบบกำลังลองเชื่อมต่อด้วยกลยุทธ์ User-Agent สำรองและสแกนโครงสร้างหน้าเว็บทั้งหมด'
          ),
        ]);
      } else {
        setAutoFixes(check.fixes);
      }

      try {
        const res = await fetch('/api/extract', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            url: check.url,
            deepScan: isAutoFixRetry ? true : deepScan,
          }),
        });

        const data = (await res.json()) as ExtractResponse;
        setStrategyUsed(data.strategyUsed);
        setScanDurationMs(data.scanDurationMs);

        if (!res.ok || !data.ok) {
          setVideos([]);
          setPageTitle('');
          setValidationError(data.error || 'ไม่สามารถตรวจจับวิดีโอจากลิงก์นี้ได้');
          setAutoFixes((prev) => [...prev, ...(data.autoFixes || [])]);
          setWarnings(data.warnings || []);
          return;
        }

        setVideos(data.videos);
        setPageTitle(data.pageTitle);
        setWarnings(data.warnings || []);
        setAutoFixes(data.autoFixes || []);
        if (data.videos.length > 0) {
          const preferred =
            data.videos.find((v) => !/=dv(?:[?#]|$)/i.test(v.url)) || data.videos[0];
          setActiveVideo(preferred);
          setLastPlayedVideo(preferred);
        }

        const now = new Date();
        const newItem: ScanHistoryItem = {
          id: `scan-${Date.now()}`,
          url: data.finalUrl || check.url,
          pageTitle: data.pageTitle || new URL(check.url).hostname,
          videoCount: data.videos.length,
          detectedAtIso: now.toISOString(),
          scannedAt: formatThaiDateTime(now),
        };
        setDetectionHistory((prev) =>
          [newItem, ...prev.filter((item) => item.url !== newItem.url)].slice(0, 20)
        );
      } catch {
        setVideos([]);
        setValidationError('การเชื่อมต่อเซิร์ฟเวอร์ขัดข้อง กรุณากด "ซ่อมแซมและลองใหม่"');
        setAutoFixes((prev) => [
          ...prev,
          makeFixEvent(
            'NETWORK_FAIL',
            'warn',
            'ไม่สามารถติดต่อเซิร์ฟเวอร์ตรวจจับวิดีโอได้',
            'กรุณาตรวจสอบการเชื่อมต่อแล้วลองกดตรวจจับอีกครั้ง'
          ),
        ]);
      } finally {
        setIsLoading(false);
      }
    },
    [urlInput, deepScan]
  );

  const handlePlayVideo = useCallback((video: DetectedVideo) => {
    setActiveVideo(video);
    setLastPlayedVideo(video);
    const zone = document.getElementById('player-zone');
    zone?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, []);

  const handleOpenDownloadModal = useCallback((video: DetectedVideo) => {
    setDownloadTarget(video);
  }, []);

  const recordDownloadHistory = useCallback(
    (entry: Omit<DownloadHistoryItem, 'id' | 'downloadedAt' | 'downloadedAtIso'>) => {
      const now = new Date();
      const item: DownloadHistoryItem = {
        ...entry,
        id: `dl-${Date.now()}`,
        downloadedAtIso: now.toISOString(),
        downloadedAt: formatThaiDateTime(now),
      };
      setDownloadHistory((prev) => [item, ...prev].slice(0, 25));
    },
    []
  );

  const handleConfirmConvertDownload = useCallback(
    async ({
      video,
      format,
      quality,
      filename,
    }: {
      video: DetectedVideo;
      format: ConvertFormat;
      quality: ConvertQuality;
      filename: string;
    }): Promise<{ ok: boolean; error?: string }> => {
      const target = video.downloadUrl || video.url;
      const sourceExt = (video.extension || 'mp4').toLowerCase();

      if (format === 'original') {
        const finalName = sanitizeFilename(filename, sourceExt);
        const proxyUrl = `/api/download?url=${encodeURIComponent(target)}&filename=${encodeURIComponent(
          finalName
        )}&ext=${encodeURIComponent(sourceExt)}${
          video.referer ? `&referer=${encodeURIComponent(video.referer)}` : ''
        }`;
        triggerBrowserDownload(proxyUrl, finalName);

        recordDownloadHistory({
          title: video.title,
          url: target,
          sourceExt,
          targetFormat: 'original',
          quality,
          filename: finalName,
          referer: video.referer,
        });

        setAutoFixes((prev) => [
          makeFixEvent(
            'DOWNLOAD_START',
            'info',
            `เริ่มดาวน์โหลดไฟล์ต้นฉบับ: ${finalName}`,
            'บันทึกประวัติการดาวน์โหลดลงใน Local Storage ของเบราว์เซอร์เรียบร้อยแล้ว'
          ),
          ...prev.slice(0, 14),
        ]);
        return { ok: true };
      }

      // Server-side FFmpeg conversion
      try {
        const res = await fetch('/api/convert', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            url: target,
            format,
            quality,
            filename,
            referer: video.referer || '',
          }),
        });

        if (!res.ok) {
          let errText = `การแปลงไฟล์ล้มเหลว (HTTP ${res.status})`;
          try {
            const errJson = (await res.json()) as { error?: string };
            if (errJson.error) errText = errJson.error;
          } catch {
            // keep default error text
          }
          return { ok: false, error: errText };
        }

        const blob = await res.blob();
        const finalName = sanitizeFilename(filename, format);
        const objectUrl = URL.createObjectURL(blob);
        triggerBrowserDownload(objectUrl, finalName);
        window.setTimeout(() => URL.revokeObjectURL(objectUrl), 10000);

        recordDownloadHistory({
          title: video.title,
          url: target,
          sourceExt,
          targetFormat: format,
          quality,
          filename: finalName,
          referer: video.referer,
        });

        setAutoFixes((prev) => [
          makeFixEvent(
            'CONVERT_DONE',
            'fixed',
            `แปลงไฟล์เป็น .${format.toUpperCase()} และดาวน์โหลดสำเร็จ`,
            `ไฟล์ "${finalName}" พร้อมใช้งานและถูกบันทึกลงประวัติดาวน์โหลดแล้ว`
          ),
          ...prev.slice(0, 14),
        ]);
        return { ok: true };
      } catch {
        return {
          ok: false,
          error: 'ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์แปลงไฟล์ได้ กรุณาลองเลือกดาวน์โหลดไฟล์ต้นฉบับ',
        };
      }
    },
    [recordDownloadHistory]
  );

  const handleRedownloadHistoryItem = useCallback((item: DownloadHistoryItem) => {
    const mockVideo: DetectedVideo = {
      id: item.id,
      title: item.title || item.filename,
      url: item.url,
      downloadUrl: item.url,
      platform: 'direct',
      engine: 'html5',
      extension: item.sourceExt || 'mp4',
      mimeType: 'video/mp4',
      sourceMethod: 'Download History',
      canDirectDownload: true,
      canProxyStream: true,
      referer: item.referer,
    };
    setDownloadTarget(mockVideo);
  }, []);

  const handleAutoFixLog = useCallback((event: AutoFixEvent) => {
    setAutoFixes((prev) => [event, ...prev.slice(0, 14)]);
  }, []);

  const handleClearAll = useCallback(() => {
    setUrlInput('');
    setVideos([]);
    setAutoFixes([]);
    setWarnings([]);
    setValidationError(null);
    setPageTitle('');
    setHasScanned(false);
    setActiveVideo(null);
    setLastPlayedVideo(null);
    setDownloadTarget(null);
    setStrategyUsed(undefined);
    setScanDurationMs(undefined);
  }, []);

  const handleClearAllHistory = useCallback(() => {
    setDetectionHistory([]);
    setDownloadHistory([]);
    try {
      window.localStorage.removeItem(DETECTION_HISTORY_KEY);
      window.localStorage.removeItem(DOWNLOAD_HISTORY_KEY);
    } catch {
      // ignore
    }
  }, []);

  return (
    <div id="top" className="min-h-screen overflow-x-clip bg-[#0D1014] text-[#F1F5F9]">
      <Header
        onClearAll={handleClearAll}
        onSaveToDrive={() => setDriveModalOpen(true)}
        hasContent={Boolean(urlInput || videos.length > 0 || hasScanned || lastPlayedVideo)}
      />

      <main>
        {/* 1. ด้านบนสุด: ช่องวางลิงก์ URL และปุ่ม Run ตรวจจับวิดีโอ */}
        <UrlScannerBar
          url={urlInput}
          onUrlChange={(val) => {
            setUrlInput(val);
            if (validationError) setValidationError(null);
          }}
          onSubmit={(overrideUrl) => runExtraction(overrideUrl, false)}
          isLoading={isLoading}
          deepScan={deepScan}
          onDeepScanChange={setDeepScan}
          validationError={validationError}
          onAutoFixRetry={() => runExtraction(undefined, true)}
        />

        {/* 2. ตรงกลาง (ระหว่างช่องวาง URL และรายการตาราง): เครื่องเล่น JW Player 8 แบบฝังกลางจอ + ระบบแก้ไขอัตโนมัติ */}
        <section
          id="player-zone"
          className="mx-auto max-w-6xl space-y-4 px-4 py-6 sm:px-6"
        >
          <JwPlayer8Player
            video={activeVideo}
            fallbackVideos={videos}
            onSelectVideo={setActiveVideo}
            onClose={() => setActiveVideo(null)}
            onDownload={handleOpenDownloadModal}
            onAutoFixLog={handleAutoFixLog}
          />

          <AutoFixPanel
            fixes={autoFixes}
            warnings={warnings}
            strategyUsed={strategyUsed}
            scanDurationMs={scanDurationMs}
          />
        </section>

        {/* 3. ด้านล่างสุด: รายการวิดีโอที่ตรวจพบ ตัวกรองคุณภาพ และปุ่มเล่น / แปลงไฟล์และดาวน์โหลด */}
        <VideoResultsList
          videos={videos}
          isLoading={isLoading}
          hasScanned={hasScanned}
          pageTitle={pageTitle}
          activeVideoId={activeVideo?.id || lastPlayedVideo?.id}
          onPlay={handlePlayVideo}
          onDownload={handleOpenDownloadModal}
          onTrySample={(sampleUrl) => {
            setUrlInput(sampleUrl);
            runExtraction(sampleUrl, false);
          }}
        />

        {/* ประวัติการตรวจจับและดาวน์โหลดวิดีโอ (Local Storage) */}
        <HistoryBar
          detectionHistory={detectionHistory}
          downloadHistory={downloadHistory}
          onSelectUrl={(selectedUrl) => {
            setUrlInput(selectedUrl);
            runExtraction(selectedUrl, false);
          }}
          onRedownload={handleRedownloadHistoryItem}
          onClearDetectionHistory={() => setDetectionHistory([])}
          onClearDownloadHistory={() => setDownloadHistory([])}
          onClearAllHistory={handleClearAllHistory}
        />
      </main>

      <footer className="border-t border-[#1E2530] bg-[#0B0E12] px-4 py-6 sm:px-6">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-2 text-xs text-[#64748B] sm:flex-row">
          <span>VidSniff JW8 — ตรวจจับ กรองความละเอียด แปลงไฟล์ และเล่นวิดีโอด้วย JW Player 8 รองรับ MP4, WebM, AVI, MKV, MOV, FLV, TS, WMV, HLS (.m3u8), DASH (.mpd)</span>
          <span>กรุณาใช้งานเฉพาะวิดีโอที่คุณมีสิทธิ์เข้าถึงหรือดาวน์โหลด</span>
        </div>
      </footer>

      {/* Video Format Converter & Download Modal */}
      <ConvertDownloadModal
        video={downloadTarget}
        onClose={() => setDownloadTarget(null)}
        onConfirmDownload={handleConfirmConvertDownload}
      />

      {/* Save App Backup to Google Drive Modal */}
      <SaveToDriveModal
        isOpen={driveModalOpen}
        onClose={() => setDriveModalOpen(false)}
        currentUrl={urlInput}
        videos={videos}
        detectionHistory={detectionHistory}
        downloadHistory={downloadHistory}
      />
    </div>
  );
}
