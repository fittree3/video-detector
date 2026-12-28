import type { ConvertFormat, ConvertQuality } from '../types';

export const ALLOWED_CONVERT_FORMATS: ReadonlyArray<{
  id: ConvertFormat;
  label: string;
  description: string;
  mimeType: string;
  extension: string;
}> = [
  {
    id: 'original',
    label: 'ต้นฉบับ (ไม่แปลง)',
    description: 'ดาวน์โหลดไฟล์เดิมทันที รวดเร็วที่สุด',
    mimeType: 'application/octet-stream',
    extension: '',
  },
  {
    id: 'mp4',
    label: 'MP4 (H.264 / AAC)',
    description: 'รองรับทุกอุปกรณ์ มือถือ และเบราว์เซอร์',
    mimeType: 'video/mp4',
    extension: 'mp4',
  },
  {
    id: 'webm',
    label: 'WebM (VP8 / Opus)',
    description: 'ขนาดกะทัดรัด เหมาะสำหรับใช้งานบนเว็บ',
    mimeType: 'video/webm',
    extension: 'webm',
  },
  {
    id: 'avi',
    label: 'AVI (MPEG-4 / MP3)',
    description: 'เข้ากันได้กับโปรแกรมเล่นวิดีโอคลาสสิกและ Windows',
    mimeType: 'video/x-msvideo',
    extension: 'avi',
  },
  {
    id: 'mov',
    label: 'MOV (QuickTime)',
    description: 'เหมาะสำหรับ macOS, iOS และโปรแกรมตัดต่อ',
    mimeType: 'video/quicktime',
    extension: 'mov',
  },
  {
    id: 'mkv',
    label: 'MKV (Matroska)',
    description: 'ยืดหยุ่นสูง คงคุณภาพภาพและเสียงได้ดี',
    mimeType: 'video/x-matroska',
    extension: 'mkv',
  },
];

export const CONVERT_QUALITY_OPTIONS: ReadonlyArray<{
  id: ConvertQuality;
  label: string;
  hint: string;
}> = [
  { id: 'high', label: 'คุณภาพสูง', hint: 'ภาพคมชัด ไฟล์ใหญ่ขึ้นเล็กน้อย' },
  { id: 'medium', label: 'สมดุล (แนะนำ)', hint: 'คมชัดกำลังดี แปลงเร็ว' },
  { id: 'fast', label: 'แปลงเร็ว / ไฟล์เล็ก', hint: 'ลดขนาดไฟล์ เหมาะส่งต่อไว' },
];

export function isValidConvertFormat(value: unknown): value is Exclude<ConvertFormat, 'original'> {
  return value === 'mp4' || value === 'webm' || value === 'avi' || value === 'mov' || value === 'mkv';
}

export function isValidConvertQuality(value: unknown): value is ConvertQuality {
  return value === 'high' || value === 'medium' || value === 'fast';
}

export function getFormatMeta(format: ConvertFormat) {
  return (
    ALLOWED_CONVERT_FORMATS.find((f) => f.id === format) ||
    ALLOWED_CONVERT_FORMATS[0]
  );
}

/**
 * Formats an ISO timestamp or Date into a full Thai date & time string
 * (e.g., "24 ธ.ค. 2569 09:15:32").
 */
export function formatThaiDateTime(dateInput: Date | string): string {
  const date = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('th-TH', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

/**
 * Builds strict, shell-free ffmpeg argument array for allowlisted formats.
 */
export function buildFfmpegArgs(
  inputPath: string,
  outputPath: string,
  format: Exclude<ConvertFormat, 'original'>,
  quality: ConvertQuality = 'medium'
): string[] {
  const crfH264 = quality === 'high' ? '20' : quality === 'fast' ? '28' : '24';
  const qMpeg4 = quality === 'high' ? '3' : quality === 'fast' ? '8' : '5';
  const webmBitrate = quality === 'high' ? '1500k' : quality === 'fast' ? '500k' : '900k';
  const audioBitrate = quality === 'high' ? '160k' : quality === 'fast' ? '96k' : '128k';

  const base = ['-y', '-hide_banner', '-loglevel', 'error', '-i', inputPath];

  switch (format) {
    case 'mp4':
      return [
        ...base,
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        crfH264,
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-b:a',
        audioBitrate,
        '-movflags',
        '+faststart',
        '-f',
        'mp4',
        outputPath,
      ];
    case 'webm':
      return [
        ...base,
        '-c:v',
        'libvpx',
        '-deadline',
        'realtime',
        '-cpu-used',
        '5',
        '-b:v',
        webmBitrate,
        '-c:a',
        'libopus',
        '-b:a',
        audioBitrate,
        '-f',
        'webm',
        outputPath,
      ];
    case 'avi':
      return [
        ...base,
        '-c:v',
        'mpeg4',
        '-q:v',
        qMpeg4,
        '-c:a',
        'libmp3lame',
        '-b:a',
        audioBitrate,
        '-f',
        'avi',
        outputPath,
      ];
    case 'mov':
      return [
        ...base,
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        crfH264,
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-b:a',
        audioBitrate,
        '-movflags',
        '+faststart',
        '-f',
        'mov',
        outputPath,
      ];
    case 'mkv':
      return [
        ...base,
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        crfH264,
        '-c:a',
        'aac',
        '-b:a',
        audioBitrate,
        '-f',
        'matroska',
        outputPath,
      ];
  }
}
