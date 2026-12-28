import React from 'react';
import { FolderUp, Play } from 'lucide-react';

interface HeaderProps {
  onClearAll: () => void;
  onSaveToDrive: () => void;
  hasContent: boolean;
}

export const Header: React.FC<HeaderProps> = ({
  onClearAll,
  onSaveToDrive,
  hasContent,
}) => {
  return (
    <header className="sticky top-0 z-30 border-b border-[#232C38] bg-[#0D1014]/95 backdrop-blur-md">
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-2 px-3 sm:gap-6 sm:px-6">
        <a
          href="#top"
          className="flex min-w-0 items-center gap-2 font-[var(--font-display)] text-base font-bold tracking-tight text-white whitespace-nowrap shrink-0 sm:text-lg"
        >
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded bg-[#FF0046] text-white">
            <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
          </span>
          <span>VidSniff JW8</span>
        </a>

        <nav className="hidden items-center gap-6 text-sm font-medium text-[#94A3B8] md:flex">
          <a
            href="#scanner"
            className="whitespace-nowrap shrink-0 transition-colors hover:text-white focus-visible:outline-none focus-visible:text-white"
          >
            ช่องวางลิงก์
          </a>
          <a
            href="#player-zone"
            className="whitespace-nowrap shrink-0 transition-colors hover:text-white focus-visible:outline-none focus-visible:text-white"
          >
            เครื่องเล่น JW8
          </a>
          <a
            href="#results"
            className="whitespace-nowrap shrink-0 transition-colors hover:text-white focus-visible:outline-none focus-visible:text-white"
          >
            รายการวิดีโอ
          </a>
        </nav>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onSaveToDrive}
            aria-label="บันทึกแอปนี้ไปยัง Google Drive"
            className="flex items-center gap-1.5 rounded-md border border-[#3B82F6]/40 bg-[#132033] px-2.5 py-1.5 text-xs font-medium text-[#93C5FD] transition-colors hover:border-[#60A5FA]/70 hover:bg-[#1A2C46] hover:text-white whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6] sm:px-3"
          >
            <FolderUp className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="hidden sm:inline">บันทึกไป Google Drive</span>
            <span className="sm:hidden">Drive</span>
          </button>

          <button
            type="button"
            onClick={onClearAll}
            disabled={!hasContent}
            className="rounded-md border border-[#2C3747] bg-[#141921] px-2.5 py-1.5 text-xs font-medium text-[#E2E8F0] transition-colors hover:border-[#475569] hover:bg-[#1E2631] disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF0046] sm:px-3.5"
          >
            ล้างรายการ
          </button>
        </div>
      </div>
    </header>
  );
};
