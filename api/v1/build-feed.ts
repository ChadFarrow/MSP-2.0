import type { VercelRequest, VercelResponse } from '@vercel/node';
import { buildFeeds, filesToRead, imagesOf, imageWarnings, lightningAddresses, readBuildFeedRequest } from '../../src/utils/buildFeed.js';
import { BUILD_FEED_EXAMPLE, BUILD_FEED_SCHEMA, type BuildFeedDraft } from '../../src/utils/buildFeedRequest.js';
import type { FieldIssue } from '../../src/utils/jsonShape.js';
import type { LinkResult } from '../../src/utils/linkCheck.js';
import { answeredByMethod, API_VERSION, readJson, refuse, refusedByLimit } from '../_utils/apiV1.js';
import { OutsideCalls } from '../_utils/outsideCalls.js';
import { lightningAddressAnswers, otherFeedWithGuid, readAudioFile, readImage } from '../_utils/outsideFacts.js';

/**
 * Build the feeds of an album from plain JSON, by the rules of the editor. No key, no login,
 * and nothing is stored or sent on. docs/claude/build-feed-api.md; for agents: public/llms.txt.
 *
 * GET  /api/v1/build-feed → 200 { version, schema, example }
 * POST /api/v1/build-feed → 200 { version, albumFeed, artistFeed?, tracks, warnings }
 *                         | 422 { version, errors: [{ field, code, message }] }
 *
 * The rules of a feed are in src/utils/buildFeed.ts. Here are only the calls to other hosts.
 */

const CALLS_PER_HOUR = 60;
const MAX_BODY_BYTES = 256_000;
/** For 60 songs: two requests each, and the rest for pictures, Lightning addresses and redirects. */
const OUTSIDE_LIMITS = { maxRequests: 150, totalMs: 25_000, requestMs: 8_000, atOnce: 8 };

/** The results by key; every read runs at once, and OutsideCalls holds the pace. */
async function readAll<T>(keys: string[], read: (key: string) => Promise<T>): Promise<Map<string, T>> {
  return new Map(await Promise.all(keys.map(async (key): Promise<[string, T]> => [key, await read(key)])));
}

async function lightningWarnings(outside: OutsideCalls, draft: BuildFeedDraft): Promise<FieldIssue[]> {
  // The same person can be in the splits of every song: ask once, and name the first place.
  const places = new Map<string, string>();
  for (const { field, address } of lightningAddresses(draft)) {
    if (!places.has(address.toLowerCase())) places.set(address.toLowerCase(), field);
  }
  const answers = await readAll([...places.keys()], address => lightningAddressAnswers(outside, address));
  return [...answers].filter(([, answered]) => answered === false).map(([address]) => ({
    field: places.get(address)!, code: 'lightning_address_no_answer',
    message: `The Lightning address ${address} did not answer. Check the spelling. If it is wrong, payments to it are lost.`
  }));
}

async function guidWarnings({ album }: BuildFeedDraft): Promise<FieldIssue[]> {
  const feeds = [
    { field: 'album.guid', guid: album?.guid, feedUrl: album?.feedUrl },
    { field: 'album.artistGuid', guid: album?.artistFeedUrl && album.artistGuid, feedUrl: album?.artistFeedUrl }
  ];
  const warnings = await Promise.all(feeds.map(async ({ field, guid, feedUrl }): Promise<FieldIssue[]> => {
    const other = guid && feedUrl ? await otherFeedWithGuid(guid, feedUrl) : null;
    return other ? [{
      field, code: 'guid_in_use',
      message: `Podcast Index has this GUID for the feed at ${other}. Did the same feed move to a new address? Then keep the GUID. Is it another feed? Then this GUID is wrong, and apps would mix up the two.`
    }] : [];
  }));
  return warnings.flat();
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (answeredByMethod(req, res, ['GET', 'POST'])) return;

  if (req.method === 'GET') {
    return res.status(200).json({
      version: API_VERSION,
      schema: { $schema: 'https://json-schema.org/draft/2020-12/schema', ...BUILD_FEED_SCHEMA },
      example: BUILD_FEED_EXAMPLE
    });
  }

  res.setHeader('Cache-Control', 'no-store');
  if (refusedByLimit(req, res, 'build-feed', CALLS_PER_HOUR)) return;
  const json = readJson(req, res, MAX_BODY_BYTES);
  if (!json) return;

  const request = readBuildFeedRequest(json.body);
  const outside = new OutsideCalls(OUTSIDE_LIMITS);
  const files = await readAll(filesToRead(request), url => readAudioFile(outside, url));
  const result = buildFeeds(request, files);
  if (!result.ok) return refuse(res, 422, result.errors);

  const { album, artistFeed, feeds } = result;
  const [images, lightning, guids] = await Promise.all([
    readAll<LinkResult>(imagesOf(album, artistFeed), url => readImage(outside, url)),
    lightningWarnings(outside, request.draft),
    guidWarnings(request.draft)
  ]);
  const unchecked: FieldIssue[] = outside.hitLimit ? [{
    field: '', code: 'not_all_checked',
    message: 'The feed is complete, but MSP did not check every picture and Lightning address: there were too many for one call, or a host was slow. Open each picture address in a browser, and read each Lightning address to the person.'
  }] : [];
  return res.status(200).json({
    version: API_VERSION,
    ...feeds,
    warnings: [...result.warnings, ...imageWarnings(album, artistFeed, Object.fromEntries(images)), ...lightning, ...guids, ...unchecked]
  });
}
