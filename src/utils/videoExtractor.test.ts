import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeInputUrl,
  isBlockedHostname,
  isSafeHttpUrl,
  extractYoutubeId,
  extractGoogleDriveId,
  extractTwitterStatusId,
  isRedditUrl,
  detectKnownPlatformOrDirectVideo,
  extractVideosFromRawHtml,
  getExtensionFromUrl,
  sanitizeFilename,
  rewriteM3u8Playlist,
  formatBytes,
  formatSeconds,
  getQualityBucket,
  inferQualityHint,
  parseHlsMasterVariants,
} from './videoExtractor';

test('normalizeInputUrl auto-fixes missing https scheme and quotes', () => {
  const res = normalizeInputUrl('  "youtube.com/watch?v=dQw4w9WgXcQ"  ');
  assert.equal(res.url, 'https://youtube.com/watch?v=dQw4w9WgXcQ');
  assert.ok(res.fixes.some((f) => f.code === 'TRIM_QUOTES'));
  assert.ok(res.fixes.some((f) => f.code === 'AUTO_HTTPS'));
});

test('normalizeInputUrl rejects empty and unsafe schemes', () => {
  assert.equal(normalizeInputUrl('').url, null);
  assert.equal(normalizeInputUrl('javascript:alert(1)').url, null);
  assert.equal(normalizeInputUrl('file:///etc/passwd').url, null);
});

test('isBlockedHostname and isSafeHttpUrl protect against private/loopback targets', () => {
  assert.equal(isBlockedHostname('localhost'), true);
  assert.equal(isBlockedHostname('127.0.0.1'), true);
  assert.equal(isBlockedHostname('169.254.169.254'), true);
  assert.equal(isBlockedHostname('10.0.0.5'), true);
  assert.equal(isBlockedHostname('192.168.1.10'), true);
  assert.equal(isBlockedHostname('172.16.0.2'), true);
  assert.equal(isBlockedHostname('::1'), true);
  assert.equal(isBlockedHostname('example.com'), false);
  assert.equal(isSafeHttpUrl('https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4'), true);
  assert.equal(isSafeHttpUrl('http://127.0.0.1:3000/api/health'), false);
});

