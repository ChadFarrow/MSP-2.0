import { apiFetch } from './api';

/** What /api/site-check says about a website. */
export interface SiteCheck {
  /** False when nothing answers there. */
  answers: boolean;
  /** The website builder that MSP knows, such as "Wix". */
  builder: string | null;
  /** Cloudflare runs the domain already. */
  cloudflare: boolean;
}

/** Null when MSP could not look. */
export async function checkSite(host: string): Promise<SiteCheck | null> {
  try {
    const response = await apiFetch(`/api/site-check?site=${encodeURIComponent(host)}`);
    if (!response.ok) return null;
    const seen = await response.json() as Partial<SiteCheck>;
    return { answers: seen.answers === true, builder: typeof seen.builder === 'string' ? seen.builder : null, cloudflare: seen.cloudflare === true };
  } catch {
    return null;
  }
}

export interface SiteAdvice {
  title: string;
  lines: string[];
  /** `builder`: that answer fits. `maybe`: only the artist can know, but the address is right. */
  answer?: 'builder' | 'maybe';
}

/** What the artist reads after the check. */
export function siteAdvice(seen: SiteCheck | null, guide = false): SiteAdvice {
  if (!seen) return { title: 'MSP could not look at your website now', lines: [guide ? 'Try again later.' : 'Try again later, or choose one of the answers below.'] };
  if (!seen.answers) return { title: 'MSP finds no website at this address', lines: [`Look at the spelling. If you have only the domain and no website yet, ${guide ? 'this guide is for you' : 'choose “I have no website”'}.`] };
  const named = seen.cloudflare ? ['Cloudflare manages this domain already. If you can sign in to that Cloudflare account, you can use the domain for your songs too, and you do not have to buy one.'] : [];
  const forYou = guide ? ['This guide is for you.'] : [];
  if (seen.builder === 'Bandcamp') {
    return { title: 'This is a Bandcamp page', lines: ['It plays your music, but you cannot upload a folder there. Keep it, and give your songs a place of their own.', ...forYou, ...named], answer: 'builder' };
  }
  if (seen.builder) {
    return {
      title: `Your website is made with ${seen.builder}`,
      lines: [
        // Bandzoogle does take songs (Chad, 2026-12-24), so do not say that it cannot.
        seen.builder === 'Bandzoogle'
          ? 'You can upload songs there, but MSP does not recommend it for the music apps: the song links are temporary, so a song can stop playing. Keep your website as it is, and give your songs a place of their own.'
          : 'You cannot upload a folder there. Keep your website as it is, and give your songs a place of their own.',
        ...forYou,
        ...named
      ],
      answer: 'builder'
    };
  }
  // Always a clear next step: an artist who does not know what FTP is, is better off with storage of their own (Chad, 2026-12-24).
  return {
    title: 'Did you ever upload files to this website yourself?',
    lines: [
      'It is not made with Wix, Squarespace, Bandzoogle or another tool that MSP knows, so it may have a place for your songs.',
      `If you did, with a file manager or FTP: ${guide ? 'your songs can live there, and you can skip this guide.' : 'choose “On my website, where I can upload a folder”.'}`,
      `If you did not, or you do not know what that is: ${guide ? 'use this guide. It works with every website, and your website stays as it is.' : 'give your songs a place of their own. Your website stays as it is.'}`,
      ...named
    ],
    answer: 'maybe'
  };
}
