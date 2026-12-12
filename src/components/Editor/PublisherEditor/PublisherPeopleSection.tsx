import type { Person, PersonGroup, PublisherFeed } from '../../../types/feed';
import { PERSON_GROUPS, PERSON_ROLES, createEmptyPerson, createEmptyPersonRole } from '../../../types/feed';
import type { FeedAction } from '../../../store/feedStore';
import { FIELD_INFO } from '../../../data/fieldInfo';
import { useExperimental } from '../../../store/experimentalStore';
import { InfoIcon } from '../../InfoIcon';
import { BetaTag } from '../../BetaTag';
import { Section } from '../../Section';
import { PersonFeedFields } from '../../PersonFeedFields';

interface PublisherPeopleSectionProps {
  publisherFeed: PublisherFeed;
  dispatch: React.Dispatch<FeedAction>;
}

/**
 * The <podcast:person> tags of a publisher or person feed's channel. MSP always
 * kept them on import, but had no editor for them. Two uses (see
 * docs/superpowers/specs/2026-12-12-person-feeds-design.md):
 * - a band's publisher feed names its members, each with the feedGuid of the
 *   member's person feed (the musicindex hybrid model; beyond #800 as written);
 * - a person feed describes the person, as David Marzal's test feed does.
 * Beta: shown with Show Beta Features on, or when the feed already has people.
 */
export function PublisherPeopleSection({ publisherFeed, dispatch }: PublisherPeopleSectionProps) {
  const { showBeta } = useExperimental();
  const persons = publisherFeed.persons;
  if (!showBeta && persons.length === 0) return null;

  const isPersonFeed = publisherFeed.medium === 'person';
  const setPersons = (next: Person[]) => dispatch({ type: 'UPDATE_PUBLISHER_FEED', payload: { persons: next } });
  const update = (index: number, person: Person) => setPersons(persons.map((p, i) => (i === index ? person : p)));

  return (
    <Section title={isPersonFeed ? 'The Person' : 'People / Band Members'} icon="&#128100;">
      <p style={{ color: 'var(--text-secondary)', fontSize: '14px', marginBottom: '12px' }}>
        <BetaTag />{' '}
        {isPersonFeed
          ? 'The person this feed stands for, as a podcast:person tag.'
          : 'For a band: name each member. Add a member\'s person feed so apps can link the member page.'}
      </p>
      <div className="repeatable-list">
        {persons.map((person, personIndex) => (
          <div key={personIndex} className="repeatable-item">
            <div className="repeatable-item-content">
              <div className="form-grid">
                <div className="form-group">
                  <label className="form-label">Name<InfoIcon text={FIELD_INFO.personName} /></label>
                  <input
                    type="text"
                    className="form-input"
                    placeholder="Person name"
                    value={person.name || ''}
                    onChange={e => update(personIndex, { ...person, name: e.target.value })}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">Website<InfoIcon text={FIELD_INFO.personHref} /></label>
                  <input
                    type="url"
                    className="form-input"
                    placeholder="https://..."
                    value={person.href || ''}
                    onChange={e => update(personIndex, { ...person, href: e.target.value })}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">Photo URL<InfoIcon text={FIELD_INFO.personImg} /></label>
                  <input
                    type="url"
                    className="form-input"
                    placeholder="https://..."
                    value={person.img || ''}
                    onChange={e => update(personIndex, { ...person, img: e.target.value })}
                  />
                </div>
                {/* A person feed's own tag needs no link to itself; an imported value is still shown. */}
                {(!isPersonFeed || person.feedGuid || person.feedUrl) && (
                  <PersonFeedFields person={person} onChange={next => update(personIndex, next)} />
                )}
              </div>
              <div style={{ marginTop: '12px' }}>
                <label className="form-label">Roles<InfoIcon text={FIELD_INFO.personRole} /></label>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginBottom: '8px' }}>
                  {person.roles.map((role, roleIndex) => (
                    <div key={roleIndex} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' }}>
                      <select
                        className="form-select"
                        aria-label="Role group"
                        style={{ minWidth: '180px' }}
                        value={role.group}
                        onChange={e => {
                          const group = e.target.value as PersonGroup;
                          const roles = person.roles.map((r, i) =>
                            i === roleIndex ? { group, role: PERSON_ROLES[group]?.[0]?.value || 'band' } : r
                          );
                          update(personIndex, { ...person, roles });
                        }}
                      >
                        {[...PERSON_GROUPS.map(g => g.value), ...(PERSON_GROUPS.some(g => g.value === role.group) ? [] : [role.group])].map(g => (
                          <option key={g} value={g}>{PERSON_GROUPS.find(x => x.value === g)?.label ?? g}</option>
                        ))}
                      </select>
                      <select
                        className="form-select"
                        aria-label="Role"
                        style={{ minWidth: '200px' }}
                        value={role.role}
                        onChange={e => {
                          const roles = person.roles.map((r, i) => (i === roleIndex ? { ...r, role: e.target.value } : r));
                          update(personIndex, { ...person, roles });
                        }}
                      >
                        {/* An imported role outside MSP's list stays selectable, so it is never rewritten. */}
                        {[...(PERSON_ROLES[role.group] || PERSON_ROLES.music)]
                          .concat((PERSON_ROLES[role.group] || PERSON_ROLES.music).some(r => r.value === role.role) ? [] : [{ value: role.role, label: role.role }])
                          .map(r => (
                            <option key={r.value} value={r.value}>{r.label}</option>
                          ))}
                      </select>
                      {person.roles.length > 1 && (
                        <button
                          className="btn btn-icon btn-danger"
                          title="Remove role"
                          onClick={() => update(personIndex, { ...person, roles: person.roles.filter((_, i) => i !== roleIndex) })}
                        >
                          &#10005;
                        </button>
                      )}
                    </div>
                  ))}
                </div>
                <button
                  className="btn btn-secondary btn-small"
                  onClick={() => update(personIndex, { ...person, roles: [...person.roles, createEmptyPersonRole()] })}
                >
                  + Add Role
                </button>
              </div>
            </div>
            <div className="repeatable-item-actions">
              <button
                className="btn btn-icon btn-danger"
                title="Remove person"
                onClick={() => setPersons(persons.filter((_, i) => i !== personIndex))}
              >
                &#10005;
              </button>
            </div>
          </div>
        ))}
        {showBeta && (
          <button
            className="add-item-btn"
            onClick={() => setPersons([...persons, { ...createEmptyPerson(), npub: undefined }])}
          >
            + Add {isPersonFeed ? 'Person' : 'Member'}
          </button>
        )}
      </div>
    </Section>
  );
}
