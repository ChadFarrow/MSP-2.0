import type { VercelRequest, VercelResponse } from '@vercel/node';
import { XMLValidator } from 'fast-xml-parser';
import { readFeedFormat } from '../../src/utils/feedFormat.js';
import { readShape, type JsonSchema } from '../../src/utils/jsonShape.js';
import { isPublisherFeed, parsePublisherRssFeed, parseRssFeed } from '../../src/utils/xmlParser.js';
import { answeredByMethod, API_VERSION, readJson, refuse, refusedByLimit } from '../_utils/apiV1.js';
import { guardFeedSubmission } from '../_utils/feedReachability.js';
import { hasItunesBlock, notifyPodcastIndex } from '../_utils/feedUtils.js';
import { OutsideCalls } from '../_utils/outsideCalls.js';
import { getClientIp } from '../_utils/urlSafety.js';
import { getFeedUrlError, normalizeFeedUrl } from '../_utils/urlValidation.js';
import { extractPodcastMedium } from '../_utils/xmlUtils.js';

/**
 * "These feeds are online": add new ones to Podcast Index and send a podping for each. No
 * key, no login. docs/claude/build-feed-api.md; for agents: public/llms.txt.
 *
 * POST /api/v1/published { feedUrls } → 200 { version, results: [{ feedUrl, result, … }] }
 *
 * The way out is notifyPodcastIndex(), the same as for a feed that MSP hosts. In front of it
 * MSP reads the feed: anyone can call this, so only a feed that MSP made goes on.
 */

const FEEDS_PER_HOUR = 60;
const MAX_FEEDS = 10;
const MAX_BODY_BYTES = 64_000;
/** An MSP feed of 60 songs has about 100 kB. Each feed is parsed three times, so 4 MB would be work. */
const MAX_FEED_BYTES = 1024 * 1024;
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
    }
  }
};

interface FeedResult {
  feedUrl: string;
  /** sent: Podcast Index and the podping. already_sent: a repeat, nothing sent. refused: nothing sent. */
  result: 'sent' | 'already_sent' | 'refused';
  medium?: string;
  podcastIndexId?: number | null;
  code?: string;
  message?: string;
}

/** The medium of a feed that MSP made and can read, or why it is not one. */
function readMspFeed(xml: string): { medium: string } | { code: string; message: string } {
  const notAFeed = { code: 'not_a_feed', message: 'The file at this address is not a correct album, video or publisher feed. Upload the XML that MSP made, with no change.' };
  const medium = extractPodcastMedium(xml)?.trim();
  if (!medium || !['music', 'video', 'publisher'].includes(medium) || XMLValidator.validate(xml.trimStart()) !== true) return notAFeed;
  try {
    const isPublisher = isPublisherFeed(xml);
    const feed = isPublisher ? parsePublisherRssFeed(xml) : parseRssFeed(xml);
    // What the editor reads must agree: the text found above can stand in a comment.
    if (feed.medium !== medium || !feed.title.trim() || !feed.podcastGuid.trim()) return notAFeed;
    if (readFeedFormat(feed.generator) === null) {
      return { code: 'not_made_by_msp', message: 'MSP did not make this feed, so it sends nothing for it. Build the feed with MSP first.' };
    }
    return { medium };
  } catch {
    return notAFeed;
  }
}

async function announce(rawUrl: string, outside: OutsideCalls, clientIp: string): Promise<FeedResult> {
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

  const answer = await outside.get(feedUrl, { Accept: 'application/rss+xml, application/xml, text/xml, */*' }, MAX_FEED_BYTES);
  if (!answer?.response.ok) {
    return refused('not_online', 'MSP could not read a file at this address. Open the address in a browser. If the feed shows there, the bot protection of the host can block MSP, and then it can block podcast apps too.');
  }
  if (answer.truncated) return refused('too_large', 'The file at this address is too large for a feed.');
  const xml = new TextDecoder().decode(answer.bytes);
  const feed = readMspFeed(xml);
  if ('code' in feed) return refused(feed.code, feed.message);

  // Bot protection answers one request and blocks the next: the site asks twice before it submits.
  const blocked = await guardFeedSubmission(feedUrl, { clientIp });
  if (blocked) return refused('blocked_by_host', blocked.error);

  // Nothing is awaited between the look and the mark, so two calls at once send one podping.
  const now = Date.now();
  for (const [sentKey, time] of sentAt) if (now - time >= REPEAT_MS) sentAt.delete(sentKey);
  if (sentAt.has(key)) {
    return { feedUrl, result: 'already_sent', medium: feed.medium, message: 'MSP sent this feed a few minutes ago, so it sent nothing now. After a new change to the feed, wait 5 minutes and call again.' };
  }
  sentAt.set(key, now);

  const { podcastIndexId, addResult } = await notifyPodcastIndex(feedUrl, { medium: feed.medium, register: !hasItunesBlock(xml) });
  return {
    feedUrl, result: 'sent', medium: feed.medium, podcastIndexId,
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

  const feedUrls = [...new Set((value as { feedUrls: string[] }).feedUrls)];
  if (refusedByLimit(req, res, 'published', FEEDS_PER_HOUR, feedUrls.length)) return;

  const outside = new OutsideCalls(OUTSIDE_LIMITS);
  const results = await Promise.all(feedUrls.map(feedUrl => announce(feedUrl, outside, getClientIp(req))));
  return res.status(200).json({ version: API_VERSION, results });
}

/** Test-only. */
export function __forgetSentFeedsForTests(): void {
  sentAt.clear();
}
