// The storage hosts the bucket upload knows, as presets of ONE S3-compatible
// connector. A preset only fills in what differs between hosts: how to read the
// S3 address the artist pastes, the signing region, path or virtual-hosted
// addressing, whether files need a public-read ACL, where the public address
// comes from, and the setup steps the panel shows. Everything else (signing,
// uploads, the feed, the key vault) is the same code for every host.
//
// Each preset was checked against the host's own docs (date in `checked`):
// the browser upload needs CORS on the bucket and a public read address.
// docs/hosting/s3-compatible-hosts.md is the list for people, with the hosts
// that failed the check and why.

export type ProviderId = 'r2' | 'aws' | 'b2' | 'spaces' | 'gcs' | 'hetzner' | 'scaleway' | 'tigris' | 'vultr' | 'minio' | 'custom';

export interface ReadEndpoint {
  /** The S3 API origin MSP signs for: "https://host" (no path). */
  endpoint: string;
  /** The bucket, when the pasted address names it. */
  bucket: string | null;
  /** The signing region, when the address tells it. */
  region: string | null;
}

/** How the artist puts the CORS policy on the bucket. */
export type CorsMethod =
  /** Paste MSP's JSON into the host's dashboard (R2, AWS). */
  | 'json'
  /** Run one AWS CLI command with MSP's JSON file (hosts without a CORS editor). */
  | 'cli'
  /** Google Cloud Storage: its own JSON shape, set with gcloud. */
  | 'gcs'
  /** Nothing to set: the host answers CORS for every origin already (the steps say so). */
  | 'none';

export interface BucketProvider {
  id: ProviderId;
  name: string;
  /** Shown first and marked as the suggested choice. */
  suggested?: boolean;
  /** One line: the free part and the price, as the host's pricing page says on `checked`. */
  cost: string;
  /** YYYY-MM-DD: when the facts below were read from the host's docs. */
  checked: string;
  endpointExample: string;
  /** Where the artist finds the S3 address. */
  endpointWhere: string;
  /** Read a pasted S3 address (path or virtual-hosted). null: not one of this host's addresses. */
  readEndpoint: (url: URL) => ReadEndpoint | null;
  /** The region to sign with when the address does not tell it; null asks the artist. */
  defaultRegion: string | null;
  /** When the artist is asked: the value the field starts with. */
  regionHint?: string;
  addressing: 'path' | 'virtual';
  /** Files become public one by one, with `x-amz-acl: public-read` on each upload. */
  publicAcl: boolean;
  publicExample: string;
  publicWhere: string;
  /** The public address MSP can propose from the S3 address, when the host has a fixed pattern. */
  suggestPublicUrl?: (target: { endpoint: string; bucket: string; region: string }) => string | null;
  /** Hosts that are never a public address: they need a key to read. */
  notPublicHost?: RegExp;
  /** A public host fine for a test but not for a release, and why. */
  testOnlyHost?: { host: RegExp; why: string };
  cors: CorsMethod;
  /** Setup steps before connecting, plain text; **word** is bold. */
  setupSteps: string[];
  /** How to make a key for this one bucket. */
  keySteps: string;
  /** Connect form, part 1: one line on where both addresses are. Plain text; **word** is bold. */
  addressesWhere?: string;
  /** Connect form, part 2: one line on where the two key values are. Plain text; **word** is bold. */
  keyWhere?: string;
  /** The host's own page for the details. */
  guide: string;
  /** A limit the artist should know before choosing it. */
  caveat?: string;
}

// In a virtual-hosted address the bucket is a host label: no dots (a dotted
// name breaks the host's TLS certificate, and would let "<bucket>.<region>.cdn"
// pass as "<bucket.region>.cdn").
const VIRTUAL_BUCKET_NAME = '[a-z0-9][a-z0-9-]{1,61}[a-z0-9]';
const BUCKET_FROM_PATH = /^\/([^/]+)\/?$/;

/** The bucket named in a path-style address ("/bucket" or "/bucket/"), or null for "/". */
function bucketFromPath(url: URL): string | null | undefined {
  if (url.pathname === '/' || url.pathname === '') return null;
  const match = url.pathname.match(BUCKET_FROM_PATH);
  return match ? match[1] : undefined;
}

/**
 * Build a readEndpoint for a host whose S3 addresses look like
 * `<api host>` (path style) or `<bucket>.<api host>` (virtual-hosted style).
 * `apiHost` matches the API host alone; its first group, if any, is the region.
 */
