import { normalizeName } from './name.util.js';

describe('normalizeName', () => {
  it('trims, collapses whitespace and lowercases', () => {
    expect(normalizeName('  Work   Notes ')).toBe('work notes');
  });

  it('is idempotent', () => {
    expect(normalizeName(normalizeName('  TODO '))).toBe('todo');
  });
});
