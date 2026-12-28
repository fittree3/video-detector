import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Info,
  Wrench,
} from 'lucide-react';
import type { AutoFixEvent } from '../types';

interface AutoFixPanelProps {
  fixes: AutoFixEvent[];
  warnings: string[];
  strategyUsed?: string;
  scanDurationMs?: number;
}

export const AutoFixPanel: React.FC<AutoFixPanelProps> = ({
  fixes,
  warnings,
  strategyUsed,
  scanDurationMs,
}) => {
  const [expanded, setExpanded] = useState(true);

  if (fixes.length === 0 && warnings.length === 0) {
    return null;
  }

  const fixedCount = fixes.filter((f) => f.severity === 'fixed').length;

  return (
    <div className="rounded-md border border-[#232C38] bg-[#141921]">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        className="flex w-full items-center justify-between gap-4 px-4 py-3 text-left transition-colors hover:bg-[#19202A]"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <Wrench className="h-4 w-4 shrink-0 text-[#F59E0B]" aria-hidden="true" />
          <span className="truncate text-sm font-medium text-white">
            ระบบตรวจสอบและแก้ไขข้อผิดพลาดอัตโนมัติ
          </span>
          <span className="hidden text-xs text-[#64748B] sm:inline tabular-nums">
            · แก้ไข {fixedCount} รายการ
            {strategyUsed ? ` · ${strategyUsed}` : ''}
            {typeof scanDurationMs === 'number' ? ` · ${scanDurationMs} ms` : ''}
          </span>
        </div>
        {expanded ? (
          <ChevronUp className="h-4 w-4 shrink-0 text-[#64748B]" aria-hidden="true" />
        ) : (
          <ChevronDown className="h-4 w-4 shrink-0 text-[#64748B]" aria-hidden="true" />
        )}
      </button>

      {expanded && (
        <div className="divide-y divide-[#1E2631] border-t border-[#232C38] px-4 py-1">
          {warnings.map((warn, idx) => (
            <div key={`warn-${idx}`} className="flex items-start gap-2.5 py-2.5 text-xs">
              <AlertTriangle
                className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#F59E0B]"
                aria-hidden="true"
              />
              <span className="text-[#FDE68A]">{warn}</span>
            </div>
          ))}
          {fixes.map((fix) => (
            <div key={fix.id} className="flex items-start gap-2.5 py-2.5 text-xs">
              {fix.severity === 'fixed' ? (
                <CheckCircle2
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#22C55E]"
                  aria-hidden="true"
                />
              ) : fix.severity === 'warn' ? (
                <AlertTriangle
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#F59E0B]"
                  aria-hidden="true"
                />
              ) : (
                <Info
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#60A5FA]"
                  aria-hidden="true"
                />
              )}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-medium text-[#E2E8F0]">{fix.title}</span>
                  <span className="font-mono text-[11px] text-[#64748B] tabular-nums">
                    {fix.timestamp}
                  </span>
                </div>
                <p className="mt-0.5 text-[#94A3B8]">{fix.detail}</p>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