function hostPattern(apiHost: string, regionOf?: (match: RegExpMatchArray) => string | null): (url: URL) => ReadEndpoint | null {
  const plain = new RegExp(`^${apiHost}$`);
  const virtual = new RegExp(`^(${VIRTUAL_BUCKET_NAME})\\.(${apiHost})$`);
  return url => {
    const v = url.hostname.match(virtual);
    if (v && (url.pathname === '/' || url.pathname === '')) {
      const apiMatch = v[2].match(plain);
      if (apiMatch) return { endpoint: `https://${v[2]}`, bucket: v[1], region: regionOf ? regionOf(apiMatch) : null };
    }
    const p = url.hostname.match(plain);
    if (!p) return null;
    const bucket = bucketFromPath(url);
    if (bucket === undefined) return null;
    return { endpoint: `https://${url.hostname}`, bucket, region: regionOf ? regionOf(p) : null };
  };
}

export const R2_PROVIDER: BucketProvider = {
  id: 'r2',
  name: 'Cloudflare R2',
  suggested: true,
  cost: '10 GB storage free each month; no charge for listeners\' downloads (egress), ever.',
  checked: '2026-12-10',
  endpointExample: 'https://<account id>.r2.cloudflarestorage.com/<bucket>',
  endpointWhere: 'In Cloudflare: your bucket → Settings → S3 API.',
  addressesWhere: 'Both are on your bucket\'s **Settings** page in Cloudflare: **S3 API** and **Public Development URL** (or your custom domain).',
  keyWhere: 'The two values Cloudflare showed when you made the token (**R2 → Overview → API Tokens: Manage**). It shows the secret only once: if you lost it, make a new token.',
  readEndpoint: url => {
    if (!/^[0-9a-f]{32}(?:\.(?:eu|fedramp|us))?\.r2\.cloudflarestorage\.com$/.test(url.hostname)) return null;
    const bucket = bucketFromPath(url);
    if (bucket === undefined) return null;
    return { endpoint: `https://${url.hostname}`, bucket, region: 'auto' };
  },
  defaultRegion: 'auto',
  addressing: 'path',
  publicAcl: false,
  publicExample: 'https://pub-….r2.dev or https://music.example.com',
  publicWhere: 'The Public Development URL (r2.dev) for a test, or your custom domain for a release.',
  notPublicHost: /\.r2\.cloudflarestorage\.com$/,
  testOnlyHost: {
    host: /\.r2\.dev$/,
    why: 'An r2.dev address is for tests: Cloudflare limits its speed, and apps keep the first address they see. Connect a custom domain to the bucket before you send the feed to Podcast Index.',
  },
  cors: 'json',
  setupSteps: [
    'In Cloudflare, open **R2**, make a bucket, and turn on its public address: **Settings → Public Development URL** for a test, or **Custom Domains** for a release.',
    'In the bucket\'s **Settings → CORS Policy**, select **Add CORS policy** (or Edit), open the **JSON** tab, and replace what is there with the policy below.',
  ],
  keySteps:
    'Make a key for this bucket only: **R2 → Overview → API Tokens: Manage → Create Account API token**. Permission **Object Read & Write**, and under the bucket choice select only this bucket. Copy the **Access Key ID** and the **Secret Access Key**: Cloudflare shows the secret once.',
  guide: 'https://github.com/ChadFarrow/MSP-2.0/blob/master/docs/hosting/cloudflare-r2.md',
};

