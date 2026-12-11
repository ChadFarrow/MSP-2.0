import { describe, expect, it } from 'vitest';
import { encodeS3Path, encodeS3Segment, EMPTY_PAYLOAD_SHA256, importS3Secret, sha256HexOfString, signS3Request } from './s3Sign';

// The example keys from AWS's SigV4 documentation ("Examples: Signature
// Calculations in AWS Signature Version 4", Amazon S3 API Reference). They are
// public examples, not credentials.
const EXAMPLE_KEY_ID = 'AKIAIOSFODNN7EXAMPLE';
const EXAMPLE_SECRET = 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY';
const EXAMPLE_DATE = new Date(Date.UTC(2013, 4, 24, 0, 0, 0));

const signatureOf = (authorization: string) => authorization.match(/Signature=([0-9a-f]{64})$/)?.[1];

describe('signS3Request', () => {
  it('matches the AWS "GET Object" example', async () => {
    const headers = await signS3Request(
      {
        method: 'GET',
        host: 'examplebucket.s3.amazonaws.com',
        path: '/test.txt',
        headers: { Range: 'bytes=0-9' },
        payloadHash: EMPTY_PAYLOAD_SHA256,
        region: 'us-east-1',
      },
      { accessKeyId: EXAMPLE_KEY_ID, secretKey: await importS3Secret(EXAMPLE_SECRET) },
      EXAMPLE_DATE
    );
    expect(headers.authorization).toContain('Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request');
    expect(headers.authorization).toContain('SignedHeaders=host;range;x-amz-content-sha256;x-amz-date');
    expect(signatureOf(headers.authorization)).toBe('f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41');
    expect(headers['x-amz-date']).toBe('20130524T000000Z');
    expect(headers).not.toHaveProperty('host');
  });

  it('matches the AWS "PUT Object" example, with a $ in the key', async () => {
    const body = 'Welcome to Amazon S3.';
    const payloadHash = await sha256HexOfString(body);
    expect(payloadHash).toBe('44ce7dd67c959e0d3524ffac1771dfbba87d2b6b4b4e99e42034a8b803f8b072');
    const headers = await signS3Request(
      {
        method: 'PUT',
        host: 'examplebucket.s3.amazonaws.com',
        path: `/${encodeS3Segment('test$file.text')}`,
        headers: { Date: 'Fri, 24 May 2013 00:00:00 GMT', 'x-amz-storage-class': 'REDUCED_REDUNDANCY' },
        payloadHash,
        region: 'us-east-1',
      },
      { accessKeyId: EXAMPLE_KEY_ID, secretKey: await importS3Secret(EXAMPLE_SECRET) },
      EXAMPLE_DATE
    );
    expect(headers.authorization).toContain('SignedHeaders=date;host;x-amz-content-sha256;x-amz-date;x-amz-storage-class');
    expect(signatureOf(headers.authorization)).toBe('98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd');
  });

  it('never puts the secret in a header', async () => {
    const headers = await signS3Request(
      { method: 'HEAD', host: 'x.r2.cloudflarestorage.com', path: '/b/k', payloadHash: EMPTY_PAYLOAD_SHA256, region: 'auto' },
      { accessKeyId: EXAMPLE_KEY_ID, secretKey: await importS3Secret(EXAMPLE_SECRET) }
    );
    expect(JSON.stringify(headers)).not.toContain(EXAMPLE_SECRET);
  });

  it('makes a non-extractable key', async () => {
    const key = await importS3Secret(EXAMPLE_SECRET);
    expect(key.extractable).toBe(false);
    await expect(crypto.subtle.exportKey('raw', key)).rejects.toThrow();
  });
});

describe('encodeS3Path', () => {
  it('encodes each segment and keeps the slashes', () => {
    expect(encodeS3Path('my-bucket', 'my-album/01 song (live)!.mp3')).toBe('/my-bucket/my-album/01%20song%20%28live%29%21.mp3');
  });
});
