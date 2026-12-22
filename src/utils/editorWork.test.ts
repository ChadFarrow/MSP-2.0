import { describe, expect, it } from 'vitest';
import { createEmptyAlbum, createEmptyPerson, createEmptyPublisherFeed, createEmptyRemoteItem } from '../types/feed';
import { hasEditorWork } from './editorWork';

const stored = <T,>(feed: T): T => JSON.parse(JSON.stringify(feed));

describe('hasEditorWork', () => {
  it('sees none in the drafts of an editor that was only opened', () => {
    expect(hasEditorWork(null, null)).toBe(false);
    expect(hasEditorWork(stored(createEmptyAlbum()), stored(createEmptyPublisherFeed()))).toBe(false);
    expect(hasEditorWork({ ...createEmptyAlbum(), tracks: [] }, null)).toBe(false);
  });
  it.each([
    { title: 'Low Tide' }, { author: 'The Paper Lanterns' }, { description: 'Songs.' }, { imageUrl: 'https://band.example/a.jpg' },
    { explicit: true }, { language: 'de' }, { funding: [{ url: 'https://band.example', text: '' }] }, { persons: [{ ...createEmptyPerson(), name: 'Mia' }] },
    { value: { ...createEmptyAlbum().value, recipients: [{ name: '', address: 'mia@wallet.example', split: 98, type: 'lnaddress' as const }] } },
    { tracks: [{ ...createEmptyAlbum().tracks[0], description: 'One line.' }] }
  ])('sees it in an album with %o', change => {
    expect(hasEditorWork(stored({ ...createEmptyAlbum(), ...change }), null)).toBe(true);
  });
  it('sees it in a publisher feed', () => {
    expect(hasEditorWork(null, { ...createEmptyPublisherFeed(), description: 'A label.' })).toBe(true);
    expect(hasEditorWork(null, { ...createEmptyPublisherFeed(), remoteItems: [{ ...createEmptyRemoteItem(), feedGuid: 'x' }] })).toBe(true);
  });
});
