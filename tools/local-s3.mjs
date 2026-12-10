#!/usr/bin/env node
// Set up a LOCAL S3 server for the bucket upload tests (docs/claude/bucket-upload.md):
// make the bucket, put MSP's CORS policy on it (the same one the panel tells
// artists to paste), and make it publicly readable, so http://127.0.0.1:<port>/<bucket>/
// acts as the "public address". It refuses every host but 127.0.0.1 and
// localhost: it is never pointed at a real provider, and it holds no secret.
//
//   docker run -d --name msp-r2-test-s3 --memory 1g --cpus 1 -p 127.0.0.1:4061:7070 \
//     --tmpfs /data:rw,size=512m,mode=1777 versity/versitygw:latest \
//     --access "$S3_KEY_ID" --secret "$S3_SECRET" --region auto posix /data
//   S3_ENDPOINT=http://127.0.0.1:4061 S3_BUCKET=msp-test S3_KEY_ID=… S3_SECRET=… node tools/local-s3.mjs setup
//   … node tools/local-s3.mjs check     # preflight, conditional PUT, public read
//
// The keys are throwaway values you make for the container (`openssl rand -hex 24`).
// Its own minimal SigV4 signer (node:crypto) signs the bucket calls that need a
// query string (?cors, ?policy), which the app's signer never sends.
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { BUCKET_CORS_POLICY } from '../src/utils/bucketHost.ts';

const { S3_ENDPOINT = 'http://127.0.0.1:4061', S3_BUCKET = 'msp-test', S3_KEY_ID, S3_SECRET, S3_REGION = 'auto' } = process.env;
const endpoint = new URL(S3_ENDPOINT);
if (endpoint.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(endpoint.hostname)) {
  console.error('local-s3: S3_ENDPOINT must be http://127.0.0.1:<port> or http://localhost:<port>.');
  process.exit(2);
}
if (!S3_KEY_ID || !S3_SECRET) {
  console.error('local-s3: set S3_KEY_ID and S3_SECRET to the throwaway keys of the local container.');
  process.exit(2);
}

const sha256 = data => createHash('sha256').update(data).digest('hex');
const hmac = (key, data) => createHmac('sha256', key).update(data).digest();

async function s3(method, path, { query = '', body = '', headers = {} } = {}) {
  const amzDate = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const date = amzDate.slice(0, 8);
  const payloadHash = sha256(body);
  const all = { ...headers, host: endpoint.host, 'x-amz-date': amzDate, 'x-amz-content-sha256': payloadHash };
  const names = Object.keys(all).map(n => n.toLowerCase()).sort();
  const lower = Object.fromEntries(Object.entries(all).map(([k, v]) => [k.toLowerCase(), v]));
  const canonical = [method, path, query, names.map(n => `${n}:${String(lower[n]).trim()}\n`).join(''), names.join(';'), payloadHash].join('\n');
  const scope = `${date}/${S3_REGION}/s3/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256(canonical)].join('\n');
  const key = hmac(hmac(hmac(hmac(`AWS4${S3_SECRET}`, date), S3_REGION), 's3'), 'aws4_request');
  const signature = createHmac('sha256', key).update(toSign).digest('hex');
  delete lower.host;
  lower.authorization = `AWS4-HMAC-SHA256 Credential=${S3_KEY_ID}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}`;
  const response = await fetch(`${endpoint.origin}${path}${query ? `?${query}` : ''}`, { method, headers: lower, body: body || undefined });
  return { status: response.status, text: await response.text(), headers: response.headers };
}

function corsXml() {
  const rules = BUCKET_CORS_POLICY.map(rule => [
    '<CORSRule>',
    ...rule.AllowedOrigins.map(o => `<AllowedOrigin>${o}</AllowedOrigin>`),
    ...rule.AllowedMethods.map(m => `<AllowedMethod>${m}</AllowedMethod>`),
    ...rule.AllowedHeaders.map(h => `<AllowedHeader>${h}</AllowedHeader>`),
    ...rule.ExposeHeaders.map(h => `<ExposeHeader>${h}</ExposeHeader>`),
    `<MaxAgeSeconds>${rule.MaxAgeSeconds}</MaxAgeSeconds>`,
    '</CORSRule>',
  ].join('')).join('');
  return `<CORSConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/">${rules}</CORSConfiguration>`;
}

