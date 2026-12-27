import { runInNewContext } from 'node:vm';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { readFeedFormat } from '../../src/utils/feedFormat.js';
import { readShape, type JsonSchema } from '../../src/utils/jsonShape.js';
import { answeredByMethod, API_VERSION, readJson, refuse, refusedByLimit } from '../_utils/apiV1.js';
import { guardFeedSubmission } from '../_utils/feedReachability.js';
import { hasItunesBlock, notifyPodcastIndex } from '../_utils/feedUtils.js';
import { OutsideCalls } from '../_utils/outsideCalls.js';
import { getClientIp } from '../_utils/urlSafety.js';
import { getFeedUrlError, normalizeFeedUrl } from '../_utils/urlValidation.js';

/**
 * "These feeds are online": add new ones to Podcast Index and send a podping for each. No
 * key, no login. docs/claude/build-feed-api.md; for agents: public/llms.txt.
 *
 * POST /api/v1/published { feedUrls, checkOnly? } → 200 { version, results: [{ feedUrl, result, … }] }
 *
 * The way out is notifyPodcastIndex(), the same as for a feed that MSP hosts. In front of it
 * MSP reads the feed: anyone can call this, so only a feed that MSP made goes on.
 */

const FEEDS_PER_HOUR = 60;
const MAX_FEEDS = 10;
const MAX_BODY_BYTES = 64_000;
/** As for a hosted feed. A real compilation has 481 kB. */
const MAX_FEED_BYTES = 1024 * 1024;
/** The time that one call gets to read the XML of all its feeds together. A real feed takes about 0.02 s. */
const READ_XML_MS = 2_000;
const OUTSIDE_LIMITS = { maxRequests: 30, totalMs: 20_000, requestMs: 10_000, atOnce: 5 };

/** A second call for a feed in this time sends nothing. For each server instance, like the call limits. */
const REPEAT_MS = 5 * 60_000;
const sentAt = new Map<string, number>();

const SCHEMA: JsonSchema = {
  type: 'object', title: 'The request', additionalProperties: false, required: ['feedUrls'],
  properties: {
    feedUrls: {
      type: 'array', minItems: 1, maxItems: MAX_FEEDS, title: 'List of feed addresses',
      description: 'Send the web addresses of the feeds that are online now.',
      items: { type: 'string', maxLength: 2048, title: 'Feed address' }
    },
    checkOnly: { type: 'boolean', title: 'Check only', description: 'true: MSP reads each feed and says what it found, and sends nothing.' }
  }
};

interface FeedResult {
  feedUrl: string;
  /** sent: Podcast Index and the podping. All others: nothing sent. ready: the answer to checkOnly. */
  result: 'sent' | 'already_sent' | 'ready' | 'refused';
  /** What MSP found at the address, so that a person can see whether it is the right feed, and the new file. */
  title?: string;
  guid?: string;
  builtAt?: string | null;
  medium?: string;
  podcastIndexId?: number | null;
  code?: string;
  message?: string;
}

/**
 * Not the editor's parser: it is made for one's own feed. A stranger's file of 1 MB can be
 * built so that a parser compares or copies everything again for each tag, and holds the
 * thread for more than 20 seconds. The three ways found are off here: the editor's compare of
 * publishers, attributes, and the path of the tag (`jPath`).
 */
const parser = new XMLParser({ ignoreAttributes: true, parseTagValue: false, processEntities: false, jPath: false });

/**
 * Run `read`, but not longer than `ms`: for a way that nobody found yet. A timer cannot fire
 * while the thread is held, so Node has to stop it from outside, which only node:vm can do.
 */
function within<T>(ms: number, read: () => T): T | null {
  try {
    return runInNewContext('read()', { read }, { timeout: Math.max(1, Math.ceil(ms)) });
  } catch {
    return null;
  }
}

interface MspFeed {
  title: string;
  guid: string;
  /** The date in lastBuildDate. null: none, or not a date. */
  builtAt: string | null;
  medium: string;
}

