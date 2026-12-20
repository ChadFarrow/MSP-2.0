// The place search behind the Location field's Find button (/api/place-search).
//
// The search runs on OpenStreetMap's public Nominatim server, under its usage
// policy (https://operations.osmfoundation.org/policies/nominatim/): at most one
// request a second for all of MSP's users together, a User-Agent that names the
// app, results cached on our side, no search-as-you-type, attribution shown to
// the user (the editor does that), and the service switchable without a
// software update (PLACE_SEARCH_URL). Chad chose this service knowingly
// (2026-12-20); a change of provider changes this file and the env var only.
//
// src/utils/location.ts mirrors placeQueryProblem() and the PlaceMatch shape:
// api/ cannot import from src/.

/** Nominatim's search endpoint. PLACE_SEARCH_URL replaces it without a code change. */
export const DEFAULT_PLACE_SEARCH_URL = 'https://nominatim.openstreetmap.org/search';

export const MAX_PLACE_QUERY = 100;

/** The most matches the editor shows. */
export const MAX_PLACE_MATCHES = 6;

/** One place the user can pick. The editor writes name, geo, osm and country. */
export interface PlaceMatch {
  /** What the pick list shows, without the country: "Essex, England". */
  label: string;
  /** The country's name, shown apart so the user sees it clearly. */
  countryName: string;
  /** The place name a pick writes: the town for a postcode, else the place's own name. */
  name: string;
  /** RFC 5870 geo URI. */
  geo: string;
  /** OSM type initial + id ("R62162"). Absent for a postcode, which has none of a town. */
  osm?: string;
  /** ISO 3166-1 alpha-2, upper case. */
  country?: string;
  /** True when the match is a postcode (a US zip code, say). */
  postcode?: boolean;
}

/**
 * Why a search for this text is refused, or null when it may go out. A street
 * address is refused before any request: the feed is public, and OpenStreetMap
 * asks for no personal data. A part with a number must be a postcode alone
 * ("37203", "90210, USA", "01-002"), never a number with words ("12 High St").
 */
export function placeQueryProblem(query: string): string | null {
  const text = query.trim();
  if (text.length < 2) return 'Type a place name first, such as a city.';
  if (text.length > MAX_PLACE_QUERY) return `Type at most ${MAX_PLACE_QUERY} characters: a city or region is enough.`;
  const addressLike = text.split(',').some(part => /\d/.test(part) && !/^[\d\s-]+$/.test(part.trim()));
  if (addressLike) return 'Type a city, a region or a zip code alone, not a street address: the feed is public.';
  return null;
}

/** One trimmed line, so "Essex,  UK" and "essex, uk" share a cache entry. */
export function normalizePlaceQuery(query: string): string {
  return query.replace(/\s+/g, ' ').trim();
}

/**
 * The kinds of place a pick may write: areas, never a building, a street or a
 * house. Nominatim's `addresstype` (format=jsonv2).
 */
const PLACE_TYPES = new Set([
  'continent', 'country', 'state', 'region', 'province', 'state_district', 'county',
  'municipality', 'city', 'town', 'village', 'hamlet', 'city_district', 'district',
  'borough', 'suburb', 'quarter', 'neighbourhood', 'island', 'archipelago', 'postcode',
]);

export interface NominatimResult {
  osm_type?: string | null;
  osm_id?: number | string | null;
  lat?: string;
  lon?: string;
  name?: string;
  display_name?: string;
  addresstype?: string;
  address?: Record<string, string | undefined>;
}

const round = (value: string | undefined, decimals: number): string => {
  const n = Number(value);
  if (value === undefined || value === '' || !Number.isFinite(n)) return '';
  const factor = 10 ** decimals;
  return String(Math.round(n * factor) / factor);
};

/** "Nashville, Tennessee" for a postcode's address; '' when it names no area. */
function townOf(address: Record<string, string | undefined>): string {
  const town = address.city || address.town || address.village || address.hamlet || address.municipality || address.suburb;
  const area = address.state || address.province || address.region || address.county;
  const parts = [town, area && area !== town ? area : undefined].filter(Boolean) as string[];
  if (parts.length === 0 && address.country) parts.push(address.country);
  return parts.join(', ');
}

/**
 * One Nominatim result as a match, or null for a result that is not an area
 * (a house, a street, a shop) or lacks a point. A postcode match writes its town
 * as the name, no OSM ID (a postcode has none of the town's), and its point to
 * 2 decimals (about 1 km): a small postcode can be a few houses.
 */
export function toPlaceMatch(result: NominatimResult): PlaceMatch | null {
  const type = result.addresstype ?? '';
  if (!PLACE_TYPES.has(type)) return null;
  const postcode = type === 'postcode';
  const lat = round(result.lat, postcode ? 2 : 7);
  const lon = round(result.lon, postcode ? 2 : 7);
  if (!lat || !lon) return null;

  const address = result.address ?? {};
  const countryName = address.country ?? '';
  const country = (address.country_code ?? '').toUpperCase();
  const parts = (result.display_name ?? '').split(',').map(p => p.trim()).filter(Boolean);
  if (countryName && parts.length > 1 && parts[parts.length - 1] === countryName) parts.pop();
  const label = parts.join(', ');

  let name: string;
  let osm: string | undefined;
  if (postcode) {
    name = townOf(address);
    if (!name) return null;
  } else {
    name = result.name || parts[0] || '';
    const initial = (result.osm_type ?? '').charAt(0).toUpperCase();
    const id = String(result.osm_id ?? '');
    if (/^[NWR]$/.test(initial) && /^\d+$/.test(id)) osm = `${initial}${id}`;
  }
  if (!name || !label) return null;

  return {
    label,
    countryName,
    name,
    geo: `geo:${lat},${lon}`,
    ...(osm ? { osm } : {}),
    ...(/^[A-Z]{2}$/.test(country) ? { country } : {}),
    ...(postcode ? { postcode: true } : {}),
  };
}

/** The matches of one Nominatim answer: areas only, no repeat, at most MAX_PLACE_MATCHES. */
export function toPlaceMatches(data: unknown): PlaceMatch[] {
  if (!Array.isArray(data)) return [];
  const seen = new Set<string>();
  const matches: PlaceMatch[] = [];
  for (const item of data) {
    if (!item || typeof item !== 'object') continue;
    const match = toPlaceMatch(item as NominatimResult);
    if (!match) continue;
    const key = match.osm ?? `${match.label}|${match.geo}`;
    if (seen.has(key)) continue;
    seen.add(key);
    matches.push(match);
    if (matches.length === MAX_PLACE_MATCHES) break;
  }
  return matches;
}

/** The upstream URL for one search. */
export function placeSearchUrl(base: string, query: string, language: string): string {
  const url = new URL(base);
  url.searchParams.set('q', query);
  url.searchParams.set('format', 'jsonv2');
  url.searchParams.set('addressdetails', '1');
  // More than we show: houses and streets are dropped after.
  url.searchParams.set('limit', '10');
  url.searchParams.set('accept-language', language);
  return url.toString();
}

/** A BCP 47 tag as the feed's <language> holds it ("en", "en-us"), else 'en'. */
export function placeSearchLanguage(raw: unknown): string {
  const value = typeof raw === 'string' ? raw.trim() : '';
  return /^[a-z]{2,3}(-[a-z0-9]{2,8}){0,2}$/i.test(value) ? value : 'en';
}
