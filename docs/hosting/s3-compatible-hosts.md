# Storage hosts for MSP's "Upload to my own storage"

MSP can upload your songs and art straight from the browser to your own storage bucket, and put
the feed next to them (**Beta Features**, then **☁️ My storage** in the menu to connect, and
**Upload to my own storage** in the album editor to upload). It works with
any storage that speaks the S3 protocol, if the host allows two things:

1. **CORS on the bucket**, so a web page may upload with your key (MSP shows the policy to paste);
2. **a public read address**, so podcast apps can fetch the files without a key.

MSP also asks for a key that reaches **only your music bucket**, so a key that leaks can not touch
anything else you store there.

Every host below was checked against its own documentation on **2026-12-10**. Prices change: check
the host's pricing page before you choose. The upload itself was tested against a local S3 server,
not yet against any of these hosts; MSP's connection test (a small file written with your key and
read back from the public address) tells you on the spot whether your setup works.

## Cloudflare R2, step by step (the suggested host)

MSP does steps 5 to 8 of [cloudflare-r2.md](cloudflare-r2.md) for you, from the browser: it uploads
the songs and the art, fills in every address, size and length, and puts the feed next to them.

1. Do steps 1 to 3 of [cloudflare-r2.md](cloudflare-r2.md) (turn on R2, make a bucket, give it a
   public address).
2. In the bucket's **Settings → CORS Policy**, paste the **upload** policy that MSP shows (the read
   policy of step 4 plus `PUT` and the headers of a signed upload). A write still needs your key:
   the policy alone lets nobody upload.
3. Make a key for this bucket only: **R2 → Overview → API Tokens: Manage → Create Account API
   token**, permission **Object Read & Write**, and under the bucket choice select only this
   bucket. Copy the **Access Key ID** and the **Secret Access Key** (Cloudflare shows it once).
4. In MSP, open the hamburger menu and turn on **Beta Features**, then select **☁️ My storage**
   (or **Connect my storage** in the album editor's **Upload to my own storage**). Select the
   **Cloudflare R2** card and fill the three parts: 1. the bucket's two addresses, both on its
   **Settings** page (**S3 API** and the public address), 2. the key, 3. whether this browser keeps
   the key. Select **Test and connect**: MSP tests the key by writing a small file and reading it
   back.
5. In the album editor's **Upload to my own storage**, drop the album folder (or pick single
   files), check where each file goes, upload, then **Publish the feed**.

The key stays in your browser: only until you close the page, or, if you choose, locked with a
passphrase. MSP's server never sees it. On another computer you paste the key again.

## Hosts in MSP's list

| Host | Free part | After that | Works with MSP? | Know before you choose |
| --- | --- | --- | --- | --- |
| **Cloudflare R2** (suggested) | 10 GB storage each month | $0.015–0.0185 per GB a month; listener downloads always free | Yes, tested | The `r2.dev` address is for tests; use a custom domain for a release. Guide: [cloudflare-r2.md](cloudflare-r2.md) |
| Amazon S3 | 100 GB of downloads a month (no lasting free storage) | About $0.023 per GB a month, about $0.09 per GB downloaded | Yes | You turn off "Block public access" and add a bucket policy. |
| Backblaze B2 | 10 GB storage | $6.95 per TB a month; downloads free up to 3× what you store | Yes, with limits | The first public bucket needs a payment record or a small fee. CORS is set once with a key for all buckets (a one-bucket key can not change settings). |
| DigitalOcean Spaces | None | $5 a month for 250 GiB and 1 TiB of downloads | Yes, with limits | The control panel's CORS form can not expose ETag, so CORS is set with one AWS CLI command and a Full access key. MSP makes each file public as it uploads it. |
| Google Cloud Storage | 5 GB-months (three US regions) and 100 GB of downloads a month | Standard Google Cloud prices | Yes, with limits | Uses Google's own CORS format (MSP shows it). Google does no "safe replace" on S3-style writes, so MSP reads the feed just before each update instead. |
| Hetzner Object Storage | None | €6.49 a month with 1 TB storage and 1 TB of downloads | Yes, with limits | Keys reach every bucket of a project: use a project for your music. CORS only through the AWS CLI. |
| Scaleway Object Storage | New accounts: 750 GB for 90 days; 75 GB of downloads a month | About €0.016 per GB a month, €0.01 per GB downloaded | Yes | Keys reach every bucket of a project: use a project for your music. MSP makes each file public as it uploads it. |
| Tigris | 5 GB storage | $0.02 per GB a month; downloads free | Yes, with limits | Public buckets need a confirmed payment method (new organizations). Use a Single-region or Multi-region bucket. |
| Vultr Object Storage | None | From $18 a month for 1,000 GB and 1 TB of downloads | Yes, with limits | A key reaches every bucket of the subscription. Vultr may compress downloads, which can make a file's size look wrong to apps. |
| MinIO (self-hosted) | Your own server | Your own server | Yes, with limits | Needs https. The community edition is no longer maintained and has CORS for the whole server only (open to every site by default). |
| Other S3-compatible storage | — | — | If the host has CORS and a public address | You type the S3 address and the region; MSP asks whether files need a "public-read" setting each. |

