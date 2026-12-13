// <podcast:location> rules and the OpenStreetMap place lookup.
//
// Spec: podcast-namespace docs/tags/location.md (revised 2025) and its
// implementation guide, docs/examples/location/location.md. MSP edits channel
// level locations only; item level ones round-trip through the passthrough.
import type { PodcastLocation } from '../types/feed';

/** Aggregators may truncate a longer node value. */
export const MAX_LOCATION_TEXT = 128;

/**
 * The two rel values. The spec default is "subject" (for legacy reasons), but
 * its implementation guide suggests tools default to "creator", the main use:
 * where the music was made. A new row in MSP starts as creator.
 */
export const LOCATION_RELS: { value: string; label: string; description: string }[] = [
  { value: 'creator', label: 'Made in', description: 'Where the music was recorded or produced, or where the artist is from' },
  { value: 'subject', label: 'About', description: 'The place the music is about' },
];

export const DEFAULT_LOCATION_REL = 'creator';

export const createEmptyLocation = (): PodcastLocation => ({ text: '', rel: DEFAULT_LOCATION_REL });

// RFC 5870: geo:lat,lon with an optional altitude and ;params (u=, crs=).
const GEO_URI_RE = /^geo:-?\d+(\.\d+)?,-?\d+(\.\d+)?(,-?\d+(\.\d+)?)?(;[a-z0-9-]+=[^;\s]+)*$/i;
// Type initial (Node, Way, Relation) + id, with an optional #revision.
const OSM_RE = /^[NWR]\d+(#\d+)?$/;
const COUNTRY_RE = /^[A-Z]{2}$/;

/**
 * The locations a feed holds, safe to read. A damaged localStorage draft can
 * hold anything under `locations`; the generator and the editor read through
 * this so neither throws on it.
 */
export function locationList(locations: unknown): PodcastLocation[] {
  if (!Array.isArray(locations)) return [];
  return locations.filter(
    (loc): loc is PodcastLocation =>
      typeof loc === 'object' && loc !== null && !Array.isArray(loc) && typeof (loc as PodcastLocation).text === 'string'
  );
}

/** Problems with one location, as plain sentences (Feed check). Empty when fine. */
export function locationProblems(loc: PodcastLocation): string[] {
  const problems: string[] = [];
  const text = loc.text.trim();
  if (!text) {
    problems.push('It has no place name, so MSP leaves it out of the feed. Type a place name or remove it.');
    return problems;
  }
  if (text.length > MAX_LOCATION_TEXT) {
    problems.push(`The place name is ${text.length} characters. Apps may cut it after ${MAX_LOCATION_TEXT}; make it shorter.`);
  }
  const geo = loc.geo?.trim();
  if (geo && !GEO_URI_RE.test(geo)) {
    problems.push(`The coordinates "${geo}" are not a geo URI. Use the form geo:30.2672,-97.7431, or press Find to fill them in.`);
  }
  const osm = loc.osm?.trim();
  if (osm && !OSM_RE.test(osm)) {
    problems.push(`The OpenStreetMap ID "${osm}" is not valid. It is N, W or R followed by digits (e.g. R113314).`);
  }
  const country = loc.country?.trim();
  if (country && !COUNTRY_RE.test(country)) {
    problems.push(`The country "${country}" is not a two-letter code. Use an ISO 3166-1 code in capitals, such as US or GB.`);
  }
  return problems;
}

/** One OpenStreetMap search result, reduced to what the editor shows and writes. */
export interface PlaceMatch {
  /** Nominatim's full display name, shown in the pick list only. */
  label: string;
  /** Short name, used as the place name when the row has none. */
  name: string;
  geo: string;
  osm: string;
  country: string;
}

interface NominatimResult {
  osm_type?: string;
  osm_id?: number | string;
  lat?: string;
  lon?: string;
  display_name?: string;
  name?: string;
  address?: { country_code?: string };
}

// 7 decimals is about 1 cm; Nominatim returns that already, but cap it anyway.
const roundCoord = (value: string): string => {
  const n = Number(value);
  return Number.isFinite(n) ? String(Math.round(n * 1e7) / 1e7) : '';
};

/** Map one Nominatim result to a PlaceMatch, or null when it lacks an OSM id or a point. */
export function toPlaceMatch(result: NominatimResult): PlaceMatch | null {
  const type = (result.osm_type || '').charAt(0).toUpperCase();
  const id = String(result.osm_id ?? '');
  const lat = roundCoord(result.lat ?? '');
  const lon = roundCoord(result.lon ?? '');
  if (!/^[NWR]$/.test(type) || !/^\d+$/.test(id) || !lat || !lon) return null;
  const label = result.display_name || '';
  return {
    label,
    name: result.name || label.split(',')[0]?.trim() || '',
    geo: `geo:${lat},${lon}`,
    osm: `${type}${id}`,
    country: (result.address?.country_code || '').toUpperCase().slice(0, 2),
  };
}

/**
 * Apply a picked place to a location. The place name the user typed stays
 * (it is the display value, and may be a nickname such as "Gitmo Nation");
 * only an empty one takes the place's own name.
 */
export function applyPlace(loc: PodcastLocation, place: PlaceMatch): PodcastLocation {
  return {
    ...loc,
    text: loc.text.trim() ? loc.text : place.name,
    geo: place.geo,
    osm: place.osm,
    ...(place.country ? { country: place.country } : {}),
  };
}

export const NOMINATIM_SEARCH_URL = 'https://nominatim.openstreetmap.org/search';

/** The search URL for a place name. Exported for the test. */
export function placeSearchUrl(query: string, language: string): string {
  const params = new URLSearchParams({
    q: query.trim(),
    format: 'jsonv2',
    addressdetails: '1',
    limit: '5',
  });
  if (language) params.set('accept-language', language);
  return `${NOMINATIM_SEARCH_URL}?${params.toString()}`;
}

/**
 * Look up a place name on OpenStreetMap's Nominatim (free; usage policy: at
 * most one request a second, no search-as-you-type). The editor calls this
 * only on a press of Find, never per keystroke. Only the typed place name
 * leaves the browser. Rejects on a network or HTTP error.
 */
export async function searchPlaces(query: string, language: string, signal?: AbortSignal): Promise<PlaceMatch[]> {
  if (!query.trim()) return [];
  const response = await fetch(placeSearchUrl(query, language), {
    signal,
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) throw new Error(`OpenStreetMap search failed (HTTP ${response.status})`);
  const data: unknown = await response.json();
  if (!Array.isArray(data)) return [];
  return data.map(item => toPlaceMatch(item as NominatimResult)).filter((m): m is PlaceMatch => m !== null);
}