async function setup() {
  // A server started with a region other than us-east-1 (the app signs with R2's
  // "auto") wants that region named when the bucket is made.
  const location = S3_REGION === 'us-east-1' ? '' : `<CreateBucketConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><LocationConstraint>${S3_REGION}</LocationConstraint></CreateBucketConfiguration>`;
  const made = await s3('PUT', `/${S3_BUCKET}`, { body: location });
  console.log(`bucket ${S3_BUCKET}: ${made.status}${made.status >= 300 ? ` ${made.text.slice(0, 200)}` : ''}`);
  const cors = corsXml();
  const md5 = createHash('md5').update(cors).digest('base64');
  const corsResult = await s3('PUT', `/${S3_BUCKET}`, { query: 'cors=', body: cors, headers: { 'content-md5': md5, 'content-type': 'application/xml' } });
  console.log(`cors: ${corsResult.status}${corsResult.status >= 300 ? ` ${corsResult.text.slice(0, 300)}` : ''}`);
  const policy = JSON.stringify({
    Version: '2012-10-17',
    Statement: [{ Effect: 'Allow', Principal: '*', Action: ['s3:GetObject'], Resource: [`arn:aws:s3:::${S3_BUCKET}/*`] }],
  });
  const policyResult = await s3('PUT', `/${S3_BUCKET}`, { query: 'policy=', body: policy, headers: { 'content-type': 'application/json' } });
  console.log(`public read policy: ${policyResult.status}${policyResult.status >= 300 ? ` ${policyResult.text.slice(0, 300)}` : ''}`);
}

async function check() {
  const origin = 'http://127.0.0.1:4062';
  const pre = await fetch(`${endpoint.origin}/${S3_BUCKET}/x.mp3`, {
    method: 'OPTIONS',
    headers: { Origin: origin, 'Access-Control-Request-Method': 'PUT', 'Access-Control-Request-Headers': 'authorization,content-type,x-amz-date,x-amz-content-sha256,cache-control,if-none-match' },
  });
  console.log(`preflight PUT: ${pre.status}, allow-origin=${pre.headers.get('access-control-allow-origin')}, allow-headers=${pre.headers.get('access-control-allow-headers')}`);
  const key = `check-${randomUUID()}.txt`;
  const first = await s3('PUT', `/${S3_BUCKET}/${key}`, { body: 'one', headers: { 'if-none-match': '*', 'content-type': 'text/plain' } });
  const second = await s3('PUT', `/${S3_BUCKET}/${key}`, { body: 'two', headers: { 'if-none-match': '*', 'content-type': 'text/plain' } });
  console.log(`conditional PUT: first ${first.status} etag=${first.headers.get('etag')}, second (If-None-Match: *) ${second.status} (412 = supported)`);
  const wrongMatch = await s3('PUT', `/${S3_BUCKET}/${key}`, { body: 'three', headers: { 'if-match': '"not-the-etag"', 'content-type': 'text/plain' } });
  console.log(`If-Match with a wrong ETag: ${wrongMatch.status} (412 = supported)`);
  const acl = await s3('PUT', `/${S3_BUCKET}/acl-${key}`, { body: 'acl', headers: { 'x-amz-acl': 'public-read', 'content-type': 'text/plain' } });
  console.log(`PUT with x-amz-acl: public-read: ${acl.status}${acl.status >= 300 ? ` ${acl.text.slice(0, 200)}` : ''} (the ACL hosts: Spaces, Scaleway, Vultr)`);
  const pub = await fetch(`${endpoint.origin}/${S3_BUCKET}/${key}`, { headers: { Origin: origin } });
  console.log(`public GET: ${pub.status} "${(await pub.text()).slice(0, 20)}", allow-origin=${pub.headers.get('access-control-allow-origin')}, content-type=${pub.headers.get('content-type')}`);
}

const command = process.argv[2];
if (command === 'setup') await setup();
else if (command === 'check') await check();
else {
  console.error('usage: node tools/local-s3.mjs setup|check');
  process.exit(2);
}
