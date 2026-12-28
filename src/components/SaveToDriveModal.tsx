import React, { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  FolderUp,
  Loader2,
  LogOut,
  X,
} from 'lucide-react';
import type { DetectedVideo, DownloadHistoryItem, ScanHistoryItem } from '../types';
import {
  clearDriveAccessToken,
  initDriveAuth,
  signInForDrive,
  signOutFromDrive,
} from '../utils/googleAuth';

interface SaveToDriveModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentUrl: string;
  videos: DetectedVideo[];
  detectionHistory: ScanHistoryItem[];
  downloadHistory: DownloadHistoryItem[];
}

interface UploadedDriveFile {
  id: string;
  name: string;
  webViewLink?: string;
}

async function uploadBlobToDrive(
  accessToken: string,
  filename: string,
  mimeType: string,
  blob: Blob,
  folderId?: string
): Promise<UploadedDriveFile> {
  const metadata: Record<string, unknown> = {
    name: filename,
    mimeType,
  };
  if (folderId) {
    metadata.parents = [folderId];
  }

  const form = new FormData();
  form.append(
    'metadata',
    new Blob([JSON.stringify(metadata)], { type: 'application/json; charset=UTF-8' })
  );
  form.append('file', blob, filename);

  const res = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink',
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}` },
      body: form,
    }
  );

  if (res.status === 401) {
    throw new Error('AUTH_EXPIRED');
  }
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const errJson = (await res.json()) as { error?: { message?: string } };
      if (errJson.error?.message) detail = errJson.error.message;
    } catch {
      // ignore parse failure
    }
    throw new Error(`อัปโหลดไม่สำเร็จ: ${detail}`);
  }
  return (await res.json()) as UploadedDriveFile;
}

async function createDriveFolder(accessToken: string, folderName: string): Promise<UploadedDriveFile> {
  const res = await fetch(
    'https://www.googleapis.com/drive/v3/files?fields=id,name,webViewLink',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
      },
      body: JSON.stringify({
        name: folderName,
        mimeType: 'application/vnd.google-apps.folder',
      }),
    }
  );
  if (res.status === 401) {
    throw new Error('AUTH_EXPIRED');
  }
  if (!res.ok) {
    throw new Error(`ไม่สามารถสร้างโฟลเดอร์บน Google Drive ได้ (HTTP ${res.status})`);
  }
  return (await res.json()) as UploadedDriveFile;
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildShortcutHtml(appUrl: string, savedAtIso: string, detectionCount: number): string {
  const safeUrl = escapeHtmlAttr(appUrl);
  const safeDate = escapeHtmlAttr(new Date(savedAtIso).toLocaleString('th-TH'));
  return `<!doctype html>