"With limits" means it works, but read the note: it costs money from the start, needs a step the
others do not, or MSP falls back to a slower path.

**Conditional writes.** MSP replaces the feed only when it is still the copy MSP wrote last, so a
feed changed somewhere else is never overwritten without a question. R2, Amazon S3, Scaleway,
Tigris and MinIO document the S3 headers for this (`If-None-Match`, `If-Match`). For the others,
MSP's connection test tries them; where they do not work, MSP reads the feed just before each
update instead, and the panel says so.

## Possible through "Other S3-compatible storage", not in the list

| Host | Why it is not in the list |
| --- | --- |
| Storj | Its S3 gateway already allows every site (CORS can not be changed, and need not be), but files are public only through a separate share link (`https://link.storjshare.io/raw/<share key>/<bucket>/`), made with the `uplink share` command, and the signing region is not documented. Untested. |
| Filebase | One access key per account, with no way to limit it to one bucket, and public buckets only on a paid plan ($7.50 a month for 500 GB). Use it only with an account that holds nothing but your music. |

## Hosts that do not work for this

| Host | Why |
| --- | --- |
| Wasabi | Trial accounts can not make anything public, and accounts made after 2023-03-13 must ask Wasabi's support to turn public access on. Its free downloads also stop when you download more than you store, which a podcast feed easily does. |
| Linode / Akamai Object Storage | "CORS is not available for E2 and E3 endpoints", and new storage is on E2/E3 only; the older endpoints that have CORS are by support ticket. |
| IDrive e2 | Public buckets are off for accounts made after 2024-11-01 and need a request to support, which decides by use case; trial accounts can not have them at all. |

Hosts that do not speak S3 stay as they are in MSP: **Blossom** (already in MSP's Save dialog) and
**SFTP** (planned for the desktop app).

## Sources

Each host's own documentation, read on 2026-12-10. The main pages:

- Cloudflare R2: <https://developers.cloudflare.com/r2/buckets/cors/>, <https://developers.cloudflare.com/r2/pricing/>
- Amazon S3: <https://docs.aws.amazon.com/AmazonS3/latest/userguide/ManageCorsUsing.html>, <https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-writes.html>, <https://aws.amazon.com/s3/pricing/>
- Backblaze B2: <https://www.backblaze.com/docs/cloud-storage-enable-cors-with-the-s3-compatible-api>, <https://www.backblaze.com/apidocs/s3-put-object>, <https://www.backblaze.com/cloud-storage/pricing>
- DigitalOcean Spaces: <https://docs.digitalocean.com/products/spaces/how-to/configure-cors/>, <https://docs.digitalocean.com/products/spaces/how-to/set-file-permissions/>, <https://docs.digitalocean.com/products/spaces/details/pricing/>
- Google Cloud Storage: <https://docs.cloud.google.com/storage/docs/using-cors>, <https://docs.cloud.google.com/storage/docs/aws-simple-migration>, <https://docs.cloud.google.com/storage/docs/request-preconditions>
- Hetzner: <https://docs.hetzner.com/storage/object-storage/howto-protect-objects/cors/>, <https://docs.hetzner.com/storage/object-storage/supported-actions/>, <https://www.hetzner.com/storage/object-storage/>
- Scaleway: <https://www.scaleway.com/en/docs/object-storage/access-control/cors/>, <https://www.scaleway.com/en/pricing/storage/> (both refuse automated readers; the same docs are in <https://github.com/scaleway/docs-content/tree/main/pages/object-storage>)
- Tigris: <https://www.tigrisdata.com/docs/buckets/cors/>, <https://www.tigrisdata.com/docs/objects/conditionals/>, <https://www.tigrisdata.com/blog/virtual-hosted-urls/>, <https://www.tigrisdata.com/pricing/>
- Vultr: <https://docs.vultr.com/products/storage/object-storage/advanced/cors>, <https://docs.vultr.com/products/storage/object-storage/s3-compatibility-matrix>
- MinIO: <https://github.com/minio/minio>, <https://github.com/minio/minio/blob/master/docs/config/README.md>
- Storj: <https://storj.dev/dcs/buckets/cors>, <https://storj.dev/dcs/api/uplink-cli/share-command>
- Filebase: <https://filebase.com/docs/concepts/access-keys>, <https://filebase.com/docs/concepts/public-vs-private-buckets>
- Wasabi: <https://docs.wasabi.com/docs/making-files-public-when-using-trial-accounts>, <https://docs.wasabi.com/docs/defining-public-access-for-folders-and-files>
- Linode / Akamai: <https://techdocs.akamai.com/cloud-computing/docs/endpoint-types>
- IDrive e2: <https://www.idrive.com/s3-storage-e2/faq-buckets>
