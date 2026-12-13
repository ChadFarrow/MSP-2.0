import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type { PodcastLocation } from '../types/feed';
import { FIELD_INFO } from '../data/fieldInfo';
import {
  LOCATION_RELS,
  MAX_LOCATION_TEXT,
  applyPlace,
  createEmptyLocation,
  locationList,
  searchPlaces,
  type PlaceMatch,
} from '../utils/location';
import { BetaTag } from './BetaTag';
import { InfoIcon } from './InfoIcon';

interface LocationsListProps {
  locations: PodcastLocation[] | undefined;
  onChange: (locations: PodcastLocation[]) => void;
  /** The feed's language, so OpenStreetMap names places in it. */
  language: string;
  /** Beta off: existing locations stay editable, but no new one can be added. */
  canAdd: boolean;
}

const LINK_BUTTON: CSSProperties = {
  background: 'none',
  border: 'none',
  padding: 0,
  font: 'inherit',
  color: 'var(--accent-color)',
  textDecoration: 'underline',
  cursor: 'pointer',
};

/** Per-row lookup state. Keyed by row index; rows are append/remove only. */
interface Lookup {
  status: 'searching' | 'done' | 'error';
  query: string;
  matches: PlaceMatch[];
  message?: string;
}

/**
 * <podcast:location> rows (channel level): a place name, Made in / About,
 * and the coordinates, OpenStreetMap ID and country. "Find" looks the place
 * name up on OpenStreetMap once per press and lets the user pick a match;
 * nothing is filled in without that pick, as the spec's guide asks.
 */
