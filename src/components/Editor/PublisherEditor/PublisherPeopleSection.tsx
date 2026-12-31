import type { Person, PersonGroup, PublisherFeed } from '../../../types/feed';
import { createEmptyPerson, createEmptyPersonRole, firstPersonRole, personGroupSelect, personRoleSelect } from '../../../types/feed';
import type { FeedAction } from '../../../store/feedStore';
import { FIELD_INFO } from '../../../data/fieldInfo';
import { useExperimental } from '../../../store/experimentalStore';
import { FieldLabel } from '../../FieldLabel';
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
          <div key={personIndex} className="repeatable-item" role="group" aria-label={`Person ${personIndex + 1}`}>
            <div className="repeatable-item-content">
              <div className="form-grid">
                <div className="form-group">
                  <FieldLabel htmlFor={`publisher-person-${personIndex}-name`} info={FIELD_INFO.personName}>Name</FieldLabel>
                  <input
                    id={`publisher-person-${personIndex}-name`}
                    type="text"
                    className="form-input"
                    placeholder="Person name"
                    value={person.name || ''}
                    onChange={e => update(personIndex, { ...person, name: e.target.value })}
                  />
                </div>
                <div className="form-group">
                  <FieldLabel htmlFor={`publisher-person-${personIndex}-href`} info={FIELD_INFO.personHref}>Website</FieldLabel>
                  <input
                    id={`publisher-person-${personIndex}-href`}
                    type="url"
                    className="form-input"
                    placeholder="https://..."
                    value={person.href || ''}
                    onChange={e => update(personIndex, { ...person, href: e.target.value })}
                  />
                </div>
                <div className="form-group">
                  <FieldLabel htmlFor={`publisher-person-${personIndex}-img`} info={FIELD_INFO.personImg}>Photo URL</FieldLabel>
                  <input
                    id={`publisher-person-${personIndex}-img`}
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
                <FieldLabel info={FIELD_INFO.personRole}>Roles</FieldLabel>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginBottom: '8px' }}>
                  {person.roles.map((role, roleIndex) => (
                    <div key={roleIndex} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' }}>
                      <select
                        className="form-select"
                        aria-label="Role group"
                        style={{ minWidth: '180px' }}
                        value={personGroupSelect(role.group).value}
                        onChange={e => {
                          const group = e.target.value as PersonGroup;
                          const roles = person.roles.map((r, i) =>
                            i === roleIndex ? { group, role: firstPersonRole(group) } : r
                          );
                          update(personIndex, { ...person, roles });
                        }}
                      >
                        {personGroupSelect(role.group).options.map(g => (
                          <option key={g.value} value={g.value}>{g.label}</option>
                        ))}
                      </select>
                      <select
                        className="form-select"
                        aria-label="Role"
                        style={{ minWidth: '200px' }}
                        value={personRoleSelect(role.group, role.role).value}
                        onChange={e => {
                          const roles = person.roles.map((r, i) => (i === roleIndex ? { ...r, role: e.target.value } : r));
                          update(personIndex, { ...person, roles });
                        }}
                      >
                        {personRoleSelect(role.group, role.role).options.map(r => (
                          <option key={r.value} value={r.value}>{r.label}</option>
                        ))}
                      </select>
                      {person.roles.length > 1 && (
                        <button
                          className="btn btn-icon btn-danger"
                          title="Remove role"
                          aria-label={`Remove role ${roleIndex + 1}`}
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
                aria-label={`Remove person ${personIndex + 1}`}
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