export const AWS_PROVIDER: BucketProvider = {
  id: 'aws',
  name: 'Amazon S3',
  cost: 'No lasting free storage (about $0.023 per GB a month); 100 GB of downloads free each month, then about $0.09 per GB.',
  checked: '2026-12-10',
  endpointExample: 'https://s3.<region>.amazonaws.com/<bucket>',
  endpointWhere: 'The bucket\'s region is on its Properties tab. Paste https://s3.<region>.amazonaws.com/<bucket>, or the bucket address https://<bucket>.s3.<region>.amazonaws.com.',
  readEndpoint: url => {
    if (url.hostname === 's3.amazonaws.com') {
      const bucket = bucketFromPath(url);
      return bucket === undefined ? null : { endpoint: 'https://s3.us-east-1.amazonaws.com', bucket, region: 'us-east-1' };
    }
    return hostPattern('s3\\.([a-z0-9-]+)\\.amazonaws\\.com', m => m[1])(url);
  },
  defaultRegion: null,
  addressing: 'path',
  publicAcl: false,
  publicExample: 'https://<bucket>.s3.<region>.amazonaws.com/',
  publicWhere: 'The bucket address (or a CloudFront domain in front of it).',
  suggestPublicUrl: ({ bucket, region }) =>
    bucket.includes('.') ? `https://s3.${region}.amazonaws.com/${bucket}/` : `https://${bucket}.s3.${region}.amazonaws.com/`,
  cors: 'json',
  setupSteps: [
    'In the S3 console, make a bucket. On its **Permissions** tab, edit **Block public access** and clear **Block all public access**. Then edit **Bucket policy** and allow **s3:GetObject** for everyone (Principal "*") on **arn:aws:s3:::<bucket>/***. New buckets have ACLs off; MSP sends none.',
    'On the same **Permissions** tab, edit **Cross-origin resource sharing (CORS)** and replace what is there with the policy below.',
  ],
  keySteps:
    'Make a key for this bucket only: **IAM → Users → Create user**, then **Add permissions → Create inline policy** that allows **s3:PutObject** and **s3:GetObject** on **arn:aws:s3:::<bucket>/*** and nothing else. Then **Security credentials → Create access key**. AWS shows the secret once.',
  guide: 'https://docs.aws.amazon.com/AmazonS3/latest/userguide/ManageCorsUsing.html',
};

export const B2_PROVIDER: BucketProvider = {
  id: 'b2',
  name: 'Backblaze B2',
  cost: '10 GB storage free; then $6.95 per TB a month. Downloads free up to 3 times what you store, then $0.01 per GB.',
  checked: '2026-12-10',
  endpointExample: 'https://s3.<region>.backblazeb2.com/<bucket>',
  endpointWhere: 'In Backblaze: Buckets → your bucket → Endpoint. Add the bucket name after it.',
  readEndpoint: hostPattern('s3\\.([a-z0-9-]+)\\.backblazeb2\\.com', m => m[1]),
  defaultRegion: null,
  addressing: 'path',
  publicAcl: false,
  publicExample: 'https://<bucket>.s3.<region>.backblazeb2.com/',
  publicWhere: 'The S3 address of a Public bucket works as its public address. (The f00….backblazeb2.com/file/ address needs a second, B2-native CORS rule; use the S3 one.)',
  suggestPublicUrl: ({ bucket, region }) => `https://${bucket}.s3.${region}.backblazeb2.com/`,
  cors: 'cli',
  setupSteps: [
    'Make a bucket and set **Files in Bucket are** to **Public**. Backblaze asks for a verified email and a payment record (or a small fee) before the first public bucket.',
    'Put the CORS policy on the bucket. A key limited to one bucket can not change bucket settings, so run this once with a key for **All** buckets, then delete that key.',
  ],
  keySteps:
    'Make a key for this bucket only: **Application Keys → Add a New Application Key**, **Allow access to Bucket(s)**: this bucket, **Type of Access: Read and Write**. Copy the **keyID** (the Access Key ID) and the **applicationKey** (the secret): Backblaze shows it once.',
  guide: 'https://www.backblaze.com/docs/cloud-storage-enable-cors-with-the-s3-compatible-api',
  caveat: 'The first public bucket needs a payment record.',
};

export const SPACES_PROVIDER: BucketProvider = {
  id: 'spaces',
  name: 'DigitalOcean Spaces',
  cost: 'No free tier: $5 a month for 250 GiB and 1 TiB of downloads, then $0.02 per GiB stored and $0.01 per GiB sent.',
  checked: '2026-12-10',
  endpointExample: 'https://<region>.digitaloceanspaces.com/<bucket>',
  endpointWhere: 'In DigitalOcean: Spaces Object Storage → your bucket → Settings → Endpoint, such as https://nyc3.digitaloceanspaces.com. Add the bucket name after it.',
  readEndpoint: hostPattern('([a-z0-9]+)\\.digitaloceanspaces\\.com', m => m[1]),
  defaultRegion: null,
  addressing: 'path',
  publicAcl: true,
  publicExample: 'https://<bucket>.<region>.digitaloceanspaces.com/',
  publicWhere: 'The bucket\'s Origin Endpoint, or its CDN endpoint (<bucket>.<region>.cdn.digitaloceanspaces.com). MSP makes each file it uploads public.',
  suggestPublicUrl: ({ bucket, region }) => `https://${bucket}.${region}.digitaloceanspaces.com/`,
  cors: 'cli',
  setupSteps: [
    'Make a Spaces bucket. Files start private; MSP marks each file it uploads as public, so nothing else is needed for reading.',
    'Put the CORS policy on the bucket. The CORS form in the control panel can not expose the ETag header, so use the command below, once, with a **Full access** key (you can delete that key after).',
  ],
  keySteps:
    'Make a key for this bucket only: **Spaces Object Storage → Access Keys → Create Access Key → Limited access**, select this bucket with **Read/Write/Delete**. DigitalOcean shows the secret once.',
  guide: 'https://docs.digitalocean.com/products/spaces/how-to/configure-cors/',
};

