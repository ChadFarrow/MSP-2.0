import { describe, expect, it } from 'vitest';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { DEFAULT_SUGGESTED_AMOUNT } from '../src/types/feed';
import handler from './example-feed.js';

describe('GET /api/example-feed', () => {
  // api/ cannot import from src/, so the feed holds its own copy of the value.
  it('shows the suggested payment that MSP writes', () => {
    let body = '';
    const res = {
      setHeader: () => res,
      status: () => res,
      send: (xml: string) => { body = xml; return res; },
    };
    handler({ method: 'GET' } as VercelRequest, res as unknown as VercelResponse);

    const amounts = [...body.matchAll(/suggested="([^"]*)"/g)].map(m => m[1]);
    expect(amounts).toEqual(Array(4).fill(DEFAULT_SUGGESTED_AMOUNT));
  });
});
