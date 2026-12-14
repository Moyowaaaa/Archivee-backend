export class InvalidUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidUrlError';
  }
}

const SUPPORTED_PROTOCOLS = new Set(['http:', 'https:']);

/**
 * Query parameters that never identify a resource on their own.
 * Removing them is safe and improves deduplication.
 */
const TRACKING_PARAMS = new Set([
  'fbclid',
  'gclid',
  'dclid',
  'gbraid',
  'wbraid',
  'msclkid',
  'mc_cid',
  'mc_eid',
  'igshid',
  'yclid',
  '_ga',
  '_gl',
  'ref_src',
  'ref_url',
  'spm',
]);

function isTrackingParam(name: string): boolean {
  return TRACKING_PARAMS.has(name.toLowerCase()) || name.toLowerCase().startsWith('utm_');
}

/**
 * Validates a user-supplied URL and returns a conservative canonical form
 * used for duplicate detection. The original URL must still be stored
 * separately by the caller.
 *
 * Kept conservative on purpose: query parameters are preserved (minus
 * tracking parameters) because many URLs identify their resource by them.
 */
export function normalizeUrl(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) throw new InvalidUrlError('URL must not be empty');
  if (trimmed.length > 2048) throw new InvalidUrlError('URL is too long');

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new InvalidUrlError('URL is not valid');
  }

  if (!SUPPORTED_PROTOCOLS.has(url.protocol)) {
    throw new InvalidUrlError('Only http and https URLs are supported');
  }
  if (!url.hostname) throw new InvalidUrlError('URL must include a host');

  url.hostname = url.hostname.toLowerCase();

  // Strip default ports (http :80, https :443) — URL already does this for
  // most cases, but keep it explicit for clarity.
  if (
    (url.protocol === 'http:' && url.port === '80') ||
    (url.protocol === 'https:' && url.port === '443')
  ) {
    url.port = '';
  }

  // Fragments never identify the server resource.
  url.hash = '';

  // Drop tracking parameters, keep everything else, preserve order.
  const kept: [string, string][] = [];
  for (const [key, value] of url.searchParams) {
    if (!isTrackingParam(key)) kept.push([key, value]);
  }
  url.search = '';
  for (const [key, value] of kept) url.searchParams.append(key, value);

  // Trailing slash: "/path/" and "/path" address the same resource in
  // virtually every server. Keep the root path as "/".
  if (url.pathname.length > 1) {
    url.pathname = url.pathname.replace(/\/+$/, '');
  }

  return url.toString();
}

export function isSupportedUrl(input: string): boolean {
  try {
    normalizeUrl(input);
    return true;
  } catch {
    return false;
  }
}