export function LocationsList({ locations, onChange, language, canAdd }: LocationsListProps) {
  const rows = locationList(locations);
  const [lookups, setLookups] = useState<Record<number, Lookup>>({});
  const [advanced, setAdvanced] = useState<Set<number>>(new Set());
  const aborts = useRef<Record<number, AbortController>>({});

  useEffect(() => () => Object.values(aborts.current).forEach(c => c.abort()), []);

  if (rows.length === 0 && !canAdd) return null;

  const update = (index: number, patch: Partial<PodcastLocation>) => {
    onChange(rows.map((loc, i) => (i === index ? { ...loc, ...patch } : loc)));
  };

  const reindex = <T,>(record: Record<number, T>, removed: number): Record<number, T> => {
    const next: Record<number, T> = {};
    Object.entries(record).forEach(([key, value]) => {
      const i = Number(key);
      if (i < removed) next[i] = value;
      else if (i > removed) next[i - 1] = value;
    });
    return next;
  };

  const add = () => onChange([...rows, createEmptyLocation()]);

  const remove = (index: number) => {
    aborts.current[index]?.abort();
    aborts.current = reindex(aborts.current, index);
    setLookups(prev => reindex(prev, index));
    setAdvanced(prev => {
      const next = new Set<number>();
      prev.forEach(i => { if (i < index) next.add(i); else if (i > index) next.add(i - 1); });
      return next;
    });
    onChange(rows.filter((_, i) => i !== index));
  };

  // The search result only fills the pick list. The location changes when the
  // user picks a match (a click, so it always writes the current rows).
  const find = async (index: number) => {
    const query = rows[index]?.text.trim();
    if (!query) {
      setLookups(prev => ({ ...prev, [index]: { status: 'error', query: '', matches: [], message: 'Type a place name first, such as a city.' } }));
      return;
    }
    aborts.current[index]?.abort();
    const controller = new AbortController();
    aborts.current[index] = controller;
    setLookups(prev => ({ ...prev, [index]: { status: 'searching', query, matches: [] } }));
    try {
      const matches = await searchPlaces(query, language, controller.signal);
      if (controller.signal.aborted) return;
      setLookups(prev => ({
        ...prev,
        [index]: {
          status: 'done',
          query,
          matches,
          message: matches.length === 0 ? `OpenStreetMap found no place named "${query}". Try a city, region or country.` : undefined,
        },
      }));
    } catch {
      if (controller.signal.aborted) return;
      setLookups(prev => ({ ...prev, [index]: { status: 'error', query, matches: [], message: "Couldn't reach OpenStreetMap. Try again, or fill in the details by hand." } }));
    }
  };

  const pick = (index: number, place: PlaceMatch) => {
    const current = rows[index];
    if (!current) return;
    onChange(rows.map((loc, i) => (i === index ? applyPlace(loc, place) : loc)));
    setLookups(prev => { const next = { ...prev }; delete next[index]; return next; });
  };

  const clearPlace = (index: number) => update(index, { geo: undefined, osm: undefined, country: undefined });

  return (
    <div id="field-location" className={`form-group full-width${canAdd ? ' beta-field' : ''}`}>
      <label className="form-label">
        Location<InfoIcon text={FIELD_INFO.location} />{canAdd && <BetaTag />}
      </label>
      <p style={{ fontSize: '0.85rem', opacity: 0.7, margin: '0 0 0.75rem' }}>
        Where the music was made or where the artist is from, so listeners can find music from near them.
        Use a city or region, not a home address.
      </p>
      <div className="repeatable-list">
        {rows.map((loc, index) => {
          const lookup = lookups[index];
          const linked = !!(loc.osm || loc.geo);
          const showAdvanced = advanced.has(index);
          const relKnown = !loc.rel || LOCATION_RELS.some(r => r.value === loc.rel);
          return (
            <div key={index} className="repeatable-item">
              <div className="repeatable-item-content">
                <div className="form-grid">
                  <div className="form-group">
                    <label className="form-label">Place name <span className="required">*</span></label>
                    <div style={{ display: 'flex', gap: '8px' }}>
                      <input
                        type="text"
                        className="form-input"
                        placeholder="Austin, TX"
                        maxLength={MAX_LOCATION_TEXT * 2}
                        value={loc.text}
                        onChange={e => update(index, { text: e.target.value })}
                        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); find(index); } }}
                        style={{ flex: 1, minWidth: 0 }}
                      />
                      <button
                        type="button"
                        className="btn btn-secondary btn-small"
                        title="Look up this place on OpenStreetMap"
                        disabled={lookup?.status === 'searching'}
                        onClick={() => find(index)}
                      >
                        {lookup?.status === 'searching' ? 'Finding…' : 'Find'}
                      </button>
                    </div>
                  </div>
                  <div className="form-group">
                    <label className="form-label">This place is<InfoIcon text={FIELD_INFO.locationRel} /></label>
                    <select
                      className="form-select"
                      value={loc.rel || 'subject'}
                      onChange={e => update(index, { rel: e.target.value })}
                    >
                      {LOCATION_RELS.map(rel => (
                        <option key={rel.value} value={rel.value} title={rel.description}>{rel.label} — {rel.description}</option>
                      ))}
                      {!relKnown && <option value={loc.rel}>{loc.rel} (from the imported feed)</option>}
                    </select>
                  </div>
                </div>

                {lookup && lookup.status !== 'searching' && (
                  <div style={{ marginTop: '0.5rem', fontSize: '0.85rem' }}>
                    {lookup.message && <div style={{ opacity: 0.8 }}>{lookup.message}</div>}
                    {lookup.matches.length > 0 && (
                      <>
                        <div style={{ opacity: 0.7, marginBottom: '0.25rem' }}>Pick the place you mean:</div>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                          {lookup.matches.map(place => (
                            <button
                              key={place.osm}
                              type="button"
                              className="btn btn-secondary btn-small"
                              style={{ textAlign: 'left', whiteSpace: 'normal', justifyContent: 'flex-start' }}
                              onClick={() => pick(index, place)}
                            >
                              {place.label}
                            </button>
                          ))}
                        </div>
                      </>
                    )}
                    <div style={{ marginTop: '0.35rem', opacity: 0.6, fontSize: '0.75rem' }}>
                      Search by{' '}
                      <a href="https://nominatim.openstreetmap.org/" target="_blank" rel="noopener noreferrer">OpenStreetMap Nominatim</a>
                      {' '}· data © OpenStreetMap contributors
                    </div>
                  </div>
                )}

                <div style={{ fontSize: '0.8rem', opacity: 0.75, marginTop: '0.5rem', display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
                  {linked ? (
                    <>
                      <span>
                        {[loc.country, loc.osm, loc.geo].filter(Boolean).join(' · ')}
                      </span>
                      {loc.osm && /^[NWR]\d+/.test(loc.osm) && (
                        <a
                          href={`https://www.openstreetmap.org/${{ N: 'node', W: 'way', R: 'relation' }[loc.osm[0] as 'N' | 'W' | 'R']}/${loc.osm.slice(1).split('#')[0]}`}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          View on map
                        </a>
                      )}
                      <button type="button" style={LINK_BUTTON} onClick={() => clearPlace(index)}>
                        Unlink place
                      </button>
                    </>
                  ) : (
                    <span>Press Find to add the map details. Without them, apps can only show the name.</span>
                  )}
                  <button
                    type="button"
                    style={LINK_BUTTON}
                    onClick={() => setAdvanced(prev => { const next = new Set(prev); if (next.has(index)) next.delete(index); else next.add(index); return next; })}
                  >
                    {showAdvanced ? 'Hide details' : 'Edit details'}
                  </button>
                </div>

                {showAdvanced && (
                  <div className="form-grid" style={{ marginTop: '0.5rem' }}>
                    <div className="form-group">
                      <label className="form-label">Coordinates (geo URI)</label>
                      <input
                        type="text"
                        className="form-input"
                        placeholder="geo:30.2672,-97.7431"
                        value={loc.geo || ''}
                        onChange={e => update(index, { geo: e.target.value || undefined })}
                      />
                    </div>
                    <div className="form-group">
                      <label className="form-label">OpenStreetMap ID</label>
                      <input
                        type="text"
                        className="form-input"
                        placeholder="R113314"
                        value={loc.osm || ''}
                        onChange={e => update(index, { osm: e.target.value || undefined })}
                      />
                    </div>
                    <div className="form-group">
                      <label className="form-label">Country</label>
                      <input
                        type="text"
                        className="form-input"
                        placeholder="US"
                        maxLength={2}
                        value={loc.country || ''}
                        onChange={e => update(index, { country: e.target.value.toUpperCase() || undefined })}
                      />
                    </div>
                  </div>
                )}
              </div>
              <div className="repeatable-item-actions">
                <button
                  type="button"
                  className="btn btn-icon btn-danger"
                  title="Remove location"
                  onClick={() => remove(index)}
                >
                  &#10005;
                </button>
              </div>
            </div>
          );
        })}
        {canAdd && (
          <button type="button" className="add-item-btn" onClick={add}>
            + Add Location
          </button>
        )}
      </div>
    </div>
  );
}
