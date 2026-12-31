import { useId, useState } from 'react';
import type { Person } from '../types/feed';
import { FIELD_INFO } from '../data/fieldInfo';
import { BetaTag } from './BetaTag';
import { FieldLabel } from './FieldLabel';
import { LiveStatus } from './LiveStatus';
import { isCreditTargetMedium, lookupLinkedFeed } from '../utils/personFeedLookup';

interface PersonFeedFieldsProps {
  person: Person;
  onChange: (person: Person) => void;
}

/**
 * The person feed of one credit: feedUrl and feedGuid on <podcast:person>, as
 * podcast-namespace discussion #800 proposes (not adopted). Two .form-group
 * cells for the credit's .form-grid. The caller shows them with Show Beta
 * Features on, or when the credit already has a value, so the toggle never hides
 * what MSP writes.
 */
export function PersonFeedFields({ person, onChange }: PersonFeedFieldsProps) {
  const id = useId();
  const [status, setStatus] = useState<{ text: string; warn: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  const find = async () => {
    setBusy(true);
    setStatus(null);
    const result = await lookupLinkedFeed(person.feedUrl || '');
    setBusy(false);
    if (!result.ok) {
      setStatus({ text: result.error, warn: true });
      return;
    }
    const { feed } = result;
    // Read person from the latest props: the lookup awaited, and onChange
    // replaces the whole credit.
    onChange({ ...person, feedGuid: feed.feedGuid });
    const name = feed.title ? `"${feed.title}"` : 'The feed';
    const where = feed.source === 'feed' ? 'from the feed' : 'from Podcast Index';
    if (!isCreditTargetMedium(feed.medium)) {
      setStatus({ text: `${name} has medium "${feed.medium}", not person or publisher. Check the URL.`, warn: true });
    } else {
      setStatus({ text: `✓ ${name}${feed.medium ? ` (medium ${feed.medium})` : ''}: GUID filled ${where}.`, warn: false });
    }
  };

  return (
    <>
      <div className="form-group beta-field">
        <FieldLabel htmlFor={`${id}-url`} info={FIELD_INFO.personFeedUrl}>Person feed URL <BetaTag /></FieldLabel>
        <div style={{ display: 'flex', gap: '8px' }}>
          <input
            id={`${id}-url`}
            type="url"
            className="form-input"
            style={{ flex: 1, minWidth: 0 }}
            placeholder="https://.../person.xml"
            value={person.feedUrl || ''}
            onChange={e => onChange({ ...person, feedUrl: e.target.value })}
          />
          <button
            type="button"
            className="btn btn-secondary btn-small"
            disabled={busy || !person.feedUrl?.trim()}
            onClick={() => void find()}
          >
            {busy ? 'Finding…' : 'Find GUID'}
          </button>
        </div>
        <LiveStatus>
          {status && (
            <p style={{ color: status.warn ? 'var(--warning)' : 'var(--text-secondary)', fontSize: '12px', marginTop: '4px' }}>
              {status.warn ? '⚠ ' : ''}{status.text}
            </p>
          )}
        </LiveStatus>
      </div>
      <div className="form-group beta-field">
        <FieldLabel htmlFor={`${id}-guid`} info={FIELD_INFO.personFeedGuid}>Person feed GUID <BetaTag /></FieldLabel>
        <input
          id={`${id}-guid`}
          type="text"
          className="form-input"
          placeholder="podcast:guid of the person feed"
          value={person.feedGuid || ''}
          onChange={e => onChange({ ...person, feedGuid: e.target.value.trim() })}
        />
      </div>
    </>
  );
}