<html lang="th">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>VidSniff JW8 — ทางลัดเปิดแอป</title>
  <meta http-equiv="refresh" content="3;url=${safeUrl}" />
  <style>
    body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0d1014;color:#f1f5f9;font-family:system-ui,-apple-system,sans-serif;padding:24px}
    .card{max-width:460px;width:100%;background:#12171f;border:1px solid #232c38;border-radius:12px;padding:28px;text-align:center}
    .btn{display:inline-block;margin-top:16px;padding:10px 20px;background:#ff0046;color:#fff;text-decoration:none;border-radius:8px;font-weight:600}
    .meta{font-size:12px;color:#94a3b8;margin-top:12px}
  </style>
</head>
<body>
  <div class="card">
    <h1 style="margin:0 0 8px;font-size:22px">VidSniff JW8</h1>
    <p style="margin:0;color:#cbd5e1;font-size:14px">กำลังเปิดแอปพลิเคชัน VidSniff JW8...</p>
    <a class="btn" href="${safeUrl}">เปิดแอปทันที</a>
    <p class="meta">บันทึกเมื่อ ${safeDate} · ประวัติการตรวจจับ ${detectionCount} รายการ</p>
  </div>
</body>
</html>`;
}

export const SaveToDriveModal: React.FC<SaveToDriveModalProps> = ({
  isOpen,
  onClose,
  currentUrl,
  videos,
  detectionHistory,
  downloadHistory,
}) => {
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [includeSourceZip, setIncludeSourceZip] = useState(true);
  const [includeHistoryJson, setIncludeHistoryJson] = useState(true);
  const [includeShortcutHtml, setIncludeShortcutHtml] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [statusText, setStatusText] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [folderLink, setFolderLink] = useState<string | null>(null);
  const [uploadedFiles, setUploadedFiles] = useState<UploadedDriveFile[]>([]);

  useEffect(() => {
    const unsub = initDriveAuth(
      (signedInUser, accessToken) => {
        setUser(signedInUser);
        setToken(accessToken);
        setIsCheckingAuth(false);
      },
      () => {
        setUser(null);
        setToken(null);
        setIsCheckingAuth(false);
      }
    );
    return unsub;
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSaving) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, isSaving, onClose]);

  if (!isOpen) return null;

  const handleGoogleSignIn = async () => {
    setIsSigningIn(true);
    setErrorMsg(null);
    try {
      const res = await signInForDrive();
      setUser(res.user);
      setToken(res.accessToken);
    } catch {
      setErrorMsg('ยกเลิกการเข้าสู่ระบบหรือเบราว์เซอร์บล็อกหน้าต่างป๊อปอัป กรุณาอนุญาตป๊อปอัปแล้วลองใหม่');
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    await signOutFromDrive();
    setUser(null);
    setToken(null);
    setUploadedFiles([]);
    setFolderLink(null);
    setStatusText(null);
  };

  const handleLocalZipDownload = () => {
    const link = document.createElement('a');
    link.href = '/api/app-backup';
    link.setAttribute('download', `VidSniff-JW8-App-${new Date().toISOString().slice(0, 10)}.zip`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleSaveToDrive = async () => {
    if (!token) {
      setErrorMsg('กรุณาเข้าสู่ระบบ Google ก่อนบันทึกไปยัง Google Drive');
      return;
    }
    if (!includeSourceZip && !includeHistoryJson && !includeShortcutHtml) {
      setErrorMsg('กรุณาเลือกอย่างน้อย 1 รายการที่ต้องการบันทึก');
      return;
    }

    setIsSaving(true);
    setErrorMsg(null);
    setUploadedFiles([]);
    setFolderLink(null);

    const dateStamp = new Date().toISOString().slice(0, 10);
    const saved: UploadedDriveFile[] = [];

    try {
      setStatusText('กำลังสร้างโฟลเดอร์ VidSniff JW8 บน Google Drive...');
      const folder = await createDriveFolder(token, `VidSniff-JW8-Backup-${dateStamp}`);
      if (folder.webViewLink) setFolderLink(folder.webViewLink);

      if (includeSourceZip) {
        setStatusText('กำลังแพ็กไฟล์ซอร์สโค้ดแอป (.zip)...');
        const zipRes = await fetch('/api/app-backup');
        if (!zipRes.ok) {
          throw new Error(`ไม่สามารถสร้างไฟล์สำรองซอร์สโค้ดได้ (HTTP ${zipRes.status})`);
        }
        const zipBlob = await zipRes.blob();
        setStatusText('กำลังอัปโหลดไฟล์ซอร์สโค้ดไปยัง Google Drive...');
        const up = await uploadBlobToDrive(
          token,
          `VidSniff-JW8-Source-${dateStamp}.zip`,
          'application/zip',
          zipBlob,
          folder.id
        );
        saved.push(up);
      }

      if (includeHistoryJson) {
        setStatusText('กำลังอัปโหลดข้อมูลประวัติและลิงก์ (.json)...');
        const payload = {
          app: 'VidSniff JW8',
          savedAt: new Date().toISOString(),
          appUrl: window.location.origin,
          currentUrl,
          detectedVideos: videos,
          detectionHistory,
          downloadHistory,
        };
        const jsonBlob = new Blob([JSON.stringify(payload, null, 2)], {
          type: 'application/json; charset=UTF-8',
        });
        const up = await uploadBlobToDrive(
          token,
          `VidSniff-JW8-History-${dateStamp}.json`,
          'application/json',
          jsonBlob,
          folder.id
        );
        saved.push(up);
      }

      if (includeShortcutHtml) {
        setStatusText('กำลังสร้างทางลัดเปิดแอป (.html)...');
        const htmlText = buildShortcutHtml(
          window.location.origin,
          new Date().toISOString(),
          detectionHistory.length
        );
        const htmlBlob = new Blob([htmlText], { type: 'text/html; charset=UTF-8' });
        const up = await uploadBlobToDrive(
          token,
          `VidSniff-JW8-OpenApp.html`,
          'text/html',
          htmlBlob,
          folder.id
        );
        saved.push(up);
      }

      setUploadedFiles(saved);
      setStatusText(`บันทึกสำเร็จ ${saved.length} ไฟล์ลงใน Google Drive เรียบร้อยแล้ว`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการบันทึกไปยัง Google Drive';
      if (msg === 'AUTH_EXPIRED') {
        clearDriveAccessToken();
        setToken(null);
        setUser(null);
        setErrorMsg('เซสชัน Google Drive หมดอายุ กรุณาเข้าสู่ระบบใหม่อีกครั้ง');
      } else {
        setErrorMsg(msg);
      }
      setStatusText(null);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="drive-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isSaving) onClose();
      }}
    >
      <div className="w-full max-w-lg overflow-hidden rounded-xl border border-[#2C3747] bg-[#12171F] text-[#F1F5F9] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#232C38] bg-[#10141B] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#1A212B] text-[#60A5FA]">
              <FolderUp className="h-4.5 w-4.5" aria-hidden="true" />
            </span>
            <div>
              <h2 id="drive-modal-title" className="text-base font-semibold text-white">
                บันทึกแอปไปยัง Google Drive
              </h2>
              <p className="text-xs text-[#94A3B8]">
                สำรองซอร์สโค้ด ประวัติการตรวจจับ และทางลัดเปิดแอป
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
            aria-label="ปิดหน้าต่างบันทึกไปยัง Google Drive"
            className="flex h-8 w-8 items-center justify-center rounded-md text-[#94A3B8] transition-colors hover:bg-white/10 hover:text-white disabled:opacity-40"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="space-y-4 p-5">
          {isCheckingAuth ? (
            <div className="flex items-center justify-center gap-2 py-8 text-sm text-[#94A3B8]">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              กำลังตรวจสอบสถานะบัญชี Google...
            </div>
          ) : !token || !user ? (
            <div className="space-y-4 rounded-lg border border-[#232C38] bg-[#0D1014] p-5 text-center">
              <p className="text-sm text-[#CBD5E1]">
                เข้าสู่ระบบด้วยบัญชี Google เพื่อให้แอปสร้างโฟลเดอร์และอัปโหลดไฟล์สำรองลงใน{' '}
                <strong className="text-white">Google Drive</strong> ของคุณ
              </p>
              <p className="text-xs text-[#64748B]">
                แอปจะเข้าถึงเฉพาะไฟล์และโฟลเดอร์ที่แอปนี้สร้างขึ้นเท่านั้น
              </p>

              <div className="flex flex-col items-center gap-3 pt-1">
                {/* Official-style Sign in with Google button */}
                <button
                  type="button"
                  onClick={handleGoogleSignIn}
                  disabled={isSigningIn}
                  className="inline-flex h-10 items-center justify-center gap-3 rounded-md border border-[#747775] bg-white px-4 text-sm font-medium text-[#1F1F1F] shadow-sm transition-colors hover:bg-[#F8FAFC] disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {isSigningIn ? (
                    <Loader2 className="h-4 w-4 animate-spin text-[#1F1F1F]" aria-hidden="true" />
                  ) : (
                    <svg
                      version="1.1"
                      xmlns="http://www.w3.org/2000/svg"
                      viewBox="0 0 48 48"
                      className="h-4.5 w-4.5 shrink-0"
                      aria-hidden="true"
                    >
                      <path
                        fill="#EA4335"
                        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                      />
                      <path
                        fill="#4285F4"
                        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                      />
                      <path
                        fill="#34A853"
                        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                      />
                      <path fill="none" d="M0 0h48v48H0z" />
                    </svg>
                  )}
                  <span>Sign in with Google</span>
                </button>

                <button
                  type="button"
                  onClick={handleLocalZipDownload}
                  className="inline-flex items-center gap-1.5 text-xs text-[#94A3B8] underline-offset-2 transition-colors hover:text-white hover:underline"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  หรือดาวน์โหลดไฟล์ซอร์สโค้ด (.zip) ลงเครื่องโดยตรง
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* Connected account row */}
              <div className="flex items-center justify-between gap-3 rounded-lg border border-[#232C38] bg-[#0D1014] px-3.5 py-2.5">
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold text-white">
                    {user.displayName || 'บัญชี Google'}
                  </p>
                  <p className="truncate text-[11px] text-[#94A3B8]">{user.email}</p>
                </div>
                <button
                  type="button"
                  onClick={handleSignOut}
                  disabled={isSaving}
                  className="flex shrink-0 items-center gap-1 rounded border border-[#2C3747] bg-[#141921] px-2.5 py-1 text-[11px] text-[#CBD5E1] hover:text-white disabled:opacity-40"
                >
                  <LogOut className="h-3 w-3" aria-hidden="true" />
                  ออกจากระบบ
                </button>
              </div>

              {/* Backup items selection */}
              <div className="space-y-2">
                <p className="text-xs font-medium text-[#CBD5E1]">เลือกรายการที่จะบันทึก:</p>

                <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-[#232C38] bg-[#0D1014] p-3 hover:border-[#334155]">
                  <input
                    type="checkbox"
                    checked={includeSourceZip}
                    onChange={(e) => setIncludeSourceZip(e.target.checked)}
                    disabled={isSaving}
                    className="mt-0.5 h-4 w-4 accent-[#FF0046]"
                  />
                  <div className="text-xs">
                    <div className="font-medium text-white">ไฟล์ซอร์สโค้ดแอป (.zip)</div>
                    <div className="text-[#94A3B8]">
                      รวมไฟล์โปรเจกต์ VidSniff JW8 (ไม่รวมรหัสผ่าน/คีย์ลับและ node_modules)
                    </div>
                  </div>
                </label>

                <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-[#232C38] bg-[#0D1014] p-3 hover:border-[#334155]">
                  <input
                    type="checkbox"
                    checked={includeHistoryJson}
                    onChange={(e) => setIncludeHistoryJson(e.target.checked)}
                    disabled={isSaving}
                    className="mt-0.5 h-4 w-4 accent-[#FF0046]"
                  />
                  <div className="text-xs">
                    <div className="font-medium text-white">ข้อมูลลิงก์และประวัติ (.json)</div>
                    <div className="text-[#94A3B8]">
                      วิดีโอล่าสุด {videos.length} รายการ · ประวัติตรวจจับ {detectionHistory.length} · ประวัติดาวน์โหลด {downloadHistory.length}
                    </div>
                  </div>
                </label>

                <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-[#232C38] bg-[#0D1014] p-3 hover:border-[#334155]">
                  <input
                    type="checkbox"
                    checked={includeShortcutHtml}
                    onChange={(e) => setIncludeShortcutHtml(e.target.checked)}
                    disabled={isSaving}
                    className="mt-0.5 h-4 w-4 accent-[#FF0046]"
                  />
                  <div className="text-xs">
                    <div className="font-medium text-white">ทางลัดเปิดแอป (.html)</div>
                    <div className="text-[#94A3B8]">
                      ไฟล์เปิดหน้าเว็บ VidSniff JW8 ได้ทันทีจาก Google Drive
                    </div>
                  </div>
                </label>
              </div>
            </>
          )}

          {errorMsg && (
            <div className="rounded-md border border-[#EF4444]/40 bg-[#2A1215] px-3.5 py-2 text-xs text-[#FCA5A5]">
              {errorMsg}
            </div>
          )}

          {statusText && !errorMsg && (
            <div className="flex items-start gap-2 rounded-md border border-[#22C55E]/30 bg-[#0F1F16] px-3.5 py-2.5 text-xs text-[#BBF7D0]">
              {isSaving ? (
                <Loader2 className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin text-[#4ADE80]" />
              ) : (
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#4ADE80]" />
              )}
              <div className="min-w-0 space-y-1.5">
                <p>{statusText}</p>
                {uploadedFiles.length > 0 && (
                  <ul className="space-y-1 text-[11px] text-[#E2E8F0]">
                    {uploadedFiles.map((f) => (
                      <li key={f.id} className="flex items-center gap-1.5 truncate">
                        <span className="truncate">{f.name}</span>
                        {f.webViewLink && (
                          <a
                            href={f.webViewLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex shrink-0 items-center gap-0.5 text-[#60A5FA] hover:underline"
                          >
                            เปิด
                            <ExternalLink className="h-3 w-3" aria-hidden="true" />
                          </a>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
                {folderLink && !isSaving && (
                  <a
                    href={folderLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded bg-[#22C55E]/20 px-2.5 py-1 text-[11px] font-semibold text-[#86EFAC] hover:bg-[#22C55E]/30"
                  >
                    เปิดโฟลเดอร์ใน Google Drive
                    <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  </a>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[#232C38] bg-[#10141B] px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
            className="rounded-md border border-[#2C3747] bg-[#141921] px-4 py-2 text-xs font-medium text-[#E2E8F0] hover:bg-[#1E2631] disabled:opacity-40"
          >
            ปิด
          </button>
          {token && user && (
            <button
              type="button"
              onClick={handleSaveToDrive}
              disabled={isSaving}
              className="flex items-center gap-1.5 rounded-md bg-[#FF0046] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#E0003E] disabled:opacity-60"
            >
              {isSaving ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  กำลังบันทึก...
                </>
              ) : (
                <>
                  <FolderUp className="h-3.5 w-3.5" aria-hidden="true" />
                  บันทึกไปยัง Google Drive
                </>
              )}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
