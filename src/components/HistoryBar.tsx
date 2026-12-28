import React, { useState } from 'react';
import { Clock, Download, Search, Trash2 } from 'lucide-react';
import type { DownloadHistoryItem, ScanHistoryItem } from '../types';
import { formatThaiDateTime } from '../utils/convertUtils';

interface HistoryBarProps {
  detectionHistory: ScanHistoryItem[];
  downloadHistory: DownloadHistoryItem[];
  onSelectUrl: (url: string) => void;
  onRedownload: (item: DownloadHistoryItem) => void;
  onClearDetectionHistory: () => void;
  onClearDownloadHistory: () => void;
  onClearAllHistory: () => void;
}

export const HistoryBar: React.FC<HistoryBarProps> = ({
  detectionHistory,
  downloadHistory,
  onSelectUrl,
  onRedownload,
  onClearDetectionHistory,
  onClearDownloadHistory,
  onClearAllHistory,
}) => {
  const [activeTab, setActiveTab] = useState<'detect' | 'download'>('detect');

  const totalCount = detectionHistory.length + downloadHistory.length;
  if (totalCount === 0) return null;

  const isDetectTab = activeTab === 'detect';

  return (
    <section id="history" className="mx-auto max-w-6xl px-4 pb-12 sm:px-6">
      <div className="mb-3 flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="ประวัติการใช้งาน">
          <button
            type="button"
            role="tab"
            aria-selected={isDetectTab}
            onClick={() => setActiveTab('detect')}
            className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap tabular-nums ${
              isDetectTab
                ? 'bg-[#FF0046] text-white'
                : 'bg-[#141921] text-[#94A3B8] hover:bg-[#1A212B] hover:text-white'
            }`}
          >
            <Search className="h-3.5 w-3.5" aria-hidden="true" />
            ประวัติการตรวจจับ ({detectionHistory.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={!isDetectTab}
            onClick={() => setActiveTab('download')}
            className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap tabular-nums ${
              !isDetectTab
                ? 'bg-[#FF0046] text-white'
                : 'bg-[#141921] text-[#94A3B8] hover:bg-[#1A212B] hover:text-white'
            }`}
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            ประวัติการดาวน์โหลด ({downloadHistory.length})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
          {isDetectTab && detectionHistory.length > 0 && (
            <button
              type="button"
              onClick={onClearDetectionHistory}
              className="flex items-center gap-1 text-xs text-[#94A3B8] transition-colors hover:text-[#FB7185] whitespace-nowrap"
            >
              <Trash2 className="h-3 w-3" aria-hidden="true" />
              ล้างประวัติตรวจจับ
            </button>
          )}
          {!isDetectTab && downloadHistory.length > 0 && (
            <button
              type="button"
              onClick={onClearDownloadHistory}
              className="flex items-center gap-1 text-xs text-[#94A3B8] transition-colors hover:text-[#FB7185] whitespace-nowrap"
            >
              <Trash2 className="h-3 w-3" aria-hidden="true" />
              ล้างประวัติดาวน์โหลด
            </button>
          )}
          <button
            type="button"
            onClick={onClearAllHistory}
            className="flex items-center gap-1 rounded border border-[#2C3747] bg-[#141921] px-2.5 py-1 text-xs font-medium text-[#CBD5E1] transition-colors hover:border-[#FB7185]/60 hover:text-[#FB7185] whitespace-nowrap"
          >
            <Trash2 className="h-3 w-3" aria-hidden="true" />
            ล้างประวัติทั้งหมด
          </button>
        </div>
      </div>

      {isDetectTab ? (
        detectionHistory.length > 0 ? (
          <div className="divide-y divide-[#1E2631] rounded-md border border-[#232C38] bg-[#11151B]">
            {detectionHistory.map((item) => {
              const fullTimestamp = item.detectedAtIso
                ? formatThaiDateTime(item.detectedAtIso)
                : item.scannedAt;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectUrl(item.url)}
                  className="flex w-full flex-col gap-1.5 px-3.5 py-3 text-left transition-colors hover:bg-[#181E27] sm:flex-row sm:items-center sm:justify-between sm:gap-4"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-medium text-[#E2E8F0]">
                      {item.pageTitle || item.url}
                    </p>
                    <p className="truncate font-mono text-[11px] text-[#64748B]">
                      {item.url}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-1.5 text-[11px] text-[#64748B] tabular-nums">
                    <span className="text-[#CBD5E1]">{item.videoCount} วิดีโอ</span>
                    <span aria-hidden="true">·</span>
                    <span className="flex items-center gap-1 text-[#94A3B8]">
                      <Clock className="h-3 w-3" aria-hidden="true" />
                      {fullTimestamp}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="rounded-md border border-dashed border-[#232C38] bg-[#11151B] px-4 py-6 text-center text-xs text-[#64748B]">
            ยังไม่มีประวัติการตรวจจับวิดีโอ
          </div>
        )
      ) : downloadHistory.length > 0 ? (
        <div className="divide-y divide-[#1E2631] rounded-md border border-[#232C38] bg-[#11151B]">
          {downloadHistory.map((item) => {
            const formatText =
              item.targetFormat === 'original'
                ? `ต้นฉบับ (.${item.sourceExt.toUpperCase()})`
                : `.${item.sourceExt.toUpperCase()} → .${item.targetFormat.toUpperCase()}`;
            return (
              <div
                key={item.id}
                className="flex flex-col gap-2 px-3.5 py-3 transition-colors hover:bg-[#181E27] sm:flex-row sm:items-center sm:justify-between sm:gap-4"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-medium text-[#E2E8F0]">
                    {item.filename}
                  </p>
                  <p className="truncate font-mono text-[11px] text-[#64748B]">
                    {item.url}
                  </p>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-[#64748B] tabular-nums">
                    <span className="text-[#CBD5E1]">{formatText}</span>
                    {item.targetFormat !== 'original' && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>
                          {item.quality === 'high'
                            ? 'คุณภาพสูง'
                            : item.quality === 'fast'
                              ? 'แปลงเร็ว'
                              : 'สมดุล'}
                        </span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span className="flex items-center gap-1 text-[#94A3B8]">
                      <Clock className="h-3 w-3" aria-hidden="true" />
                      {formatThaiDateTime(item.downloadedAtIso) || item.downloadedAt}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onRedownload(item)}
                  className="flex h-8 shrink-0 items-center justify-center gap-1.5 rounded border border-[#2C3747] bg-[#141921] px-3 text-xs font-medium text-[#CBD5E1] transition-colors hover:border-[#FF0046]/60 hover:text-white whitespace-nowrap"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  ดาวน์โหลดอีกครั้ง
                </button>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="rounded-md border border-dashed border-[#232C38] bg-[#11151B] px-4 py-6 text-center text-xs text-[#64748B]">
          ยังไม่มีประวัติการดาวน์โหลดวิดีโอ — เมื่อกดดาวน์โหลดหรือแปลงไฟล์ รายการจะถูกบันทึกที่นี่อัตโนมัติ
        </div>
      )}
    </section>
  );
};
