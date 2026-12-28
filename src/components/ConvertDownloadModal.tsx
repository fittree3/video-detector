import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowRightLeft,
  CheckCircle2,
  Download,
  Loader2,
  X,
} from 'lucide-react';
import type {
  ConvertFormat,
  ConvertQuality,
  DetectedVideo,
} from '../types';
import {
  ALLOWED_CONVERT_FORMATS,
  CONVERT_QUALITY_OPTIONS,
  getFormatMeta,
} from '../utils/convertUtils';
import { formatBytes, sanitizeFilename } from '../utils/videoExtractor';

interface ConvertDownloadModalProps {
  video: DetectedVideo | null;
  onClose: () => void;
  onConfirmDownload: (options: {
    video: DetectedVideo;
    format: ConvertFormat;
    quality: ConvertQuality;
    filename: string;
  }) => Promise<{ ok: boolean; error?: string }>;
}

export const ConvertDownloadModal: React.FC<ConvertDownloadModalProps> = ({
  video,
  onClose,
  onConfirmDownload,
}) => {
  const [selectedFormat, setSelectedFormat] = useState<ConvertFormat>('original');
  const [selectedQuality, setSelectedQuality] = useState<ConvertQuality>('medium');
  const [baseName, setBaseName] = useState('');
  const [isProcessing, setIsProcessing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [doneMsg, setDoneMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!video) return;
    setSelectedFormat('original');
    setSelectedQuality('medium');
    setErrorMsg(null);
    setDoneMsg(null);
    setIsProcessing(false);
    const clean = (video.title || 'video')
      .replace(/\.[^/.]+$/, '')
      .trim()
      .slice(0, 70);
    setBaseName(clean || 'video');
  }, [video]);

  useEffect(() => {
    if (!video) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isProcessing) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [video, isProcessing, onClose]);

  if (!video) return null;

  const sourceExt = (video.extension || 'mp4').toLowerCase();
  const targetExt = selectedFormat === 'original' ? sourceExt : selectedFormat;
  const previewFilename = sanitizeFilename(baseName || 'video', targetExt);
  const isSameAsOriginal = selectedFormat === 'original';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setDoneMsg(null);
    setIsProcessing(true);

    const res = await onConfirmDownload({
      video,
      format: selectedFormat,
      quality: selectedQuality,
      filename: previewFilename,
    });

    setIsProcessing(false);
    if (!res.ok) {
      setErrorMsg(res.error || 'เกิดข้อผิดพลาดระหว่างเตรียมไฟล์ดาวน์โหลด');
      return;
    }

    setDoneMsg(
      isSameAsOriginal
        ? `เริ่มดาวน์โหลดไฟล์ต้นฉบับ "${previewFilename}" แล้ว`
        : `แปลงไฟล์เป็น ${targetExt.toUpperCase()} และเริ่มดาวน์โหลด "${previewFilename}" สำเร็จ`
    );
    window.setTimeout(() => {
      onClose();
    }, 900);
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={`แปลงไฟล์และดาวน์โหลด: ${video.title}`}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !isProcessing) {
          onClose();
        }
      }}
    >
      <div className="jw-popup-enter w-full max-w-lg overflow-hidden rounded-lg border border-[#2C3747] bg-[#12161D] shadow-2xl">
        <div className="flex items-center justify-between gap-3 border-b border-[#232C38] px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-2">
            <ArrowRightLeft className="h-4 w-4 shrink-0 text-[#FF0046]" aria-hidden="true" />
            <h2 className="truncate text-sm font-semibold text-white">
              แปลงไฟล์และดาวน์โหลดวิดีโอ
            </h2>
          </div>
          <button
            type="button"
            disabled={isProcessing}
            onClick={onClose}
            aria-label="ปิดหน้าต่างแปลงไฟล์"
            className="flex h-8 w-8 items-center justify-center rounded-md text-[#94A3B8] transition-colors hover:bg-[#1E2631] hover:text-white disabled:opacity-40"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-5">
          {/* Source info */}
          <div className="rounded-md border border-[#232C38] bg-[#0D1014] px-3.5 py-2.5">
            <p className="truncate text-xs font-medium text-white">{video.title}</p>
            <p className="mt-0.5 text-[11px] text-[#64748B] tabular-nums">
              ไฟล์ต้นฉบับ: <span className="font-mono uppercase text-[#CBD5E1]">.{sourceExt}</span>
              {video.sizeBytes ? ` · ${formatBytes(video.sizeBytes)}` : ''}
            </p>
          </div>

          {/* Filename input */}
          <div>
            <label
              htmlFor="convert-filename-input"
              className="mb-1.5 block text-xs font-medium text-[#CBD5E1]"
            >
              ชื่อไฟล์ปลายทาง
            </label>
            <div className="flex items-center overflow-hidden rounded-md border border-[#2C3747] bg-[#0D1014] focus-within:border-[#FF0046]">
              <input
                id="convert-filename-input"
                type="text"
                value={baseName}
                onChange={(e) => setBaseName(e.target.value)}
                disabled={isProcessing}
                placeholder="ตั้งชื่อไฟล์วิดีโอ"
                className="h-10 flex-1 bg-transparent px-3 text-xs text-white placeholder-[#526072] focus:outline-none disabled:opacity-60"
              />
              <span className="border-l border-[#232C38] bg-[#141921] px-3 py-2.5 font-mono text-xs font-medium uppercase text-[#94A3B8]">
                .{targetExt}
              </span>
            </div>
          </div>

          {/* Format picker */}
          <div>
            <span className="mb-1.5 block text-xs font-medium text-[#CBD5E1]">
              เลือกนามสกุลไฟล์ที่ต้องการ
            </span>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {ALLOWED_CONVERT_FORMATS.map((fmt) => {
                const active = selectedFormat === fmt.id;
                const displayExt = fmt.id === 'original' ? `.${sourceExt}` : `.${fmt.extension}`;
                return (
                  <button
                    key={fmt.id}
                    type="button"
                    disabled={isProcessing}
                    onClick={() => {
                      setSelectedFormat(fmt.id);
                      setErrorMsg(null);
                    }}
                    className={`rounded-md border px-3 py-2.5 text-left transition-colors disabled:opacity-50 ${
                      active
                        ? 'border-[#FF0046] bg-[#FF0046]/15 text-white'
                        : 'border-[#26303D] bg-[#0D1014] text-[#CBD5E1] hover:border-[#475569]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-mono text-xs font-semibold uppercase">
                        {displayExt}
                      </span>
                      {fmt.id === 'original' && (
                        <span className="text-[10px] text-[#94A3B8]">เดิม</span>
                      )}
                    </div>
                    <p className="mt-0.5 line-clamp-1 text-[10px] text-[#94A3B8]">
                      {fmt.id === 'original'
                        ? 'ไม่แปลงไฟล์'
                        : fmt.label.match(/\(([^)]+)\)/)?.[1] || fmt.description}
                    </p>
                  </button>
                );
              })}
            </div>
            <p className="mt-1.5 text-[11px] text-[#64748B]">
              {getFormatMeta(selectedFormat).description}
            </p>
          </div>

          {/* Quality selector when converting */}
          {!isSameAsOriginal && (
            <div>
              <span className="mb-1.5 block text-xs font-medium text-[#CBD5E1]">
                คุณภาพการแปลงไฟล์
              </span>
              <div className="grid grid-cols-3 gap-2">
                {CONVERT_QUALITY_OPTIONS.map((q) => {
                  const active = selectedQuality === q.id;
                  return (
                    <button
                      key={q.id}
                      type="button"
                      disabled={isProcessing}
                      onClick={() => setSelectedQuality(q.id)}
                      className={`rounded-md border px-2.5 py-2 text-center text-xs transition-colors disabled:opacity-50 ${
                        active
                          ? 'border-[#FF0046] bg-[#FF0046]/15 font-medium text-white'
                          : 'border-[#26303D] bg-[#0D1014] text-[#94A3B8] hover:border-[#475569] hover:text-white'
                      }`}
                    >
                      {q.label}
                    </button>
                  );
                })}
              </div>
              <p className="mt-1 text-[11px] text-[#64748B]">
                ระบบแปลงไฟล์จริงด้วย FFmpeg บนเซิร์ฟเวอร์ (รองรับไฟล์ต้นฉบับไม่เกิน 100 MB)
              </p>
            </div>
          )}

          {errorMsg && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-md border border-[#7F1D1D] bg-[#2A1215] px-3 py-2 text-xs text-[#FCA5A5]"
            >
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{errorMsg}</span>
            </div>
          )}

          {doneMsg && (
            <div className="flex items-start gap-2 rounded-md border border-[#14532D] bg-[#0F2418] px-3 py-2 text-xs text-[#86EFAC]">
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{doneMsg}</span>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 border-t border-[#232C38] pt-3.5">
            <button
              type="button"
              disabled={isProcessing}
              onClick={onClose}
              className="h-9 rounded-md border border-[#2C3747] bg-[#141921] px-4 text-xs font-medium text-[#CBD5E1] transition-colors hover:bg-[#1E2631] hover:text-white disabled:opacity-40"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={isProcessing}
              className="flex h-9 items-center gap-1.5 rounded-md bg-[#FF0046] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#E0003E] disabled:cursor-wait disabled:opacity-75 whitespace-nowrap"
            >
              {isProcessing ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  {isSameAsOriginal ? 'กำลังเริ่มดาวน์โหลด...' : `กำลังแปลงเป็น .${targetExt.toUpperCase()}...`}
                </>
              ) : (
                <>
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  {isSameAsOriginal
                    ? 'ดาวน์โหลดไฟล์ต้นฉบับ'
                    : `แปลงเป็น .${targetExt.toUpperCase()} และดาวน์โหลด`}
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