export const VULTR_PROVIDER: BucketProvider = {
  id: 'vultr',
  name: 'Vultr Object Storage',
  cost: 'No free tier: from $18 a month for 1,000 GB and 1 TB of downloads.',
  checked: '2026-12-10',
  endpointExample: 'https://<region>.vultrobjects.com/<bucket>',
  endpointWhere: 'In Vultr: Object Storage → your subscription → Hostname, such as ewr1.vultrobjects.com. Add the bucket name after it.',
  readEndpoint: hostPattern('([a-z0-9]+)\\.vultrobjects\\.com', m => m[1]),
  defaultRegion: null,
  addressing: 'path',
  publicAcl: true,
  publicExample: 'https://<bucket>.<region>.vultrobjects.com/',
  publicWhere: 'The bucket\'s own address. MSP makes each file it uploads public.',
  suggestPublicUrl: ({ bucket, region }) => `https://${bucket}.${region}.vultrobjects.com/`,
  cors: 'cli',
  setupSteps: [
    'Make a bucket in your Object Storage subscription. MSP marks each file it uploads as public.',
    'Put the CORS policy on the bucket with the command below.',
  ],
  keySteps:
    'Vultr keys reach every bucket in the subscription, not one bucket. Use a subscription that holds only your music, and copy its **Access Key** and **Secret Key**.',
  guide: 'https://docs.vultr.com/products/storage/object-storage/advanced/cors',
  caveat: 'A key reaches every bucket of the subscription, and Vultr may compress downloads, which can make a file\'s size look wrong to apps.',
};

export const SCALEWAY_PROVIDER: BucketProvider = {
  id: 'scaleway',
  name: 'Scaleway Object Storage',
  cost: 'New accounts: 750 GB free for 90 days; 75 GB of downloads free each month; then about €0.016 per GB a month and €0.01 per GB sent.',
  checked: '2026-12-10',
  endpointExample: 'https://s3.<region>.scw.cloud/<bucket>',
  endpointWhere: 'The region is fr-par, nl-ams, pl-waw or it-mil: paste https://s3.<region>.scw.cloud/<bucket>.',
  readEndpoint: hostPattern('s3\\.([a-z]+-[a-z]+)\\.scw\\.cloud', m => m[1]),
  defaultRegion: null,
  addressing: 'path',
  publicAcl: true,
  publicExample: 'https://<bucket>.s3.<region>.scw.cloud/',
  publicWhere: 'The bucket\'s own address. Files are private even in a public bucket; MSP makes each file it uploads public.',
  suggestPublicUrl: ({ bucket, region }) => `https://${bucket}.s3.${region}.scw.cloud/`,
  cors: 'cli',
  setupSteps: [
    'Make a bucket. MSP marks each file it uploads as public, so nothing else is needed for reading.',
    'Put the CORS policy on the bucket with the command below. Without it, the browser gets no answer.',
  ],
  keySteps:
    'Keys reach every bucket of a Scaleway Project, so make a **Project** that holds only this bucket. In it: **IAM → Applications → Create application**, give it a policy with **ObjectStorageObjectsRead** and **ObjectStorageObjectsWrite**, then **API keys → Generate API key** for it.',
  guide: 'https://www.scaleway.com/en/docs/object-storage/access-control/cors/',
  caveat: 'A key reaches every bucket of a Project.',
};