/** Text from a file of someone else goes into the answer: cut it, and undo only what escapeXml() did. */
const XML_ENTITIES: Record<string, string> = { '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'", '&amp;': '&' };
const shortText = (xmlText: string) => xmlText.slice(0, 1000).replace(/&(?:lt|gt|quot|apos|amp);/g, entity => XML_ENTITIES[entity]).slice(0, 300);

/** What MSP says about itself in a feed that it made, or why it is not one. */
function readMspFeed(xml: string): MspFeed | { code: string; message: string } {
  const notAFeed = { code: 'not_a_feed', message: 'The file at this address is not a correct album, video or publisher feed. Upload the XML that MSP made, with no change.' };
  // MSP never writes one: it is the place where a file can define its own entities.
  if (/<!DOCTYPE/i.test(xml)) return notAFeed;
  try {
    if (XMLValidator.validate(xml.trimStart()) !== true) return notAFeed;
    const channel = parser.parse(xml)?.rss?.channel;
    const medium: unknown = channel?.['podcast:medium'];
    const isText = (value: unknown) => typeof value === 'string' && value !== '';
    if (typeof medium !== 'string' || !['music', 'video', 'publisher'].includes(medium)) return notAFeed;
    if (!isText(channel.title) || !isText(channel['podcast:guid'])) return notAFeed;
    if (readFeedFormat(channel.generator) === null) {
      return { code: 'not_made_by_msp', message: 'MSP did not make this feed, so it sends nothing for it. Build the feed with MSP first.' };
    }
    const built = new Date(isText(channel.lastBuildDate) ? channel.lastBuildDate : NaN);
    return {
      title: shortText(channel.title), guid: shortText(channel['podcast:guid']), medium,
      builtAt: Number.isNaN(built.getTime()) ? null : built.toISOString().replace('.000Z', 'Z')
    };
  } catch {
    return notAFeed;
  }
}

/** What the feeds of one call share. */
interface Call {
  outside: OutsideCalls;
  clientIp: string;
  checkOnly: boolean;
  readXmlMs: number;
}

async function announce(rawUrl: string, call: Call): Promise<FeedResult> {
  const feedUrl = normalizeFeedUrl(rawUrl);
  const refused = (code: string, message: string): FeedResult => ({ feedUrl, result: 'refused', code, message });

  const urlError = getFeedUrlError(feedUrl);
  if (urlError) return refused('bad_feed_address', urlError);
  let key: string;
  try {
    const url = new URL(feedUrl);
    url.hash = '';
    key = url.href;
  } catch {
    return refused('bad_feed_address', 'This is not a complete web address. It starts with https://.');
  }

  const answer = await call.outside.get(feedUrl, { Accept: 'application/rss+xml, application/xml, text/xml, */*' }, MAX_FEED_BYTES);
  if (!answer?.response.ok) {
    return refused('not_online', 'MSP could not read a file at this address. Open the address in a browser. If the feed shows there, the bot protection of the host can block MSP, and then it can block podcast apps too.');
  }
  if (answer.truncated) return refused('too_large', 'The file at this address is too large for a feed.');
  const xml = new TextDecoder().decode(answer.bytes);
  const start = performance.now();
  const feed = call.readXmlMs > 0 ? within(call.readXmlMs, () => readMspFeed(xml)) : null;
  call.readXmlMs -= performance.now() - start;
  if (!feed) return refused('too_slow', 'MSP needed too long to read the files of this call. Call again for this feed alone.');
  if ('code' in feed) return refused(feed.code, feed.message);

  // Bot protection answers one request and blocks the next: the site asks twice before it submits.
  const blocked = await guardFeedSubmission(feedUrl, { clientIp: call.clientIp });
  if (blocked) return { ...refused(blocked.reachability.reason === 'not-found' ? 'not_online' : 'blocked_by_host', blocked.error), ...feed };
  if (call.checkOnly) return { feedUrl, result: 'ready', ...feed };

  // Nothing is awaited between the look and the mark, so two calls at once send one podping.
  const now = Date.now();
  for (const [sentKey, time] of sentAt) if (now - time >= REPEAT_MS) sentAt.delete(sentKey);
  if (sentAt.has(key)) {
    return { feedUrl, result: 'already_sent', ...feed, message: 'MSP sent this feed a few minutes ago, so it sent nothing now. After a new change to the feed, wait 5 minutes and call again.' };
  }
  sentAt.set(key, now);

  const { podcastIndexId, addResult } = await notifyPodcastIndex(feedUrl, { medium: feed.medium, register: !hasItunesBlock(xml) });
  return {
    feedUrl, result: 'sent', ...feed, podcastIndexId,
    ...(addResult ? { code: 'not_added', message: 'The podping is out, but Podcast Index did not confirm that it added the feed. Search for the album on podcastindex.org tomorrow. Not there? Then call again.' } : {})
  };
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (answeredByMethod(req, res, ['POST'])) return;
  res.setHeader('Cache-Control', 'no-store');

  const json = readJson(req, res, MAX_BODY_BYTES);
  if (!json) return;
  const { value, issues } = readShape(json.body, SCHEMA);
  if (issues.length > 0) return refuse(res, 422, issues);

  const { checkOnly, ...draft } = value as { feedUrls: string[]; checkOnly?: boolean };
  const feedUrls = [...new Set(draft.feedUrls)];
  if (refusedByLimit(req, res, 'published', FEEDS_PER_HOUR, feedUrls.length)) return;

  const call: Call = { outside: new OutsideCalls(OUTSIDE_LIMITS), clientIp: getClientIp(req), checkOnly: checkOnly === true, readXmlMs: READ_XML_MS };
  const results = await Promise.all(feedUrls.map(feedUrl => announce(feedUrl, call)));
  return res.status(200).json({ version: API_VERSION, results });
}

/** Test-only. */
export function __forgetSentFeedsForTests(): void {
  sentAt.clear();
}
