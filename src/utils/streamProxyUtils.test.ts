import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MAX_PROXY_CHUNK_BYTES,
  clampRangeHeader,
  isGooglePhotosOriginalUrl,
  resolveProxyMimeType,
} from './streamProxyUtils';

test('clampRangeHeader caps open-ended bytes=0- range to MAX_PROXY_CHUNK_BYTES', () => {
  const res = clampRangeHeader('bytes=0-');
  assert.equal(res.wasClamped, true);
  assert.equal(res.upstreamRange, `bytes=0-${MAX_PROXY_CHUNK_BYTES - 1}`);
});

test('clampRangeHeader caps oversized explicit ranges and keeps small ranges intact', () => {
  const large = clampRangeHeader('bytes=1024-50000000');
  assert.equal(large.wasClamped, true);
  assert.equal(large.upstreamRange, `bytes=1024-${1024 + MAX_PROXY_CHUNK_BYTES - 1}`);

  const small = clampRangeHeader('bytes=0-1023');
  assert.equal(small.wasClamped, false);
  assert.equal(small.upstreamRange, 'bytes=0-1023');
});

test('clampRangeHeader handles empty, suffix, and invalid ranges safely', () => {
  assert.deepEqual(clampRangeHeader(undefined), { wasClamped: false });
  assert.deepEqual(clampRangeHeader('bytes=-1024'), {
    upstreamRange: 'bytes=-1024',
    wasClamped: false,
  });
  assert.deepEqual(clampRangeHeader(`bytes=-${MAX_PROXY_CHUNK_BYTES * 2}`), {
    upstreamRange: `bytes=-${MAX_PROXY_CHUNK_BYTES}`,
    wasClamped: true,
  });
});

test('resolveProxyMimeType infers video mime type when upstream sends octet-stream', () => {
  assert.equal(
    resolveProxyMimeType('application/octet-stream', 'https://cdn.example.com/clip.mp4'),
    'video/mp4'
  );
  assert.equal(
    resolveProxyMimeType('video/mp4; codecs=avc1', 'https://cdn.example.com/file'),
    'video/mp4; codecs=avc1'
  );
  assert.equal(
    resolveProxyMimeType('', 'https://cdn.example.com/movie.webm'),
    'video/webm'
  );
});

test('isGooglePhotosOriginalUrl detects =dv suffix accurately', () => {
  assert.equal(
    isGooglePhotosOriginalUrl('https://lh3.googleusercontent.com/pw/ABC123=dv'),
    true
  );
  assert.equal(
    isGooglePhotosOriginalUrl('https://lh3.googleusercontent.com/pw/ABC123=m37'),
    false
  );
});