export const HETZNER_PROVIDER: BucketProvider = {
  id: 'hetzner',
  name: 'Hetzner Object Storage',
  cost: 'No free tier: €6.49 a month includes 1 TB of storage and 1 TB of downloads.',
  checked: '2026-12-10',
  endpointExample: 'https://<bucket>.<location>.your-objectstorage.com',
  endpointWhere: 'The location is fsn1, nbg1 or hel1. Paste the bucket address, or https://<location>.your-objectstorage.com/<bucket>.',
  readEndpoint: hostPattern('([a-z]+[0-9]+)\\.your-objectstorage\\.com', m => m[1]),
  defaultRegion: null,
  // Hetzner's guides address objects as <bucket>.<location>.your-objectstorage.com.
  addressing: 'virtual',
  publicAcl: false,
  publicExample: 'https://<bucket>.<location>.your-objectstorage.com/',
  publicWhere: 'The bucket\'s own address, once the bucket is public.',
  suggestPublicUrl: ({ bucket, region }) => `https://${bucket}.${region}.your-objectstorage.com/`,
  cors: 'cli',
  setupSteps: [
    'Make a bucket, then **Actions → Reset Bucket visibility → Public**, so anyone can read its files.',
    'Put the CORS policy on the bucket with the command below (the Console has no CORS screen). A change can take up to 15 minutes.',
  ],
  keySteps:
    'Keys reach every bucket of a Hetzner project, so make a **project** for your music: **Security → S3 credentials → Generate credentials** there. Hetzner shows the secret once.',
  guide: 'https://docs.hetzner.com/storage/object-storage/howto-protect-objects/cors/',
  caveat: 'A key reaches every bucket of a project.',
};

export const TIGRIS_PROVIDER: BucketProvider = {
  id: 'tigris',
  name: 'Tigris',
  cost: '5 GB storage free; then $0.02 per GB a month. Downloads (egress) are free.',
  checked: '2026-12-10',
  endpointExample: 'https://<bucket>.t3.storage.dev',
  endpointWhere: 'Paste https://<bucket>.t3.storage.dev, or https://t3.storage.dev/<bucket>.',
  readEndpoint: url => {
    const read = hostPattern('(?:t3\\.storage\\.dev|fly\\.storage\\.tigris\\.dev)')(url);
    return read ? { ...read, region: 'auto' } : null;
  },
  defaultRegion: 'auto',
  // Buckets made since 2025-02-19 refuse path-style requests.
  addressing: 'virtual',
  publicAcl: false,
  publicExample: 'https://<bucket>.t3.tigrisfiles.io/',
  publicWhere: 'The bucket\'s public address. If the test can not read it, try https://<bucket>.t3.storage.dev/ instead.',
  suggestPublicUrl: ({ bucket }) => `https://${bucket}.t3.tigrisfiles.io/`,
  cors: 'cli',
  setupSteps: [
    'Make a **public** bucket (Public access on, or **--acl public-read**), as a **Single-region** or **Multi-region** bucket: on Global buckets a safe replace can see old state. New organizations confirm a payment method before public buckets work.',
    'Put the CORS policy on the bucket: in the dashboard\'s CORS settings, or with the command below.',
  ],
  keySteps:
    'Make a key for this bucket only: **Access Keys → Create New Access Key**, **ReadWrite** for this bucket, and turn off **Default allowed operations**. Tigris shows the secret once.',
  guide: 'https://www.tigrisdata.com/docs/buckets/cors/',
  caveat: 'Public buckets need a confirmed payment method.',
};

export const GCS_PROVIDER: BucketProvider = {
  id: 'gcs',
  name: 'Google Cloud Storage',
  cost: '5 GB-months free in us-east1, us-west1 or us-central1, and 100 GB of downloads a month; then the standard Google Cloud prices.',
  checked: '2026-12-10',
  endpointExample: 'https://storage.googleapis.com/<bucket>',
  endpointWhere: 'Paste https://storage.googleapis.com/<bucket>. MSP uses Google\'s S3-compatible (interoperability) access.',
  readEndpoint: url => {
    const read = hostPattern('storage\\.googleapis\\.com')(url);
    return read ? { ...read, region: 'auto' } : null;
  },
  defaultRegion: 'auto',
  addressing: 'path',
  publicAcl: false,
  publicExample: 'https://storage.googleapis.com/<bucket>/',
  publicWhere: 'The bucket\'s storage.googleapis.com address, once it is public.',
  suggestPublicUrl: ({ bucket }) => `https://storage.googleapis.com/${bucket}/`,
  cors: 'gcs',
  setupSteps: [
    'Make a bucket with **Public access prevention** off. On its **Permissions** tab, **Grant access** to **allUsers** with the role **Storage Object Viewer**.',
    'Put the CORS policy on the bucket. Google uses its own format: save the file below and run the command.',
  ],
  keySteps:
    'Make a **service account** with no project roles, and on the bucket\'s **Permissions** tab give it **Storage Object User**. Then **Cloud Storage → Settings → Interoperability → Create a key for a service account**. Google shows the secret once.',
  guide: 'https://docs.cloud.google.com/storage/docs/using-cors',
  caveat: 'Google does not do a safe replace on S3-style writes, so MSP reads the feed before each update.',
};

