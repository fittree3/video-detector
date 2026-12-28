import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isValidConvertFormat,
  isValidConvertQuality,
  buildFfmpegArgs,
  formatThaiDateTime,
  getFormatMeta,
} from './convertUtils';

test('isValidConvertFormat and isValidConvertQuality enforce strict allowlists', () => {
  assert.equal(isValidConvertFormat('mp4'), true);
  assert.equal(isValidConvertFormat('webm'), true);
  assert.equal(isValidConvertFormat('avi'), true);
  assert.equal(isValidConvertFormat('mov'), true);
  assert.equal(isValidConvertFormat('mkv'), true);
  assert.equal(isValidConvertFormat('original'), false);
  assert.equal(isValidConvertFormat('exe'), false);
  assert.equal(isValidConvertFormat('mp4; rm -rf /'), false);

  assert.equal(isValidConvertQuality('high'), true);
  assert.equal(isValidConvertQuality('medium'), true);
  assert.equal(isValidConvertQuality('fast'), true);
  assert.equal(isValidConvertQuality('ultra'), false);
});

test('buildFfmpegArgs builds safe argument arrays for mp4, webm, avi, mov, mkv', () => {
  const mp4 = buildFfmpegArgs('/tmp/in.src', '/tmp/out.mp4', 'mp4', 'medium');
  assert.ok(mp4.includes('libx264'));
  assert.ok(mp4.includes('aac'));
  assert.equal(mp4[mp4.length - 1], '/tmp/out.mp4');

  const webm = buildFfmpegArgs('/tmp/in.src', '/tmp/out.webm', 'webm', 'fast');
  assert.ok(webm.includes('libvpx'));
  assert.ok(webm.includes('libopus'));
  assert.equal(webm[webm.length - 1], '/tmp/out.webm');

  const avi = buildFfmpegArgs('/tmp/in.src', '/tmp/out.avi', 'avi', 'high');
  assert.ok(avi.includes('mpeg4'));
  assert.ok(avi.includes('libmp3lame'));
  assert.equal(avi[avi.length - 1], '/tmp/out.avi');

  const mkv = buildFfmpegArgs('/tmp/in.src', '/tmp/out.mkv', 'mkv', 'medium');
  assert.ok(mkv.includes('matroska'));
});

test('formatThaiDateTime outputs full readable date and time', () => {
  const formatted = formatThaiDateTime('2026-12-24T09:15:32.000Z');
  assert.ok(formatted.length > 10);
  assert.ok(formatted.includes('24') || formatted.includes('2026') || formatted.includes('2569'));
});

test('getFormatMeta returns correct mimeType and extension', () => {
  assert.equal(getFormatMeta('webm').mimeType, 'video/webm');
  assert.equal(getFormatMeta('avi').extension, 'avi');
  assert.equal(getFormatMeta('original').extension, '');
});