test('extractYoutubeId handles watch, youtu.be, shorts, and embed URLs', () => {
  assert.equal(extractYoutubeId('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(extractYoutubeId('https://youtu.be/dQw4w9WgXcQ?t=10'), 'dQw4w9WgXcQ');
  assert.equal(extractYoutubeId('https://www.youtube.com/shorts/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(extractYoutubeId('https://www.youtube.com/embed/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(extractYoutubeId('https://example.com/page'), null);
});

test('extractGoogleDriveId parses file/d and open?id URLs', () => {
  assert.equal(
    extractGoogleDriveId('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/view?usp=sharing'),
    '1AbCdEfGhIjKlMnOpQrStUvWxYz'
  );
  assert.equal(
    extractGoogleDriveId('https://drive.google.com/open?id=1AbCdEfGhIjKlMnOpQrStUvWxYz'),
    '1AbCdEfGhIjKlMnOpQrStUvWxYz'
  );
});

test('detectKnownPlatformOrDirectVideo recognizes HLS, DASH, FLV, MKV, YouTube, Drive', () => {
  const hls = detectKnownPlatformOrDirectVideo('https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8');
  assert.equal(hls?.engine, 'hls');
  assert.equal(hls?.platform, 'hls');

  const dash = detectKnownPlatformOrDirectVideo('https://cdn.example.com/stream/manifest.mpd');
  assert.equal(dash?.engine, 'dash');

  const flv = detectKnownPlatformOrDirectVideo('https://cdn.example.com/video/clip.flv');
  assert.equal(flv?.engine, 'mpegts');

  const mkv = detectKnownPlatformOrDirectVideo('https://cdn.example.com/movie/film.mkv');
  assert.equal(mkv?.extension, 'mkv');
  assert.equal(mkv?.engine, 'html5');

  const drive = detectKnownPlatformOrDirectVideo('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/view');
  assert.equal(drive?.platform, 'google-drive');
  assert.ok(drive?.embedUrl?.includes('/preview'));
});

test('extractVideosFromRawHtml extracts escaped JW configs, relative srcs, YouTube, Drive, Google Photos', () => {
  const html = `
    <html><head><title>Demo</title></head><body>
      <script>
        var player = { sources: [{"file":"https:\\/\\/cdn.example.com\\/hd\\/movie_1080p.mp4"}] };
        var gphoto = "https://lh3.googleusercontent.com/pw/ABC123def456=m22";
      </script>
      <video src="/media/intro.webm"></video>
      <a href="https://drive.google.com/file/d/1XyZaBcDeFgHiJkLmNoPqRsTuVw/view">Drive</a>
      <iframe src="https://www.youtube.com/embed/aqz-KE-bpKQ"></iframe>
      <script>var hls = "https://stream.example.com/live/master.m3u8?token=abc";</script>
    </body></html>
  `;
  const { videos, fixes } = extractVideosFromRawHtml(html, 'https://site.example.com/watch', 'Demo');
  assert.ok(videos.length >= 5, `expected >=5 videos, got ${videos.length}`);
  assert.ok(videos.some((v) => v.url === 'https://cdn.example.com/hd/movie_1080p.mp4'));
  assert.ok(videos.some((v) => v.url === 'https://site.example.com/media/intro.webm'));
  assert.ok(videos.some((v) => v.platform === 'google-photos'));
  assert.ok(videos.some((v) => v.platform === 'google-drive'));
  assert.ok(videos.some((v) => v.platform === 'youtube'));
  assert.ok(videos.some((v) => v.platform === 'hls'));
  assert.ok(fixes.some((f) => f.code === 'UNESCAPE_JSON'));
  assert.ok(fixes.some((f) => f.code === 'RESOLVE_RELATIVE'));
});

test('rewriteM3u8Playlist proxies segments and key URIs safely', () => {
  const m3u8 = `#EXTM3U
#EXT-X-KEY:METHOD=AES-128,URI="key.bin"
chunk_001.ts
https://cdn.example.com/chunk_002.ts`;
  const rewritten = rewriteM3u8Playlist(m3u8, 'https://cdn.example.com/hls/playlist.m3u8');
  assert.ok(rewritten.includes('/api/stream?url=https%3A%2F%2Fcdn.example.com%2Fhls%2Fkey.bin'));
  assert.ok(rewritten.includes('/api/stream?url=https%3A%2F%2Fcdn.example.com%2Fhls%2Fchunk_001.ts'));
  assert.ok(rewritten.includes('/api/stream?url=https%3A%2F%2Fcdn.example.com%2Fchunk_002.ts'));
});

test('helpers format sizes, durations, extensions, and filenames cleanly', () => {
  assert.equal(getExtensionFromUrl('https://a.com/v/clip.MP4?foo=bar'), 'mp4');
  assert.equal(sanitizeFilename('หนังใหม่: EP 1/2', 'mp4'), 'หนังใหม่_EP_1_2.mp4');
  assert.equal(formatBytes(1048576), '1.00 MB');
  assert.equal(formatSeconds(3665), '1:01:05');
});

test('extractVideosFromRawHtml ignores Google OneGoogle JS/CSS false-positive k=og.qtm URLs', () => {
  const html = `
    <html><head>
      <script src="https://www.gstatic.com/og/_/js/k=og.qtm.en_US.abc/m=q_d"></script>
      <link href="https://www.gstatic.com/og/_/ss/k=og.qtm.def/m=q_d" rel="stylesheet" />
    </head><body>
      <script>var real = "https://cdn.example.com/videos/clip.mp4";</script>
    </body></html>
  `;
  const { videos } = extractVideosFromRawHtml(html, 'https://photos.google.com/share/test');
  assert.equal(videos.length, 1);
  assert.equal(videos[0].url, 'https://cdn.example.com/videos/clip.mp4');
});

test('extractTwitterStatusId and isRedditUrl detect platform API targets', () => {
  assert.equal(extractTwitterStatusId('https://x.com/user/status/1234567890123456789'), '1234567890123456789');
  assert.equal(extractTwitterStatusId('https://twitter.com/nasa/status/987654321098765432'), '987654321098765432');
  assert.equal(extractTwitterStatusId('https://example.com/post/123'), null);
  assert.equal(isRedditUrl('https://www.reddit.com/r/videos/comments/abc123/demo/'), true);
  assert.equal(isRedditUrl('https://redd.it/abc123'), true);
  assert.equal(isRedditUrl('https://example.com/'), false);
});

test('inferQualityHint and getQualityBucket classify 4K, 1080p, 720p, 480p, 360p, and other', () => {
  assert.equal(inferQualityHint('https://cdn.example.com/video_1920x1080.mp4'), '1080p HD');
  assert.equal(inferQualityHint('https://cdn.example.com/clip_480p.mp4'), '480p');
  assert.equal(inferQualityHint('https://cdn.example.com/uhd_2160p.mp4'), '4K UHD');

  const base = detectKnownPlatformOrDirectVideo('https://cdn.example.com/a.mp4')!;
  assert.equal(getQualityBucket({ ...base, quality: '4K UHD' }), '4k');
  assert.equal(getQualityBucket({ ...base, quality: '1080p HD' }), '1080p');
  assert.equal(getQualityBucket({ ...base, quality: '720p HD' }), '720p');
  assert.equal(getQualityBucket({ ...base, quality: '480p' }), '480p');
  assert.equal(getQualityBucket({ ...base, quality: '360p' }), '360p');
  assert.equal(getQualityBucket({ ...base, quality: '288p' }), '360p');
  assert.equal(getQualityBucket({ ...base, quality: '184p' }), '360p');
  assert.equal(getQualityBucket({ ...base, quality: undefined, url: 'https://cdn.example.com/flower.mp4' }), 'other');

  // Regression: Google Photos videoplayback query tokens like "eaua=54KnF9cyMFk" contain "4k"
  const gpUrl = 'https://rr4---sn-ajogu5-5i.googlevideo.com/videoplayback?expire=1798142181&eaua=54KnF9cyMFk&itag=37&sig=abc';
  assert.equal(getQualityBucket({ ...base, title: 'วิดีโอใหม่ · วันจันทร์, 10 ธ.ค. 2561', quality: '1080p HD', url: gpUrl }), '1080p');
  assert.equal(getQualityBucket({ ...base, title: 'วิดีโอใหม่ · วันจันทร์, 10 ธ.ค. 2561', quality: '720p HD', url: gpUrl }), '720p');
  assert.equal(getQualityBucket({ ...base, title: 'วิดีโอใหม่ · วันจันทร์, 10 ธ.ค. 2561', quality: '360p', url: gpUrl }), '360p');
  assert.equal(getQualityBucket({ ...base, title: 'วิดีโอใหม่ · วันจันทร์, 10 ธ.ค. 2561', quality: 'Original', url: gpUrl }), 'other');
});

test('parseHlsMasterVariants extracts sorted resolution variants from master m3u8', () => {
  const master = `#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360
360p/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080
1080p/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=2800000,RESOLUTION=1280x720
https://cdn.example.com/hls/720p.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=1400000,RESOLUTION=854x480
480p/index.m3u8`;
  const variants = parseHlsMasterVariants(master, 'https://cdn.example.com/hls/master.m3u8', 'Demo');
  assert.equal(variants.length, 4);
  assert.equal(variants[0].quality, '1080p HD');
  assert.equal(variants[0].url, 'https://cdn.example.com/hls/1080p/index.m3u8');
  assert.equal(variants[1].quality, '720p HD');
  assert.equal(variants[2].quality, '480p');
  assert.equal(variants[3].quality, '360p');
});
