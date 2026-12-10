import { describe, expect, it } from 'vitest';
import { BUCKET_CORS_POLICY, feedKey, isR2DevUrl, isValidBucketName, mediaKey, parsePublicBaseUrl, parseS3ApiUrl, publicUrlFor } from './bucketHost';

const ACCOUNT = '0123456789abcdef0123456789abcdef';

describe('parseS3ApiUrl', () => {
  it('reads the address from the bucket Settings page, with or without the bucket', () => {
    expect(parseS3ApiUrl(`https://${ACCOUNT}.r2.cloudflarestorage.com/msp-test-r2-hosting`, false)).toEqual({
      ok: true,
      endpoint: `https://${ACCOUNT}.r2.cloudflarestorage.com`,
      bucket: 'msp-test-r2-hosting',
    });
    expect(parseS3ApiUrl(`  https://${ACCOUNT}.r2.cloudflarestorage.com/  `, false)).toEqual({
      ok: true,
      endpoint: `https://${ACCOUNT}.r2.cloudflarestorage.com`,
      bucket: null,
    });
  });

  it('accepts a jurisdiction endpoint', () => {
    expect(parseS3ApiUrl(`https://${ACCOUNT}.eu.r2.cloudflarestorage.com/b-1`, false)).toMatchObject({ ok: true });
  });

  it('refuses any host that is not R2, http, a port, a query and a deeper path', () => {
    for (const bad of [
      'https://example.com/bucket',
      `https://${ACCOUNT}.r2.cloudflarestorage.com.evil.com/bucket`,
      `https://abc.r2.cloudflarestorage.com/bucket`,
      `http://${ACCOUNT}.r2.cloudflarestorage.com/bucket`,
      `https://${ACCOUNT}.r2.cloudflarestorage.com:8443/bucket`,
      `https://${ACCOUNT}.r2.cloudflarestorage.com/bucket?x=1`,
      `https://${ACCOUNT}.r2.cloudflarestorage.com/bucket/folder`,
      `https://user:pw@${ACCOUNT}.r2.cloudflarestorage.com/bucket`,
      'not a url',
    ]) {
      expect(parseS3ApiUrl(bad, false), bad).toMatchObject({ ok: false });
    }
  });

  it('accepts a local test server only when allowed (development builds)', () => {
    expect(parseS3ApiUrl('http://127.0.0.1:4061/msp-test', false)).toMatchObject({ ok: false });
    expect(parseS3ApiUrl('http://127.0.0.1:4061/msp-test', true)).toEqual({ ok: true, endpoint: 'http://127.0.0.1:4061', bucket: 'msp-test' });
    expect(parseS3ApiUrl('http://192.168.0.5:4061/msp-test', true)).toMatchObject({ ok: false });
  });
});

describe('parsePublicBaseUrl', () => {
  it('adds the trailing slash and marks r2.dev', () => {
    expect(parsePublicBaseUrl('https://pub-abc123.r2.dev', false)).toEqual({ ok: true, baseUrl: 'https://pub-abc123.r2.dev/', isDevUrl: true });
    expect(parsePublicBaseUrl('https://music.example.com', false)).toEqual({ ok: true, baseUrl: 'https://music.example.com/', isDevUrl: false });
    expect(isR2DevUrl('https://pub-abc123.r2.dev/')).toBe(true);
    expect(isR2DevUrl('https://music.example.com/')).toBe(false);
  });

  it('refuses the S3 API address, http and a query', () => {
    expect(parsePublicBaseUrl(`https://${ACCOUNT}.r2.cloudflarestorage.com/b`, false)).toMatchObject({ ok: false });
    expect(parsePublicBaseUrl('http://music.example.com', false)).toMatchObject({ ok: false });
    expect(parsePublicBaseUrl('https://music.example.com/?a=1', false)).toMatchObject({ ok: false });
  });
});

describe('keys and URLs', () => {
  it('puts the feed next to its folder', () => {
    expect(feedKey('my-album')).toBe('my-album.xml');
    expect(mediaKey('my-album', 'song.1234abcd.mp3')).toBe('my-album/song.1234abcd.mp3');
    expect(publicUrlFor({ publicBaseUrl: 'https://pub-x.r2.dev/' }, 'my-album/song.1234abcd.mp3')).toBe('https://pub-x.r2.dev/my-album/song.1234abcd.mp3');
  });

  it('checks bucket names', () => {
    expect(isValidBucketName('msp-test-r2-hosting')).toBe(true);
    expect(isValidBucketName('ab')).toBe(false);
    expect(isValidBucketName('Bad_Name')).toBe(false);
  });
});

describe('BUCKET_CORS_POLICY', () => {
  it('allows the signing headers and exposes the ETag, in one rule for every origin', () => {
    expect(BUCKET_CORS_POLICY).toHaveLength(1);
    const [rule] = BUCKET_CORS_POLICY;
    expect(rule.AllowedOrigins).toEqual(['*']);
    expect(rule.AllowedMethods).toEqual(['GET', 'HEAD', 'PUT']);
    for (const header of ['authorization', 'x-amz-date', 'x-amz-content-sha256', 'content-type', 'cache-control', 'if-match', 'if-none-match', 'range']) {
      expect(rule.AllowedHeaders).toContain(header);
    }
    expect(rule.ExposeHeaders).toContain('ETag');
    expect(rule.AllowedMethods).not.toContain('DELETE');
  });
});
