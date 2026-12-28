import React, { useCallback, useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import * as dashjs from 'dashjs';
import mpegts from 'mpegts.js';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Maximize,
  Maximize2,
  Minimize,
  Minimize2,
  Pause,
  PictureInPicture2,
  Play,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Settings,
  Volume2,
  VolumeX,
  Wrench,
  X,
} from 'lucide-react';
import type { AutoFixEvent, DetectedVideo } from '../types';
import {
  formatBytes,
  formatSeconds,
  getPlatformLabel,
  makeFixEvent,
} from '../utils/videoExtractor';

type StreamMode = 'direct' | 'proxy' | 'embed';
type SettingsTab = 'main' | 'quality' | 'speed' | 'mode';

interface JwPlayer8PlayerProps {
  video: DetectedVideo | null;
  fallbackVideos?: DetectedVideo[];
  onSelectVideo?: (video: DetectedVideo) => void;
  onClose: () => void;
  onDownload: (video: DetectedVideo) => void;
  onAutoFixLog: (event: AutoFixEvent) => void;
}

const PLAYBACK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 2];

function shouldPreferProxy(video: DetectedVideo | null): boolean {
  if (!video || !video.canProxyStream || video.engine === 'embed') return false;
  if (video.platform === 'google-photos') return true;
  return /(?:googlevideo\.com|lh3\.googleusercontent\.com|video-downloads\.googleusercontent\.com)/i.test(
    video.url
  );
}

