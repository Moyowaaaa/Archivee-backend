import { InvalidUrlError, isSupportedUrl, normalizeUrl } from './url.util.js';

describe('normalizeUrl', () => {
  it('lowercases the host and strips default ports', () => {
    expect(normalizeUrl('HTTPS://Example.COM:443/Path')).toBe('https://example.com/Path');
    expect(normalizeUrl('http://example.com:80/a')).toBe('http://example.com/a');
  });

  it('keeps non-default ports', () => {
    expect(normalizeUrl('http://example.com:8080/a')).toBe('http://example.com:8080/a');
  });

  it('drops fragments', () => {
    expect(normalizeUrl('https://example.com/article#section-2')).toBe('https://example.com/article');
  });

  it('removes tracking parameters and keeps meaningful ones', () => {
    expect(
      normalizeUrl('https://example.com/watch?v=abc123&utm_source=twitter&utm_medium=social&fbclid=xyz'),
    ).toBe('https://example.com/watch?v=abc123');
  });

  it('keeps query parameters that identify the resource', () => {
    expect(normalizeUrl('https://example.com/s?q=hello&page=2')).toBe('https://example.com/s?q=hello&page=2');
  });

  it('preserves parameter order', () => {
    expect(normalizeUrl('https://example.com/x?b=2&a=1')).toBe('https://example.com/x?b=2&a=1');
  });

  it('strips trailing slashes but keeps the root path', () => {
    expect(normalizeUrl('https://example.com/')).toBe('https://example.com/');
    expect(normalizeUrl('https://example.com/a/b/')).toBe('https://example.com/a/b');
    expect(normalizeUrl('https://example.com/a/b///')).toBe('https://example.com/a/b');
  });

  it('is idempotent', () => {
    const once = normalizeUrl('https://Example.com/a/?utm_source=x#frag');
    expect(normalizeUrl(once)).toBe(once);
  });

  it('rejects unsupported protocols', () => {
    expect(() => normalizeUrl('ftp://example.com/file')).toThrow(InvalidUrlError);
    expect(() => normalizeUrl('javascript:alert(1)')).toThrow(InvalidUrlError);
    expect(() => normalizeUrl('data:text/html,<h1>x</h1>')).toThrow(InvalidUrlError);
    expect(() => normalizeUrl('file:///etc/passwd')).toThrow(InvalidUrlError);
  });

  it('rejects malformed, empty and overly long input', () => {
    expect(() => normalizeUrl('not a url')).toThrow(InvalidUrlError);
    expect(() => normalizeUrl('   ')).toThrow(InvalidUrlError);
    expect(() => normalizeUrl('https://example.com/' + 'a'.repeat(3000))).toThrow(InvalidUrlError);
  });

  it('isSupportedUrl mirrors normalisation', () => {
    expect(isSupportedUrl('https://example.com')).toBe(true);
    expect(isSupportedUrl('javascript:void(0)')).toBe(false);
  });
});