export const MINIO_PROVIDER: BucketProvider = {
  id: 'minio',
  name: 'MinIO (self-hosted)',
  cost: 'Your own server.',
  checked: '2026-12-10',
  endpointExample: 'https://minio.example.com/<bucket>',
  endpointWhere: 'Your MinIO server\'s S3 address (often port 9000), with the bucket name after it. It must be https.',
  readEndpoint: url => {
    const bucket = bucketFromPath(url);
    return bucket === undefined ? null : { endpoint: url.origin, bucket, region: null };
  },
  defaultRegion: null,
  regionHint: 'us-east-1',
  addressing: 'path',
  publicAcl: false,
  publicExample: 'https://minio.example.com/<bucket>/',
  publicWhere: 'The same address as the S3 one, with the bucket, once anonymous download is on.',
  suggestPublicUrl: ({ endpoint, bucket }) => `${endpoint}/${bucket}/`,
  cors: 'none',
  setupSteps: [
    'Turn on anonymous reads for the bucket: **mc anonymous set download <alias>/<bucket>**.',
    'CORS: the community MinIO server answers every origin by default (**MINIO_API_CORS_ALLOW_ORIGIN**, default "*"), and has no per-bucket CORS. If you changed that setting, allow MSP\'s origin again. On AIStor, put the policy on the bucket with **mc cors set** or the AWS CLI command for "Other S3-compatible storage".',
  ],
  keySteps:
    'Make a user or service account with a policy for this bucket only (s3:GetObject and s3:PutObject on arn:aws:s3:::<bucket>/*): **mc admin user svcacct add** with **--policy**.',
  guide: 'https://github.com/minio/minio/blob/master/docs/config/README.md',
  caveat: 'The community edition is no longer maintained.',
};

export const CUSTOM_PROVIDER: BucketProvider = {
  id: 'custom',
  name: 'Other S3-compatible storage',
  cost: 'Depends on the host.',
  checked: '2026-12-10',
  endpointExample: 'https://s3.example.com/<bucket>',
  endpointWhere: 'Your host\'s S3 endpoint, with the bucket name after it.',
  readEndpoint: url => {
    const bucket = bucketFromPath(url);
    if (bucket === undefined) return null;
    return { endpoint: url.origin, bucket, region: null };
  },
  defaultRegion: null,
  regionHint: '',
  addressing: 'path',
  publicAcl: false,
  publicExample: 'https://files.example.com/<bucket>/',
  publicWhere: 'The address where anyone can read the bucket\'s files without a key.',
  cors: 'cli',
  setupSteps: [
    'Make the bucket\'s files readable by anyone (a public bucket, or a bucket policy that allows s3:GetObject for everyone).',
    'Put the CORS policy below on the bucket.',
  ],
  keySteps: 'Make an access key that can read and write objects in this one bucket only.',
  guide: 'https://github.com/ChadFarrow/MSP-2.0/blob/master/docs/hosting/s3-compatible-hosts.md',
};

/** The presets in the order the panel lists them: the suggested one first, "Other" last. */
export const BUCKET_PROVIDERS: BucketProvider[] = [
  R2_PROVIDER,
  AWS_PROVIDER,
  B2_PROVIDER,
  SPACES_PROVIDER,
  GCS_PROVIDER,
  HETZNER_PROVIDER,
  SCALEWAY_PROVIDER,
  TIGRIS_PROVIDER,
  VULTR_PROVIDER,
  MINIO_PROVIDER,
  CUSTOM_PROVIDER,
];

export function providerById(id: ProviderId | undefined): BucketProvider {
  return BUCKET_PROVIDERS.find(p => p.id === id) ?? R2_PROVIDER;
}

export { hostPattern as _hostPatternForTests };
