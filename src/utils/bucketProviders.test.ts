import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parsePublicBaseUrl, parseS3ApiUrl } from './bucketHost';
import { BUCKET_PROVIDERS, providerById } from './bucketProviders';
import type { ProviderId } from './bucketProviders';

const read = (id: ProviderId, input: string) => parseS3ApiUrl(input, providerById(id), false);

describe('the host list', () => {
  it('starts with R2, the one suggested host, and ends with Other', () => {
    expect(BUCKET_PROVIDERS[0].id).toBe('r2');
    expect(BUCKET_PROVIDERS.filter(p => p.suggested).map(p => p.id)).toEqual(['r2']);
    expect(BUCKET_PROVIDERS[BUCKET_PROVIDERS.length - 1].id).toBe('custom');
    expect(new Set(BUCKET_PROVIDERS.map(p => p.id)).size).toBe(BUCKET_PROVIDERS.length);
  });

  it('gives every host its steps, a key for one bucket, a price line and a date', () => {
    for (const p of BUCKET_PROVIDERS) {
      expect(p.setupSteps.length, p.id).toBeGreaterThan(0);
      expect(p.keySteps, p.id).not.toBe('');
      expect(p.cost, p.id).not.toBe('');
      expect(p.checked, p.id).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(p.guide, p.id).toMatch(/^https:\/\//);
      // **bold** markers come in pairs, or rich() would bold the wrong half.
      for (const text of [...p.setupSteps, p.keySteps]) expect(text.split('**').length % 2, `${p.id}: ${text}`).toBe(1);
    }
  });

  it('is the list the people-facing doc names, host by host', () => {
    const doc = readFileSync(new URL('../../docs/hosting/s3-compatible-hosts.md', import.meta.url), 'utf8');
    for (const p of BUCKET_PROVIDERS) expect(doc, p.name).toContain(p.name);
  });
});

describe('each host reads its own S3 addresses, and only those', () => {
  const cases: [ProviderId, string, { endpoint: string; bucket: string | null; region: string | null }][] = [
    ['aws', 'https://s3.us-west-2.amazonaws.com/my-bucket', { endpoint: 'https://s3.us-west-2.amazonaws.com', bucket: 'my-bucket', region: 'us-west-2' }],
    ['aws', 'https://my-bucket.s3.eu-central-1.amazonaws.com', { endpoint: 'https://s3.eu-central-1.amazonaws.com', bucket: 'my-bucket', region: 'eu-central-1' }],
    ['aws', 'https://s3.amazonaws.com/my-bucket', { endpoint: 'https://s3.us-east-1.amazonaws.com', bucket: 'my-bucket', region: 'us-east-1' }],
    ['b2', 'https://s3.us-west-004.backblazeb2.com/my-bucket', { endpoint: 'https://s3.us-west-004.backblazeb2.com', bucket: 'my-bucket', region: 'us-west-004' }],
    ['b2', 'https://my-bucket.s3.us-east-005.backblazeb2.com/', { endpoint: 'https://s3.us-east-005.backblazeb2.com', bucket: 'my-bucket', region: 'us-east-005' }],
    ['spaces', 'https://nyc3.digitaloceanspaces.com/my-bucket', { endpoint: 'https://nyc3.digitaloceanspaces.com', bucket: 'my-bucket', region: 'nyc3' }],
    ['spaces', 'https://my-bucket.sfo3.digitaloceanspaces.com', { endpoint: 'https://sfo3.digitaloceanspaces.com', bucket: 'my-bucket', region: 'sfo3' }],
    ['vultr', 'https://ewr1.vultrobjects.com/my-bucket', { endpoint: 'https://ewr1.vultrobjects.com', bucket: 'my-bucket', region: 'ewr1' }],
    ['scaleway', 'https://s3.fr-par.scw.cloud/my-bucket', { endpoint: 'https://s3.fr-par.scw.cloud', bucket: 'my-bucket', region: 'fr-par' }],
    ['scaleway', 'https://my-bucket.s3.nl-ams.scw.cloud', { endpoint: 'https://s3.nl-ams.scw.cloud', bucket: 'my-bucket', region: 'nl-ams' }],
    ['hetzner', 'https://my-bucket.fsn1.your-objectstorage.com', { endpoint: 'https://fsn1.your-objectstorage.com', bucket: 'my-bucket', region: 'fsn1' }],
    ['hetzner', 'https://hel1.your-objectstorage.com/my-bucket', { endpoint: 'https://hel1.your-objectstorage.com', bucket: 'my-bucket', region: 'hel1' }],
    ['tigris', 'https://my-bucket.t3.storage.dev', { endpoint: 'https://t3.storage.dev', bucket: 'my-bucket', region: 'auto' }],
    ['tigris', 'https://fly.storage.tigris.dev/my-bucket', { endpoint: 'https://fly.storage.tigris.dev', bucket: 'my-bucket', region: 'auto' }],
    ['gcs', 'https://storage.googleapis.com/my-bucket', { endpoint: 'https://storage.googleapis.com', bucket: 'my-bucket', region: 'auto' }],
    ['minio', 'https://minio.example.com:9000/my-bucket', { endpoint: 'https://minio.example.com:9000', bucket: 'my-bucket', region: null }],
  ];
  for (const [id, input, expected] of cases) {
    it(`${id}: ${input}`, () => {
      expect(read(id, input)).toEqual({ ok: true, ...expected });
    });
  }

  it('refuses look-alike hosts, another host\'s address, a port and http', () => {
    const bad: [ProviderId, string][] = [
      ['aws', 'https://s3.us-west-2.amazonaws.com.evil.example/my-bucket'],
      ['aws', 'https://s3.us-west-2.amazonaws.com:8443/my-bucket'],
      ['aws', 'http://s3.us-west-2.amazonaws.com/my-bucket'],
      ['aws', 'https://nyc3.digitaloceanspaces.com/my-bucket'],
      ['b2', 'https://f004.backblazeb2.com/file/my-bucket'],
      ['spaces', 'https://my-bucket.nyc3.cdn.digitaloceanspaces.com'],
      ['scaleway', 'https://s3.fr-par.scw.cloud/my-bucket/folder'],
      ['r2', 'https://s3.us-west-2.amazonaws.com/my-bucket'],
      ['tigris', 'https://my-bucket.t3.tigrisfiles.io'],
      ['gcs', 'https://storage.cloud.google.com/my-bucket'],
      ['hetzner', 'https://my.dotted.bucket.fsn1.your-objectstorage.com'],
      ['minio', 'http://minio.example.com/my-bucket'],
    ];
    for (const [id, input] of bad) expect(read(id, input), `${id}: ${input}`).toMatchObject({ ok: false });
  });

  it('proposes a public address where the host has a fixed one', () => {
    const aws = providerById('aws');
    expect(aws.suggestPublicUrl?.({ endpoint: 'https://s3.us-west-2.amazonaws.com', bucket: 'my-bucket', region: 'us-west-2' })).toBe('https://my-bucket.s3.us-west-2.amazonaws.com/');
    // A bucket name with dots would break the certificate of bucket.s3…, so the path form is proposed.
    expect(aws.suggestPublicUrl?.({ endpoint: 'https://s3.us-west-2.amazonaws.com', bucket: 'music.example.com', region: 'us-west-2' })).toBe('https://s3.us-west-2.amazonaws.com/music.example.com/');
    expect(providerById('spaces').suggestPublicUrl?.({ endpoint: 'https://nyc3.digitaloceanspaces.com', bucket: 'b-1', region: 'nyc3' })).toBe('https://b-1.nyc3.digitaloceanspaces.com/');
  });

  it('uses virtual-hosted addressing where the host requires it, and never with a dotted bucket', () => {
    expect(BUCKET_PROVIDERS.filter(p => p.addressing === 'virtual').map(p => p.id).sort()).toEqual(['hetzner', 'tigris']);
    expect(read('tigris', 'https://t3.storage.dev/my.bucket')).toMatchObject({ ok: false });
  });

  it('asks for the region only on hosts whose address can not tell it', () => {
    expect(BUCKET_PROVIDERS.filter(p => p.defaultRegion === null && !['aws', 'b2', 'spaces', 'hetzner', 'scaleway', 'vultr'].includes(p.id)).map(p => p.id)).toEqual(['minio', 'custom']);
    expect(providerById('minio').regionHint).toBe('us-east-1');
  });

  it('marks the hosts whose files need a public-read ACL', () => {
    expect(BUCKET_PROVIDERS.filter(p => p.publicAcl).map(p => p.id).sort()).toEqual(['scaleway', 'spaces', 'vultr']);
    // AWS buckets have ACLs off by default: an ACL header there is refused.
    expect(providerById('aws').publicAcl).toBe(false);
  });

  it('keeps R2\'s rules for the public address', () => {
    const r2 = providerById('r2');
    expect(parsePublicBaseUrl('https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com/b', r2, false)).toMatchObject({ ok: false });
    expect(parsePublicBaseUrl('https://pub-abc.r2.dev', r2, false)).toMatchObject({ ok: true, isDevUrl: true });
    // On AWS the bucket address is the public address.
    expect(parsePublicBaseUrl('https://my-bucket.s3.us-west-2.amazonaws.com', providerById('aws'), false)).toMatchObject({ ok: true, isDevUrl: false });
  });
});
