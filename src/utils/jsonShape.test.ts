import { describe, expect, it } from 'vitest';
import { fieldLabel, readShape, type JsonSchema } from './jsonShape';

const SCHEMA: JsonSchema = {
  type: 'object', title: 'The request', additionalProperties: false, required: ['name', 'songs'],
  properties: {
    name: { type: 'string', maxLength: 10, title: 'Name', description: 'Your name.' },
    note: { type: ['string', 'null'], title: 'Note' },
    songs: {
      type: 'array', minItems: 1, maxItems: 2, title: 'Songs',
      items: {
        type: 'object', title: 'Song', additionalProperties: false, required: ['title', 'note'],
        properties: {
          title: { type: 'string', title: 'Title' },
          note: { type: ['string', 'null'], title: 'Note' },
          percent: { type: 'integer', minimum: 1, maximum: 100, title: 'Percent' }
        }
      }
    },
    links: { type: 'array', title: 'Links', items: { type: 'string', title: 'Link' } }
  }
};
const read = (input: unknown) => readShape(input, SCHEMA);
const codes = (input: unknown) => read(input).issues.map(({ field, code }) => `${field} ${code}`);
const good = { name: 'Ana', songs: [{ title: 'One', note: null }] };

describe('readShape', () => {
  it('gives back a correct request, with the text trimmed', () => {
    expect(read({ ...good, name: '  Ana ' })).toEqual({ value: good, issues: [] });
  });

  it('reports every mistake at once, each with its path', () => {
    expect(codes({ name: 'x'.repeat(11), songs: [{ title: 'One', note: null }, { title: 3, percent: 101 }], more: 1 })).toEqual([
      'more unknown_field', 'name too_long', 'songs[1].title wrong_type', 'songs[1].note missing', 'songs[1].percent out_of_range'
    ]);
  });

  it('names the song and the field in the message', () => {
    const [issue] = read({ name: 'Ana', songs: [{ title: 'One', note: null }, { title: ' ', note: null }] }).issues;
    expect(issue).toEqual({ field: 'songs[1].title', code: 'missing', message: 'Song 2: Title is missing.' });
    expect(fieldLabel(SCHEMA, 'songs[1].title')).toBe('Song 2: Title');
    expect(read({ songs: good.songs }).issues[0].message).toBe('Name is missing. Your name.');
  });

  it('takes null as "nothing" for a field that cannot be null', () => {
    expect(codes({ ...good, name: null })).toEqual(['name missing']);
    expect(codes({ ...good, links: null })).toEqual([]);
  });

  it('tells null from a missing field where null has a meaning', () => {
    expect(codes({ name: 'Ana', songs: [{ title: 'One' }] })).toEqual(['songs[0].note missing']);
    // An empty text is not null: it is most likely a value that got lost.
    expect(codes({ name: 'Ana', songs: [{ title: 'One', note: '' }] })).toEqual(['songs[0].note missing']);
  });

  it('checks the entries of a list', () => {
    expect(codes({ ...good, links: ['a', '', null, 4] })).toEqual(['links[1] missing', 'links[2] missing', 'links[3] wrong_type']);
    expect(codes({ ...good, songs: [] })).toEqual(['songs missing']);
    expect(codes({ ...good, songs: Array(3).fill(good.songs[0]) })).toEqual(['songs too_many']);
  });

  it.each([null, undefined, 'text', 7, []])('refuses %j as a request', input => {
    expect(codes(input)).toContain(' wrong_type');
  });

  it('reads own fields only, and no prototype', () => {
    const { value, issues } = read(JSON.parse('{"__proto__":{"name":"Eve"},"songs":[{"title":"One","note":null}]}'));
    expect(issues.map(issue => issue.field)).toEqual(['__proto__', 'name']);
    expect((value as { name?: string }).name).toBeUndefined();
    expect(({} as { name?: string }).name).toBeUndefined();
  });

  it('takes out characters that XML forbids', () => {
    expect((read({ ...good, name: 'A\u0000n\u000ba' }).value as { name: string }).name).toBe('Ana');
  });

  it('stops at 200 issues', () => {
    const junk = Object.fromEntries(Array.from({ length: 5000 }, (_, i) => [`k${i}`, 1]));
    expect(read(junk).issues.length).toBeLessThanOrEqual(200);
  });
});