export const JwPlayer8Player: React.FC<JwPlayer8PlayerProps> = ({
  video,
  fallbackVideos = [],
  onSelectVideo,
  onClose,
  onDownload,
  onAutoFixLog,
}) => {
  const playerRootRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const settingsRef = useRef<HTMLDivElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const dashRef = useRef<dashjs.MediaPlayerClass | null>(null);
  const mpegtsRef = useRef<mpegts.Player | null>(null);
  const proxyTriedRef = useRef<boolean>(false);
  const failedIdsRef = useRef<Set<string>>(new Set());
  const resumeStateRef = useRef<{ time: number; shouldPlay: boolean; title: string } | null>(null);
  const controlsTimerRef = useRef<number | null>(null);
  const skipToastTimerRef = useRef<number | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const [streamMode, setStreamMode] = useState<StreamMode>('direct');
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedEnd, setBufferedEnd] = useState(0);
  const [volume, setVolume] = useState(0.9);
  const [isMuted, setIsMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isTheater, setIsTheater] = useState(false);
  const [showControls, setShowControls] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('main');
  const [skipFeedback, setSkipFeedback] = useState<{ dir: 'back' | 'fwd'; label: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [autoFixNotice, setAutoFixNotice] = useState<string | null>(null);
  const [hlsLevels, setHlsLevels] = useState<Array<{ index: number; label: string }>>([]);
  const [selectedLevel, setSelectedLevel] = useState<number>(-1);
  const [hoverTime, setHoverTime] = useState<{ xPct: number; sec: number } | null>(null);

  const isLiveStream = !Number.isFinite(duration) && isPlaying;

  const destroyEngines = useCallback(() => {
    if (hlsRef.current) {
      try {
        hlsRef.current.destroy();
      } catch {
        // ignore
      }
      hlsRef.current = null;
    }
    if (dashRef.current) {
      try {
        dashRef.current.reset();
      } catch {
        // ignore
      }
      dashRef.current = null;
    }
    if (mpegtsRef.current) {
      try {
        mpegtsRef.current.pause();
        mpegtsRef.current.unload();
        mpegtsRef.current.detachMediaElement();
        mpegtsRef.current.destroy();
      } catch {
        // ignore
      }
      mpegtsRef.current = null;
    }
    if (videoRef.current) {
      try {
        videoRef.current.pause();
        videoRef.current.removeAttribute('src');
        videoRef.current.load();
      } catch {
        // ignore
      }
    }
  }, []);

  // Reset player state when loading a new video
  useEffect(() => {
    if (!video) return;
    proxyTriedRef.current = false;
    setErrorMsg(null);
    setAutoFixNotice(null);
    setCurrentTime(0);
    setDuration(0);
    setBufferedEnd(0);
    setIsPlaying(false);
    setHlsLevels([]);
    setSelectedLevel(-1);
    setPlaybackRate(1);
    setSettingsOpen(false);
    setSettingsTab('main');
    if (video.engine === 'embed') {
      setStreamMode('embed');
    } else if (shouldPreferProxy(video)) {
      proxyTriedRef.current = true;
      setStreamMode('proxy');
      setAutoFixNotice(
        'สตรีม Google Photos ผ่าน Proxy Bypass อัตโนมัติ (ป้องกันข้อผิดพลาด 403 จากการล็อก IP)'
      );
    } else {
      setStreamMode('direct');
    }
  }, [video]);

  // Reset fallback tracker when the detected video list changes (new scan)
  useEffect(() => {
    failedIdsRef.current.clear();
  }, [fallbackVideos]);

  const findNextFallbackVideo = useCallback(
    (current: DetectedVideo): DetectedVideo | null => {
      const candidates = fallbackVideos.filter(
        (v) =>
          v.id !== current.id &&
          v.engine !== 'embed' &&
          v.canProxyStream &&
          !failedIdsRef.current.has(v.id) &&
          !/=dv(?:[?#]|$)/i.test(v.url)
      );
      if (candidates.length === 0) return null;
      const rank = (v: DetectedVideo) => {
        const q = (v.quality || '').toLowerCase();
        if (q.includes('720')) return 1;
        if (q.includes('480')) return 2;
        if (q.includes('360')) return 3;
        if (q.includes('1080')) return 4;
        return 5;
      };
      return [...candidates].sort((a, b) => rank(a) - rank(b))[0] || null;
    },
    [fallbackVideos]
  );

  // Build sorted list of playable stream qualities for in-player switching
  const streamQualityOptions = React.useMemo(() => {
    const playable = fallbackVideos.filter((v) => v.engine !== 'embed');
    const seen = new Set<string>();
    const unique: DetectedVideo[] = [];
    for (const item of playable) {
      const key = item.url.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      unique.push(item);
    }
    const score = (v: DetectedVideo): number => {
      const q = (v.quality || '').toLowerCase();
      if (q.includes('4k') || q.includes('2160')) return 2160;
      if (q.includes('1440') || q.includes('2k')) return 1440;
      const pMatch = /(\d{3,4})\s*p/.exec(q);
      if (pMatch) return Number(pMatch[1]);
      if (q.includes('adaptive')) return 5000;
      if (q.includes('original')) return 4000;
      return 100;
    };
    return unique.sort((a, b) => score(b) - score(a));
  }, [fallbackVideos]);

  const handleSelectStreamQuality = useCallback(
    (target: DetectedVideo) => {
      setSettingsOpen(false);
      setSettingsTab('main');
      if (!video || !onSelectVideo || target.id === video.id) return;

      const el = videoRef.current;
      const curTime = el && Number.isFinite(el.currentTime) ? el.currentTime : 0;
      const shouldPlay = el ? !el.paused : true;
      resumeStateRef.current =
        curTime > 1 ? { time: curTime, shouldPlay, title: video.title } : null;

      const targetLabel = target.quality || `.${target.extension.toUpperCase()}`;
      setAutoFixNotice(
        curTime > 1
          ? `เปลี่ยนความละเอียดเป็น ${targetLabel} (เล่นต่อจาก ${formatSeconds(curTime)})`
          : `เปลี่ยนความละเอียดเป็น ${targetLabel}`
      );
      onAutoFixLog(
        makeFixEvent(
          'QUALITY_SWITCH',
          'info',
          `เปลี่ยนความละเอียดในเครื่องเล่นเป็น ${targetLabel}`,
          curTime > 1 ? `เล่นต่อเนื่องจากตำแหน่ง ${formatSeconds(curTime)}` : 'โหลดสตรีมความละเอียดใหม่เรียบร้อย'
        )
      );
      onSelectVideo(target);
    },
    [video, onSelectVideo, onAutoFixLog]
  );

  // Close JW8 settings popover on outside click
  useEffect(() => {
    if (!settingsOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (settingsRef.current && !settingsRef.current.contains(e.target as Node)) {
        setSettingsOpen(false);
        setSettingsTab('main');
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, [settingsOpen]);

  const showSkipToast = useCallback((dir: 'back' | 'fwd', delta: number) => {
    setSkipFeedback({ dir, label: `${delta > 0 ? '+' : ''}${delta}s` });
    if (skipToastTimerRef.current) window.clearTimeout(skipToastTimerRef.current);
    skipToastTimerRef.current = window.setTimeout(() => setSkipFeedback(null), 650);
  }, []);

  const togglePlay = useCallback(() => {
    const el = videoRef.current;
    if (!el) return;
    if (el.paused) {
      el.play().catch(() => {});
    } else {
      el.pause();
    }
  }, []);

  const seekBy = useCallback(
    (delta: number) => {
      const el = videoRef.current;
      if (!el) return;
      const cap = Number.isFinite(el.duration) ? el.duration : el.currentTime + Math.max(0, delta);
      el.currentTime = Math.max(0, Math.min(cap, el.currentTime + delta));
      showSkipToast(delta < 0 ? 'back' : 'fwd', delta);
    },
    [showSkipToast]
  );

  const toggleMute = useCallback(() => {
    setIsMuted((prev) => {
      const next = !prev;
      if (videoRef.current) {
        videoRef.current.muted = next;
      }
      return next;
    });
  }, []);

  const toggleFullscreen = useCallback(async () => {
    const container = playerRootRef.current;
    if (!container) return;
    try {
      if (!document.fullscreenElement) {
        await container.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // ignore
    }
  }, []);

  // JW Player 8 standard keyboard shortcuts
  useEffect(() => {
    if (!video) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const activeTag = document.activeElement?.tagName;
      if (activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT') return;

      if (e.key === 'Escape' && settingsOpen) {
        setSettingsOpen(false);
        setSettingsTab('main');
        return;
      }

      if (streamMode === 'embed') return;

      if ((e.key === ' ' && activeTag !== 'BUTTON') || e.key.toLowerCase() === 'k') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'ArrowLeft' || e.key.toLowerCase() === 'j') {
        e.preventDefault();
        seekBy(-10);
      } else if (e.key === 'ArrowRight' || e.key.toLowerCase() === 'l') {
        e.preventDefault();
        seekBy(10);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setVolume((v) => {
          const next = Math.min(1, Math.round((v + 0.1) * 100) / 100);
          if (videoRef.current) {
            videoRef.current.volume = next;
            videoRef.current.muted = false;
          }
          setIsMuted(false);
          return next;
        });
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setVolume((v) => {
          const next = Math.max(0, Math.round((v - 0.1) * 100) / 100);
          if (videoRef.current) {
            videoRef.current.volume = next;
            videoRef.current.muted = next === 0;
          }
          setIsMuted(next === 0);
          return next;
        });
      } else if (e.key.toLowerCase() === 'm') {
        e.preventDefault();
        toggleMute();
      } else if (e.key.toLowerCase() === 'f') {
        e.preventDefault();
        void toggleFullscreen();
      } else if (/^[0-9]$/.test(e.key) && videoRef.current && Number.isFinite(videoRef.current.duration)) {
        const pct = Number(e.key) * 0.1;
        videoRef.current.currentTime = videoRef.current.duration * pct;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [video, streamMode, settingsOpen, togglePlay, seekBy, toggleMute, toggleFullscreen]);

  // Fullscreen sync
  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const triggerProxyAutoFix = useCallback(
    async (reason: string) => {
      if (!video) return;

      try {
        const probeRes = await fetch(
          `/api/probe?url=${encodeURIComponent(video.url)}${
            video.referer ? `&referer=${encodeURIComponent(video.referer)}` : ''
          }`
        );
        if (probeRes.ok) {
          const probe = (await probeRes.json()) as {
            statusCode?: number;
            contentType?: string;
          };
          const ct = (probe.contentType || '').toLowerCase();
          if (
            ct &&
            (ct.includes('text/html') ||
              ct.includes('javascript') ||
              ct.includes('text/css') ||
              ct.startsWith('image/'))
          ) {
            const msg = `ลิงก์นี้ส่งคืนไฟล์ชนิด "${ct.split(';')[0]}" ซึ่งไม่ใช่ไฟล์วิดีโอที่เล่นได้ — กรุณาเลือกลิงก์วิดีโอโดยตรงหรือกดเปิดต้นทาง`;
            setErrorMsg(msg);
            setIsBuffering(false);
            onAutoFixLog(
              makeFixEvent(
                'PLAYER_NON_VIDEO',
                'warn',
                'ตรวจพบลิงก์ไม่ใช่วิดีโอระหว่างเล่น',
                `เซิร์ฟเวอร์แจ้งชนิดไฟล์ ${ct.split(';')[0]} ระบบหยุดการลองเล่นซ้ำอัตโนมัติ`
              )
            );
            return;
          }
          if (probe.statusCode && probe.statusCode >= 400 && probe.statusCode !== 403) {
            const msg = `เซิร์ฟเวอร์ต้นทางตอบกลับ HTTP ${probe.statusCode} (ไม่พบไฟล์หรือลิงก์หมดอายุ)`;
            setErrorMsg(msg);
            setIsBuffering(false);
            onAutoFixLog(
              makeFixEvent(
                'PLAYER_HTTP_ERR',
                'warn',
                `ตรวจพบข้อผิดพลาด HTTP ${probe.statusCode}`,
                'ลิงก์วิดีโออาจหมดอายุหรือถูกลบจากต้นทาง กรุณากดสแกนใหม่หรือเปิดต้นทาง'
              )
            );
            return;
          }
        }
      } catch {
        // Proceed with proxy fallback if probe fails
      }

      if (!video.canProxyStream || proxyTriedRef.current) {
        setErrorMsg(reason);
        setIsBuffering(false);
        return;
      }
      proxyTriedRef.current = true;
      const notice = 'พบปัญหาการเล่นตรง (เช่น CORS หรือ 403) — ระบบสลับเป็นโหมด Proxy Bypass ให้อัตโนมัติ';
      setAutoFixNotice(notice);
      setErrorMsg(null);
      setStreamMode('proxy');
      onAutoFixLog(
        makeFixEvent('PLAYER_PROXY_AUTO', 'fixed', 'สลับเครื่องเล่น JW8 เป็น Proxy Bypass อัตโนมัติ', reason)
      );
    },
    [video, onAutoFixLog]
  );

  // Attach playback engine whenever video or streamMode changes
  useEffect(() => {
    if (!video || streamMode === 'embed') {
      destroyEngines();
      return;
    }

    const mediaEl = videoRef.current;
    if (!mediaEl) return;

    // Prevent wasted 403 direct attempt before state switches to proxy on Google Photos videos
    if (shouldPreferProxy(video) && streamMode === 'direct' && !proxyTriedRef.current) {
      return;
    }

    destroyEngines();
    setErrorMsg(null);
    setIsBuffering(true);
    setHlsLevels([]);
    setSelectedLevel(-1);

    const activeSrc =
      streamMode === 'proxy'
        ? `/api/stream?url=${encodeURIComponent(video.url)}${
            video.referer ? `&referer=${encodeURIComponent(video.referer)}` : ''
          }`
        : video.url;

    const ext = (video.extension || '').toLowerCase();

    if (video.engine === 'hls' || ext === 'm3u8') {
      if (Hls.isSupported()) {
        const hls = new Hls({
          enableWorker: true,
          lowLatencyMode: false,
          maxBufferLength: 30,
        });
        hlsRef.current = hls;
        hls.loadSource(activeSrc);
        hls.attachMedia(mediaEl);
        hls.on(Hls.Events.MANIFEST_PARSED, (_e, data) => {
          setIsBuffering(false);
          const levels = data.levels
            .map((lvl, idx) => ({
              index: idx,
              height: lvl.height || 0,
              label: lvl.height ? `${lvl.height}p` : `${Math.round(lvl.bitrate / 1000)} kbps`,
            }))
            .sort((a, b) => b.height - a.height)
            .map(({ index, label }) => ({ index, label }));
          setHlsLevels(levels);
          mediaEl.play().catch(() => {});
        });
        hls.on(Hls.Events.ERROR, (_e, data) => {
          if (!data.fatal) return;
          if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
            hls.recoverMediaError();
            setAutoFixNotice('กู้คืนข้อมูลภาพ/เสียง HLS อัตโนมัติ');
            onAutoFixLog(
              makeFixEvent(
                'HLS_MEDIA_RECOVER',
                'fixed',
                'กู้คืน HLS Media Error อัตโนมัติ',
                'ระบบเรียก recoverMediaError() เพื่อให้เล่นต่อได้'
              )
            );
          } else if (
            data.type === Hls.ErrorTypes.NETWORK_ERROR &&
            streamMode === 'direct' &&
            !proxyTriedRef.current
          ) {
            triggerProxyAutoFix('สตรีม HLS ติดข้อจำกัดเครือข่ายหรือ CORS');
          } else {
            setErrorMsg('ไม่สามารถโหลดสตรีม HLS (.m3u8) ได้ ลองสลับโหมดเป็น Proxy Bypass หรือเปิดต้นทาง');
            setIsBuffering(false);
          }
        });
      } else if (mediaEl.canPlayType('application/vnd.apple.mpegurl')) {
        mediaEl.src = activeSrc;
        mediaEl.play().catch(() => {});
      }
      return destroyEngines;
    }

    if (video.engine === 'dash' || ext === 'mpd') {
      try {
        const player = dashjs.MediaPlayer().create();
        dashRef.current = player;
        player.initialize(mediaEl, activeSrc, true);
        player.on(dashjs.MediaPlayer.events.STREAM_INITIALIZED, () => {
          setIsBuffering(false);
        });
        player.on(dashjs.MediaPlayer.events.ERROR, () => {
          if (streamMode === 'direct' && !proxyTriedRef.current) {
            triggerProxyAutoFix('สตรีม DASH (.mpd) ติดข้อจำกัด CORS');
          } else {
            setErrorMsg('ไม่สามารถเล่นสตรีม DASH (.mpd) ได้');
            setIsBuffering(false);
          }
        });
      } catch {
        setErrorMsg('ไม่สามารถเริ่มต้นตัวเล่น DASH ได้');
        setIsBuffering(false);
      }
      return destroyEngines;
    }

    if (
      (video.engine === 'mpegts' || ['flv', 'f4v', 'ts', 'm2ts', 'mts'].includes(ext)) &&
      mpegts.isSupported()
    ) {
      try {
        const type = ext === 'flv' || ext === 'f4v' ? 'flv' : 'mpegts';
        const player = mpegts.createPlayer({
          type,
          url: activeSrc,
          cors: true,
        });
        mpegtsRef.current = player;
        player.attachMediaElement(mediaEl);
        player.load();
        const playRes = player.play();
        if (playRes && typeof playRes.catch === 'function') {
          playRes.catch(() => {});
        }
        player.on(mpegts.Events.ERROR, () => {
          if (streamMode === 'direct' && !proxyTriedRef.current) {
            triggerProxyAutoFix(`ไฟล์ .${ext.toUpperCase()} โหลดโดยตรงไม่สำเร็จ`);
          } else {
            setErrorMsg(`เบราว์เซอร์ไม่สามารถถอดรหัสไฟล์ .${ext.toUpperCase()} นี้ได้ สามารถกดดาวน์โหลดเพื่อเปิดในโปรแกรมภายนอก`);
            setIsBuffering(false);
          }
        });
      } catch {
        setErrorMsg(`ไม่สามารถเริ่มต้นตัวเล่น .${ext.toUpperCase()} ได้`);
        setIsBuffering(false);
      }
      return destroyEngines;
    }

    mediaEl.src = activeSrc;
    mediaEl.load();
    mediaEl.play().catch(() => {
      setIsBuffering(false);
    });

    return destroyEngines;
  }, [video, streamMode, reloadNonce, destroyEngines, triggerProxyAutoFix, onAutoFixLog]);

  const scheduleHideControls = () => {
    setShowControls(true);
    if (controlsTimerRef.current) window.clearTimeout(controlsTimerRef.current);
    if (isPlaying && !settingsOpen) {
      controlsTimerRef.current = window.setTimeout(() => setShowControls(false), 2600);
    }
  };

  const handleScrub = (e: React.ChangeEvent<HTMLInputElement>) => {
    const el = videoRef.current;
    const val = Number(e.target.value);
    if (!el || !Number.isFinite(val)) return;
    el.currentTime = val;
    setCurrentTime(val);
  };

  const handleVolumeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = Number(e.target.value);
    setVolume(val);
    setIsMuted(val === 0);
    if (videoRef.current) {
      videoRef.current.volume = val;
      videoRef.current.muted = val === 0;
    }
  };

  const handleRateChange = (rate: number) => {
    setPlaybackRate(rate);
    if (videoRef.current) {
      videoRef.current.playbackRate = rate;
    }
    setSettingsTab('main');
  };

  const handleLevelChange = (levelIdx: number) => {
    setSelectedLevel(levelIdx);
    if (hlsRef.current) {
      hlsRef.current.currentLevel = levelIdx;
    }
    setSettingsTab('main');
  };

  const togglePiP = async () => {
    const el = videoRef.current;
    if (!el || !document.pictureInPictureEnabled) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else {
        await el.requestPictureInPicture();
      }
    } catch {
      // ignore unsupported PiP
    }
  };

  const handleCopyUrl = async () => {
    if (!video) return;
    try {
      await navigator.clipboard.writeText(video.url);
    } catch {
      // ignore
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const activeQualityLabel =
    selectedLevel === -1
      ? 'อัตโนมัติ'
      : hlsLevels.find((l) => l.index === selectedLevel)?.label || 'อัตโนมัติ';

  const activeModeLabel =
    streamMode === 'proxy'
      ? 'Proxy Bypass'
      : streamMode === 'embed'
        ? 'Embed Frame'
        : 'เล่นตรง';

  const progressPct =
    Number.isFinite(duration) && duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const bufferPct =
    Number.isFinite(duration) && duration > 0 ? Math.min(100, (bufferedEnd / duration) * 100) : 0;

  if (!video) {
    return (
      <div
        role="region"
        aria-label="เครื่องเล่นวิดีโอ JW Player 8 สแตนด์บาย"
        className="overflow-hidden rounded-lg border border-[#232C38] bg-[#0B0D10]"
      >
        <div className="flex items-center justify-between gap-4 border-b border-[#1A2029] bg-[#10141B] px-4 py-2.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="shrink-0 rounded bg-[#FF0046] px-1.5 py-0.5 font-[var(--font-display)] text-[11px] font-bold tracking-wide text-white">
              JW8
            </span>
            <h2 className="truncate text-sm font-semibold text-white">
              เครื่องเล่นวิดีโอ JW Player 8
            </h2>
          </div>
          <span className="hidden text-xs text-[#64748B] sm:inline">
            รองรับ MP4 · WebM · MKV · MOV · AVI · FLV · TS · HLS · DASH · Embed
          </span>
        </div>
        <div className="relative flex aspect-video max-h-[340px] w-full flex-col items-center justify-center bg-gradient-to-b from-[#0E1218] via-[#0A0D12] to-[#06080B] px-6 text-center">
          <div className="flex h-16 w-16 items-center justify-center rounded-full border border-white/15 bg-white/5 text-white shadow-2xl backdrop-blur-sm">
            <Play className="ml-1 h-7 w-7 fill-current text-[#FF0046]" aria-hidden="true" />
          </div>
          <p className="mt-4 text-sm font-medium text-[#E2E8F0]">
            พร้อมเล่นวิดีโอตรงกลางหน้าเว็บด้วย JW Player 8 (ไม่ต้องเปิดป๊อปอัป)
          </p>
          <p className="mt-1 max-w-md text-xs text-[#64748B]">
            วางลิงก์ที่มีวิดีโอด้านบนแล้วกด “ตรวจจับวิดีโอ (Run)” หรือกดปุ่ม “เล่น” จากรายการวิดีโอด้านล่าง พร้อมเมนูตั้งค่าความละเอียด ความเร็ว และคีย์ลัด Space / J / L / M / F
          </p>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={playerRootRef}
      role="region"
      aria-label={`เครื่องเล่น JW Player 8: ${video.title}`}
      className={`flex w-full flex-col overflow-hidden bg-black shadow-2xl ${
        isFullscreen ? 'rounded-none border-0' : 'rounded-lg border border-[#2C3747]'
      }`}
    >
      {/* JW Player 8 Video Stage */}
      <div
        className={`group/stage relative w-full select-none bg-black ${
          isFullscreen
            ? 'h-full flex-1'
            : isTheater
              ? 'aspect-video max-h-[600px]'
              : 'aspect-video max-h-[440px]'
        }`}
        onMouseMove={scheduleHideControls}
        onMouseLeave={() => {
          if (isPlaying && !settingsOpen) setShowControls(false);
        }}
        onDoubleClick={() => {
          if (streamMode !== 'embed') void toggleFullscreen();
        }}
      >
        {/* JW8 Top Gradient Overlay Bar (auto-hides during playback) */}
        <div
          className={`absolute inset-x-0 top-0 z-20 flex items-center justify-between gap-4 bg-gradient-to-b from-black/90 via-black/60 to-transparent px-4 pb-8 pt-3 transition-opacity duration-200 ${
            showControls || !isPlaying || streamMode === 'embed' || Boolean(errorMsg)
              ? 'opacity-100'
              : 'pointer-events-none opacity-0'
          }`}
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="shrink-0 rounded bg-[#FF0046] px-1.5 py-0.5 font-[var(--font-display)] text-[11px] font-bold tracking-wide text-white shadow">
              JW8
            </span>
            <h2 className="truncate text-sm font-semibold text-white drop-shadow">
              {video.title}
            </h2>
            <span className="hidden text-xs text-white/80 drop-shadow sm:inline whitespace-nowrap">
              · {getPlatformLabel(video.platform)}
              {video.extension
                ? video.extension === 'embed'
                  ? ' · Embed'
                  : ` · .${video.extension.toUpperCase()}`
                : ''}
              {video.quality ? ` · ${video.quality}` : ''}
            </span>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="ปิดหน้าต่างเครื่องเล่น"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-black/40 text-white/85 backdrop-blur-sm transition-colors hover:bg-white/20 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF0046]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {streamMode === 'embed' && video.embedUrl ? (
          <iframe
            key={video.embedUrl}
            src={video.embedUrl}
            title={video.title}
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
            className="h-full w-full border-0 bg-black"
          />
        ) : (
          <>
            <video
              ref={videoRef}
              playsInline
              preload="metadata"
              poster={video.thumbnailUrl}
              onClick={togglePlay}
              onPlay={() => {
                setIsPlaying(true);
                setIsBuffering(false);
              }}
              onPause={() => {
                setIsPlaying(false);
                setShowControls(true);
              }}
              onWaiting={() => setIsBuffering(true)}
              onPlaying={() => {
                setIsBuffering(false);
                setAutoFixNotice(null);
              }}
              onCanPlay={() => setIsBuffering(false)}
              onTimeUpdate={(e) => {
                const el = e.currentTarget;
                setCurrentTime(el.currentTime);
                if (el.buffered.length > 0) {
                  setBufferedEnd(el.buffered.end(el.buffered.length - 1));
                }
              }}
              onLoadedMetadata={(e) => {
                const el = e.currentTarget;
                setDuration(el.duration);
                el.volume = volume;
                el.muted = isMuted;
                el.playbackRate = playbackRate;
                setIsBuffering(false);

                // Seamlessly restore timestamp when switching video quality inside player
                const pending = resumeStateRef.current;
                if (pending && pending.title === video.title) {
                  resumeStateRef.current = null;
                  if (Number.isFinite(el.duration) && pending.time < el.duration) {
                    el.currentTime = pending.time;
                    setCurrentTime(pending.time);
                  }
                  if (pending.shouldPlay) {
                    el.play().catch(() => {});
                  }
                }
              }}
              onError={(e) => {
                const mediaErr = e.currentTarget.error;
                if (mediaErr && mediaErr.code === 1) {
                  // Ignore harmless MEDIA_ERR_ABORTED during rapid source switches
                  return;
                }

                if (streamMode === 'direct' && video.canProxyStream && !proxyTriedRef.current) {
                  triggerProxyAutoFix(
                    `ไม่สามารถเล่นไฟล์ .${video.extension.toUpperCase()} โดยตรงได้`
                  );
                  return;
                }

                // Auto-fallback to another compatible stream quality (e.g. 1080p/Original -> 720p -> 360p)
                failedIdsRef.current.add(video.id);
                const nextAlt = findNextFallbackVideo(video);
                if (nextAlt && onSelectVideo) {
                  const fromLabel = video.quality || `.${video.extension.toUpperCase()}`;
                  const toLabel = nextAlt.quality || `.${nextAlt.extension.toUpperCase()}`;
                  setAutoFixNotice(
                    `เล่น ${fromLabel} ไม่สำเร็จ — ระบบสลับเป็นความละเอียด ${toLabel} ให้อัตโนมัติ`
                  );
                  onAutoFixLog(
                    makeFixEvent(
                      'QUALITY_AUTO_FALLBACK',
                      'fixed',
                      `สลับความละเอียดอัตโนมัติ: ${fromLabel} → ${toLabel}`,
                      'ตรวจพบข้อผิดพลาดในการโหลดหรือถอดรหัสบนอุปกรณ์นี้'
                    )
                  );
                  onSelectVideo(nextAlt);
                  return;
                }

                setIsBuffering(false);
                setCurrentTime(0);

                const codeLabel =
                  mediaErr?.code === 2
                    ? 'การเชื่อมต่อสตรีมขาดหาย (NETWORK)'
                    : mediaErr?.code === 3
                      ? 'อุปกรณ์ถอดรหัสวิดีโอนี้ไม่ได้ (DECODE / Codec)'
                      : mediaErr?.code === 4
                        ? 'เบราว์เซอร์ไม่รองรับสตรีมหรือเซิร์ฟเวอร์ตอบกลับผิดพลาด'
                        : 'ไม่สามารถเล่นไฟล์นี้ได้';

                setErrorMsg(`${codeLabel} — กรุณากด “ลองใหม่” เลือกความละเอียดอื่น หรือดาวน์โหลดไฟล์`);

                // Run non-blocking diagnostic probe to show exact HTTP status if proxy failed
                if (streamMode === 'proxy') {
                  const diagUrl = `/api/stream?url=${encodeURIComponent(video.url)}${
                    video.referer ? `&referer=${encodeURIComponent(video.referer)}` : ''
                  }`;
                  fetch(diagUrl, { headers: { Range: 'bytes=0-1' } })
                    .then(async (r) => {
                      if (!r.ok && r.status !== 206) {
                        setErrorMsg(
                          `พร็อกซีสตรีมตอบกลับ HTTP ${r.status} (ลิงก์อาจหมดอายุหรือถูกจำกัดจากต้นทาง) — กรุณากด “ตรวจจับวิดีโอ (Run)” ใหม่ หรือกด “ลองใหม่”`
                        );
                      } else if (mediaErr?.code === 3 || mediaErr?.code === 4) {
                        setErrorMsg(
                          `เซิร์ฟเวอร์ส่งไฟล์ได้ปกติ แต่เบราว์เซอร์นี้ไม่รองรับ Codec/รูปแบบไฟล์นี้ — แนะนำลองสลับความละเอียด 720p/360p หรือกดดาวน์โหลด`
                        );
                      }
                    })
                    .catch(() => {
                      // keep default detailed message
                    });
                }
              }}
              className="h-full w-full cursor-pointer object-contain"
            />

            {/* JW8 Center Minimalist Play Button */}
            {!isPlaying && !isBuffering && !errorMsg && (
              <button
                type="button"
                onClick={togglePlay}
                aria-label="เริ่มเล่นวิดีโอ"
                className="absolute inset-0 z-10 m-auto flex h-18 w-18 items-center justify-center rounded-full bg-black/55 text-white ring-1 ring-white/30 backdrop-blur-md transition-all hover:scale-105 hover:bg-[#FF0046] hover:ring-[#FF0046]"
              >
                <Play className="ml-1 h-8 w-8 fill-current" aria-hidden="true" />
              </button>
            )}

            {/* Animated ±10s Skip Indicator */}
            {skipFeedback && (
              <div
                className={`pointer-events-none absolute top-1/2 z-20 -translate-y-1/2 rounded-full bg-black/70 px-4 py-2 font-mono text-sm font-semibold text-white backdrop-blur-sm ${
                  skipFeedback.dir === 'back' ? 'left-10' : 'right-10'
                }`}
              >
                {skipFeedback.label}
              </div>
            )}

            {/* Buffering spinner */}
            {isBuffering && !errorMsg && (
              <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-black/20">
                <div className="h-11 w-11 animate-spin rounded-full border-3 border-white/20 border-t-[#FF0046]" />
              </div>
            )}

            {/* Playback Error Overlay */}
            {errorMsg && (
              <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-[#0B0D10]/95 px-6 text-center">
                <p className="max-w-md text-sm font-medium text-[#FCA5A5]">{errorMsg}</p>
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      failedIdsRef.current.delete(video.id);
                      setErrorMsg(null);
                      setIsBuffering(true);
                      setReloadNonce((n) => n + 1);
                    }}
                    className="flex items-center gap-1.5 rounded-md bg-[#FF0046] px-4 py-2 text-xs font-semibold text-white hover:bg-[#E0003E]"
                  >
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                    ลองใหม่อีกครั้ง
                  </button>
                  {video.canProxyStream && streamMode !== 'proxy' && (
                    <button
                      type="button"
                      onClick={() => {
                        setErrorMsg(null);
                        setStreamMode('proxy');
                      }}
                      className="flex items-center gap-1.5 rounded-md border border-[#334155] bg-[#1A212B] px-4 py-2 text-xs font-medium text-white hover:bg-[#242E3C]"
                    >
                      สลับเป็น Proxy Bypass
                    </button>
                  )}
                  {fallbackVideos.length > 1 && onSelectVideo && (
                    <button
                      type="button"
                      onClick={() => {
                        const alt =
                          fallbackVideos.find(
                            (v) => v.id !== video.id && /720|360|480/i.test(v.quality || '')
                          ) || fallbackVideos.find((v) => v.id !== video.id);
                        if (alt) {
                          setErrorMsg(null);
                          onSelectVideo(alt);
                        }
                      }}
                      className="rounded-md border border-[#334155] bg-[#1A212B] px-4 py-2 text-xs font-medium text-white hover:bg-[#242E3C]"
                    >
                      ลองความละเอียดอื่น
                    </button>
                  )}
                  {video.embedUrl && (
                    <button
                      type="button"
                      onClick={() => {
                        setErrorMsg(null);
                        setStreamMode('embed');
                      }}
                      className="rounded-md border border-[#334155] bg-[#1A212B] px-4 py-2 text-xs font-medium text-white hover:bg-[#242E3C]"
                    >
                      สลับเป็นโหมดฝังตัว (Embed)
                    </button>
                  )}
                  {video.canDirectDownload && (
                    <button
                      type="button"
                      onClick={() => onDownload(video)}
                      className="flex items-center gap-1.5 rounded-md border border-[#334155] bg-[#1A212B] px-4 py-2 text-xs font-medium text-white hover:bg-[#242E3C]"
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      ดาวน์โหลดไฟล์
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Authentic JW Player 8 Bottom Gradient Control Bar */}
            <div
              className={`absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/95 via-black/70 to-transparent px-3 pb-2 pt-10 transition-opacity duration-200 sm:px-4 ${
                showControls || !isPlaying || settingsOpen
                  ? 'opacity-100'
                  : 'pointer-events-none opacity-0'
              }`}
            >
              {/* JW8 Edge-to-Edge Hover-Expand Progress Rail */}
              <div
                className="group/rail relative mb-2 flex h-4 items-center"
                onMouseMove={(e) => {
                  if (!Number.isFinite(duration) || duration <= 0) return;
                  const rect = e.currentTarget.getBoundingClientRect();
                  const xPct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                  setHoverTime({ xPct, sec: xPct * duration });
                }}
                onMouseLeave={() => setHoverTime(null)}
              >
                {hoverTime && (
                  <div
                    className="pointer-events-none absolute -top-7 -translate-x-1/2 rounded bg-black/90 px-2 py-0.5 font-mono text-[11px] font-medium text-white shadow ring-1 ring-white/15 tabular-nums"
                    style={{ left: `${hoverTime.xPct * 100}%` }}
                  >
                    {formatSeconds(hoverTime.sec)}
                  </div>
                )}
                <div className="pointer-events-none absolute inset-x-0 h-[3px] rounded-full bg-white/25 transition-all duration-150 group-hover/rail:h-[5px]">
                  <div
                    className="h-full rounded-full bg-white/40"
                    style={{ width: `${bufferPct}%` }}
                  />
                </div>
                <div
                  className="pointer-events-none absolute left-0 h-[3px] rounded-full bg-[#FF0046] transition-all duration-150 group-hover/rail:h-[5px]"
                  style={{ width: `${progressPct}%` }}
                />
                <input
                  type="range"
                  aria-label="ตำแหน่งเวลาวิดีโอ"
                  min={0}
                  max={Number.isFinite(duration) && duration > 0 ? duration : 0}
                  step={0.1}
                  disabled={!Number.isFinite(duration) || duration <= 0}
                  value={
                    Number.isFinite(duration) && duration > 0
                      ? Math.min(currentTime, duration)
                      : 0
                  }
                  onChange={handleScrub}
                  className="jw-range relative z-10 w-full disabled:cursor-not-allowed disabled:opacity-50"
                />
              </div>

              {/* JW8 Control Row */}
              <div className="flex items-center justify-between gap-2 text-white">
                <div className="flex items-center gap-1 sm:gap-1.5">
                  <button
                    type="button"
                    onClick={togglePlay}
                    aria-label={isPlaying ? 'หยุดชั่วคราว' : 'เล่น'}
                    className="flex h-8 w-8 items-center justify-center rounded-md transition-colors hover:bg-white/15"
                  >
                    {isPlaying ? (
                      <Pause className="h-4.5 w-4.5 fill-current" aria-hidden="true" />
                    ) : (
                      <Play className="h-4.5 w-4.5 fill-current" aria-hidden="true" />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => seekBy(-10)}
                    aria-label="ย้อนกลับ 10 วินาที"
                    title="ย้อนกลับ 10 วินาที (J / ←)"
                    className="flex h-8 w-8 items-center justify-center rounded-md transition-colors hover:bg-white/15"
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>

                  <button
                    type="button"
                    onClick={() => seekBy(10)}
                    aria-label="กรอไปข้างหน้า 10 วินาที"
                    title="กรอไปข้างหน้า 10 วินาที (L / →)"
                    className="flex h-8 w-8 items-center justify-center rounded-md transition-colors hover:bg-white/15"
                  >
                    <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={toggleMute}
                      aria-label={isMuted ? 'เปิดเสียง' : 'ปิดเสียง'}
                      title="ปิด/เปิดเสียง (M)"
                      className="flex h-8 w-8 items-center justify-center rounded-md transition-colors hover:bg-white/15"
                    >
                      {isMuted || volume === 0 ? (
                        <VolumeX className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <Volume2 className="h-4 w-4" aria-hidden="true" />
                      )}
                    </button>
                    <input
                      type="range"
                      aria-label="ระดับเสียง"
                      min={0}
                      max={1}
                      step={0.05}
                      value={isMuted ? 0 : volume}
                      onChange={handleVolumeChange}
                      className="jw-range hidden w-16 sm:block"
                      style={{
                        background: `linear-gradient(to right, #FFFFFF ${(isMuted ? 0 : volume) * 100}%, rgba(255,255,255,0.28) ${(isMuted ? 0 : volume) * 100}%)`,
                        height: '3px',
                        borderRadius: '9999px',
                      }}
                    />
                  </div>

                  {isLiveStream ? (
                    <span className="ml-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-white">
                      <span className="h-2 w-2 rounded-full bg-[#FF0046]" aria-hidden="true" />
                      LIVE
                    </span>
                  ) : (
                    <span className="ml-1.5 font-mono text-xs text-white/90 tabular-nums">
                      {formatSeconds(currentTime)}
                      <span className="mx-1 text-white/45">/</span>
                      <span className="text-white/65">
                        {Number.isFinite(duration) ? formatSeconds(duration) : '00:00'}
                      </span>
                    </span>
                  )}
                </div>

                {/* JW8 Right Controls + One-Tap Quality Selector + Settings Gear Popover */}
                <div className="flex items-center gap-1">
                  <div ref={settingsRef} className="relative flex items-center gap-1">
                    {(hlsLevels.length > 0 || (streamQualityOptions.length > 1 && onSelectVideo)) && (
                      <button
                        type="button"
                        onClick={() => {
                          if (settingsOpen && settingsTab === 'quality') {
                            setSettingsOpen(false);
                            setSettingsTab('main');
                          } else {
                            setSettingsOpen(true);
                            setSettingsTab('quality');
                          }
                        }}
                        aria-label="เลือกความละเอียดวิดีโอ"
                        aria-expanded={settingsOpen && settingsTab === 'quality'}
                        title="เลือกความละเอียดวิดีโอ"
                        className={`flex h-7 items-center gap-1 rounded px-2 font-mono text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
                          settingsOpen && settingsTab === 'quality'
                            ? 'bg-[#FF0046] text-white'
                            : 'bg-white/15 text-white hover:bg-white/25'
                        }`}
                      >
                        <span>
                          {hlsLevels.length > 0
                            ? activeQualityLabel
                            : video.quality || `.${video.extension.toUpperCase()}`}
                        </span>
                        <span className="text-[9px] opacity-80" aria-hidden="true">▾</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        setSettingsOpen((prev) => !prev);
                        setSettingsTab('main');
                      }}
                      aria-label="ตั้งค่าเครื่องเล่น JW Player 8"
                      aria-expanded={settingsOpen}
                      title="ตั้งค่าความละเอียด ความเร็ว และโหมดสตรีม"
                      className={`flex h-8 w-8 items-center justify-center rounded-md transition-colors hover:bg-white/15 ${
                        settingsOpen ? 'bg-white/15 text-white' : 'text-white/90'
                      }`}
                    >
                      <Settings
                        className={`h-4 w-4 transition-transform duration-200 ${
                          settingsOpen ? 'rotate-45' : ''
                        }`}
                        aria-hidden="true"
                      />
                    </button>

                    {settingsOpen && (
                      <div
                        role="menu"
                        aria-label="เมนูตั้งค่า JW Player 8"
                        className="absolute bottom-10 right-0 z-30 w-64 max-w-[calc(100vw-2rem)] overflow-hidden rounded-md border border-white/15 bg-[#12161E]/95 text-xs text-white shadow-2xl backdrop-blur-md"
                      >
                        {settingsTab === 'main' && (
                          <div className="divide-y divide-white/10 py-1">
                            <button
                              type="button"
                              onClick={() => setSettingsTab('quality')}
                              className="flex w-full items-center justify-between px-3.5 py-2.5 text-left hover:bg-white/10"
                            >
                              <span className="text-white/80">ความละเอียด</span>
                              <span className="font-mono text-[11px] font-medium text-white">
                                {hlsLevels.length > 0
                                  ? activeQualityLabel
                                  : video.quality || 'ต้นฉบับ'} ›
                              </span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setSettingsTab('speed')}
                              className="flex w-full items-center justify-between px-3.5 py-2.5 text-left hover:bg-white/10"
                            >
                              <span className="text-white/80">ความเร็ว</span>
                              <span className="font-mono text-[11px] font-medium text-white">
                                {playbackRate === 1 ? 'ปกติ (1x)' : `${playbackRate}x`} ›
                              </span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setSettingsTab('mode')}
                              className="flex w-full items-center justify-between px-3.5 py-2.5 text-left hover:bg-white/10"
                            >
                              <span className="text-white/80">โหมดสตรีม</span>
                              <span className="text-[11px] font-medium text-white">
                                {activeModeLabel} ›
                              </span>
                            </button>
                          </div>
                        )}

                        {settingsTab === 'quality' && (
                          <div className="max-h-64 overflow-y-auto py-1">
                            <button
                              type="button"
                              onClick={() => setSettingsTab('main')}
                              className="flex w-full items-center gap-1.5 border-b border-white/10 px-3.5 py-2 text-left text-[11px] font-semibold text-white/80 hover:bg-white/10"
                            >
                              ‹ เลือกความละเอียดวิดีโอ
                            </button>
                            {hlsLevels.length > 0 && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleLevelChange(-1)}
                                  className={`flex w-full items-center justify-between px-3.5 py-2 text-left hover:bg-white/10 ${
                                    selectedLevel === -1 ? 'font-semibold text-[#FF0046]' : ''
                                  }`}
                                >
                                  <span>อัตโนมัติ (Adaptive)</span>
                                  {selectedLevel === -1 && <Check className="h-3.5 w-3.5" />}
                                </button>
                                {hlsLevels.map((lvl) => (
                                  <button
                                    key={lvl.index}
                                    type="button"
                                    onClick={() => handleLevelChange(lvl.index)}
                                    className={`flex w-full items-center justify-between px-3.5 py-2 text-left font-mono hover:bg-white/10 ${
                                      selectedLevel === lvl.index
                                        ? 'font-semibold text-[#FF0046]'
                                        : ''
                                    }`}
                                  >
                                    <span>{lvl.label}</span>
                                    {selectedLevel === lvl.index && (
                                      <Check className="h-3.5 w-3.5" />
                                    )}
                                  </button>
                                ))}
                              </>
                            )}
                            {streamQualityOptions.length > 1 && onSelectVideo && (
                              <div className={hlsLevels.length > 0 ? 'mt-1 border-t border-white/10 pt-1' : ''}>
                                {hlsLevels.length > 0 && (
                                  <div className="px-3.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-white/45">
                                    สตรีมที่ตรวจพบ
                                  </div>
                                )}
                                {streamQualityOptions.map((opt) => {
                                  const isActive = opt.id === video.id;
                                  const label = opt.quality || `.${opt.extension.toUpperCase()}`;
                                  const isOrig = /=dv(?:[?#]|$)/i.test(opt.url);
                                  return (
                                    <button
                                      key={opt.id}
                                      type="button"
                                      onClick={() => handleSelectStreamQuality(opt)}
                                      className={`flex w-full items-center justify-between gap-2 px-3.5 py-2 text-left hover:bg-white/10 ${
                                        isActive ? 'font-semibold text-[#FF0046]' : 'text-white/90'
                                      }`}
                                    >
                                      <span className="flex min-w-0 flex-col">
                                        <span className="truncate font-mono text-[11px]">
                                          {label}
                                        </span>
                                        <span className="truncate text-[10px] text-white/50">
                                          {opt.sizeBytes ? formatBytes(opt.sizeBytes) : opt.extension.toUpperCase()}
                                          {isOrig ? ' · HEVC/ไฟล์ใหญ่' : ''}
                                        </span>
                                      </span>
                                      {isActive && <Check className="h-3.5 w-3.5 shrink-0" />}
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                            {hlsLevels.length === 0 && streamQualityOptions.length <= 1 && (
                              <p className="px-3.5 py-2.5 text-[11px] text-white/60">
                                {video.quality
                                  ? `กำลังเล่นความละเอียด ${video.quality} (พบเพียงความละเอียดเดียว)`
                                  : 'ไฟล์นี้มีความละเอียดเดียวตามต้นฉบับ'}
                              </p>
                            )}
                          </div>
                        )}

                        {settingsTab === 'speed' && (
                          <div className="py-1">
                            <button
                              type="button"
                              onClick={() => setSettingsTab('main')}
                              className="flex w-full items-center gap-1.5 border-b border-white/10 px-3.5 py-2 text-left text-[11px] font-semibold text-white/80 hover:bg-white/10"
                            >
                              ‹ ความเร็วในการเล่น
                            </button>
                            {PLAYBACK_RATES.map((rate) => (
                              <button
                                key={rate}
                                type="button"
                                onClick={() => handleRateChange(rate)}
                                className={`flex w-full items-center justify-between px-3.5 py-2 text-left font-mono hover:bg-white/10 ${
                                  playbackRate === rate ? 'font-semibold text-[#FF0046]' : ''
                                }`}
                              >
                                <span>{rate === 1 ? '1x (ปกติ)' : `${rate}x`}</span>
                                {playbackRate === rate && <Check className="h-3.5 w-3.5" />}
                              </button>
                            ))}
                          </div>
                        )}

                        {settingsTab === 'mode' && (
                          <div className="py-1">
                            <button
                              type="button"
                              onClick={() => setSettingsTab('main')}
                              className="flex w-full items-center gap-1.5 border-b border-white/10 px-3.5 py-2 text-left text-[11px] font-semibold text-white/80 hover:bg-white/10"
                            >
                              ‹ โหมดสตรีม
                            </button>
                            {video.engine !== 'embed' && (
                              <button
                                type="button"
                                onClick={() => {
                                  setStreamMode('direct');
                                  setSettingsTab('main');
                                }}
                                className={`flex w-full items-center justify-between px-3.5 py-2 text-left hover:bg-white/10 ${
                                  streamMode === 'direct' ? 'font-semibold text-[#FF0046]' : ''
                                }`}
                              >
                                <span>เล่นตรง</span>
                                {streamMode === 'direct' && <Check className="h-3.5 w-3.5" />}
                              </button>
                            )}
                            {video.canProxyStream && (
                              <button
                                type="button"
                                onClick={() => {
                                  setStreamMode('proxy');
                                  setSettingsTab('main');
                                }}
                                className={`flex w-full items-center justify-between px-3.5 py-2 text-left hover:bg-white/10 ${
                                  streamMode === 'proxy' ? 'font-semibold text-[#FF0046]' : ''
                                }`}
                              >
                                <span>Proxy Bypass</span>
                                {streamMode === 'proxy' && <Check className="h-3.5 w-3.5" />}
                              </button>
                            )}
                            {video.embedUrl && (
                              <button
                                type="button"
                                onClick={() => {
                                  setStreamMode('embed');
                                  setSettingsTab('main');
                                }}
                                className={`flex w-full items-center justify-between px-3.5 py-2 text-left hover:bg-white/10 ${
                                  streamMode === 'embed' ? 'font-semibold text-[#FF0046]' : ''
                                }`}
                              >
                                <span>Embed Frame</span>
                                {streamMode === 'embed' && <Check className="h-3.5 w-3.5" />}
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={togglePiP}
                    aria-label="แสดงแบบหน้าต่างซ้อน Picture-in-Picture"
                    title="Picture-in-Picture"
                    className="hidden h-8 w-8 items-center justify-center rounded-md transition-colors hover:bg-white/15 sm:flex"
                  >
                    <PictureInPicture2 className="h-4 w-4" aria-hidden="true" />
                  </button>

                  {!isFullscreen && (
                    <button
                      type="button"
                      onClick={() => setIsTheater((prev) => !prev)}
                      aria-label={isTheater ? 'ย่อความสูงเครื่องเล่น' : 'ขยายความสูงเครื่องเล่น'}
                      title={isTheater ? 'ขนาดปกติ' : 'โหมดขยาย (Theater)'}
                      className="hidden h-8 w-8 items-center justify-center rounded-md transition-colors hover:bg-white/15 sm:flex"
                    >
                      {isTheater ? (
                        <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => void toggleFullscreen()}
                    aria-label={isFullscreen ? 'ออกจากเต็มจอ' : 'เต็มจอ'}
                    title="เต็มจอ (F)"
                    className="flex h-8 w-8 items-center justify-center rounded-md transition-colors hover:bg-white/15"
                  >
                    {isFullscreen ? (
                      <Minimize className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <Maximize className="h-4 w-4" aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Auto-fix notice strip (non-overlapping below video stage) */}
      {autoFixNotice && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-start justify-between gap-2.5 border-t border-[#F59E0B]/25 bg-[#1B160C] px-3.5 py-2 text-xs text-[#FDE68A] sm:items-center sm:px-4"
        >
          <div className="flex min-w-0 items-start gap-2 sm:items-center">
            <Wrench
              className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#F59E0B] sm:mt-0"
              aria-hidden="true"
            />
            <span className="leading-relaxed">{autoFixNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => setAutoFixNotice(null)}
            aria-label="ปิดการแจ้งเตือน"
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-[#FDE68A]/75 transition-colors hover:bg-white/10 hover:text-[#FDE68A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F59E0B]"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Inline Footer Toolbar */}
      <div className="flex flex-col gap-3 border-t border-[#1E2530] bg-[#10141B] px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="mr-1 text-[#64748B]">โหมดเล่น:</span>
          {video.engine !== 'embed' && (
            <button
              type="button"
              onClick={() => {
                setAutoFixNotice(null);
                setStreamMode('direct');
              }}
              className={`rounded px-2.5 py-1 font-medium transition-colors whitespace-nowrap shrink-0 ${
                streamMode === 'direct'
                  ? 'bg-[#FF0046] text-white'
                  : 'bg-[#1A212B] text-[#CBD5E1] hover:text-white'
              }`}
            >
              เล่นตรง
            </button>
          )}
          {video.canProxyStream && (
            <button
              type="button"
              onClick={() => setStreamMode('proxy')}
              className={`rounded px-2.5 py-1 font-medium transition-colors whitespace-nowrap shrink-0 ${
                streamMode === 'proxy'
                  ? 'bg-[#FF0046] text-white'
                  : 'bg-[#1A212B] text-[#CBD5E1] hover:text-white'
              }`}
            >
              Proxy Bypass
            </button>
          )}
          {video.embedUrl && (
            <button
              type="button"
              onClick={() => setStreamMode('embed')}
              className={`rounded px-2.5 py-1 font-medium transition-colors whitespace-nowrap shrink-0 ${
                streamMode === 'embed'
                  ? 'bg-[#FF0046] text-white'
                  : 'bg-[#1A212B] text-[#CBD5E1] hover:text-white'
              }`}
            >
              Embed Frame
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleCopyUrl}
            className="flex h-8 items-center gap-1.5 rounded border border-[#2C3747] bg-[#0D1014] px-3 text-xs font-medium text-[#CBD5E1] transition-colors hover:border-[#475569] hover:text-white whitespace-nowrap shrink-0"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-[#22C55E]" aria-hidden="true" />
                คัดลอกแล้ว
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                คัดลอกลิงก์
              </>
            )}
          </button>

          {video.canDirectDownload && (
            <button
              type="button"
              onClick={() => onDownload(video)}
              className="flex h-8 items-center gap-1.5 rounded bg-[#FF0046] px-3.5 text-xs font-semibold text-white transition-colors hover:bg-[#E0003E] whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              ดาวน์โหลด
            </button>
          )}

          <a
            href={video.url}
            target="_blank"
            rel="noopener noreferrer"
            className="flex h-8 items-center gap-1.5 rounded border border-[#2C3747] bg-[#1A212B] px-3 text-xs font-medium text-[#CBD5E1] transition-colors hover:border-[#475569] hover:text-white whitespace-nowrap shrink-0"
          >
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            เปิดต้นทาง
          </a>
        </div>
      </div>
    </div>
  );
};
