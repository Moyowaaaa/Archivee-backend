import { Injectable } from '@nestjs/common';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { ContentType, ExtractionStatus } from '../generated/prisma/client.js';
import { PrismaService } from '../database/prisma.service.js';

const MAX_REDIRECTS = 5;
const MAX_BYTES = 1_000_000;
const TIMEOUT_MS = 10_000;
const USER_AGENT = 'ArchiveMetadataBot/1.0 (+https://archive.local)';

function ipv4IsPrivate(value: string): boolean {
  const parts = value.split('.').map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return true;
  const [a, b] = parts;
  return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0) || (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) || a >= 224;
}

function ipv6IsPrivate(value: string): boolean {
  const normalized = value.toLowerCase();
  return normalized === '::' || normalized === '::1' || normalized.startsWith('fc') ||
    normalized.startsWith('fd') || /^fe[89ab]/.test(normalized) ||
    normalized.startsWith('::ffff:') && ipv4IsPrivate(normalized.slice(7));
}

async function assertPublicHost(url: URL): Promise<void> {
  const hostname = url.hostname.toLowerCase().replace(/\.$/, '');
  if (hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local') || hostname.endsWith('.internal')) {
    throw new Error('Private hostnames are not allowed');
  }
  if (isIP(hostname) === 4 && ipv4IsPrivate(hostname)) throw new Error('Private IP addresses are not allowed');
  if (isIP(hostname) === 6 && ipv6IsPrivate(hostname)) throw new Error('Private IP addresses are not allowed');
  const addresses = await lookup(hostname, { all: true, verbatim: true });
  if (!addresses.length || addresses.some((address) => address.family === 4 ? ipv4IsPrivate(address.address) : ipv6IsPrivate(address.address))) {
    throw new Error('Host resolves to a private address');
  }
}

function decodeHtml(value: string): string {
  return value.replace(/&amp;/gi, '&').replace(/&quot;/gi, '"').replace(/&#39;/gi, "'").replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/\s+/g, ' ').trim();
}

function attribute(tag: string, name: string): string | null {
  const match = new RegExp(`${name}\\s*=\\s*["']([^"']*)["']`, 'i').exec(tag);
  return match?.[1] ? decodeHtml(match[1]) : null;
}

function metaValue(html: string, names: string[]): string | null {
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    const key = attribute(tag, 'property') ?? attribute(tag, 'name') ?? attribute(tag, 'itemprop');
    if (key && names.includes(key.toLowerCase())) return attribute(tag, 'content');
  }
  return null;
}

function htmlTitle(html: string): string | null {
  const match = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  return match?.[1] ? decodeHtml(match[1].replace(/<[^>]+>/g, '')) : null;
}

function linkImage(html: string): string | null {
  for (const tag of html.match(/<link\b[^>]*>/gi) ?? []) {
    const rel = attribute(tag, 'rel')?.toLowerCase().split(/\s+/) ?? [];
    if (rel.includes('image_src')) return attribute(tag, 'href');
  }
  return null;
}

function readerText(html: string): string | null {
  const source = /<article\b[^>]*>[\s\S]*?<\/article>/i.exec(html)?.[0]
    ?? /<main\b[^>]*>[\s\S]*?<\/main>/i.exec(html)?.[0]
    ?? /<body\b[^>]*>[\s\S]*?<\/body>/i.exec(html)?.[0]
    ?? html;
  const text = source
    .replace(/<(script|style|noscript|svg|nav|footer|header|aside)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h1|h2|h3|h4|blockquote|pre|section)>/gi, '\n\n')
    .replace(/<[^>]+>/g, ' ');
  const lines = decodeHtml(text)
    .split(/\n{2,}/)
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter((line) => line.length > 0);
  const result = lines.join('\n\n').slice(0, 100_000).trim();
  return result || null;
}

async function readBody(response: Response): Promise<string> {
  const length = Number(response.headers.get('content-length') ?? 0);
  if (length > MAX_BYTES) throw new Error('Response is too large to extract safely');
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const next = await reader.read();
    if (next.done) break;
    total += next.value.byteLength;
    if (total > MAX_BYTES) {
      await reader.cancel();
      throw new Error('Response is too large to extract safely');
    }
    chunks.push(next.value);
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { merged.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder().decode(merged);
}

@Injectable()
export class MetadataExtractionService {
  constructor(private readonly prisma: PrismaService) {}

  async extract(userId: string, savedItemId: string): Promise<void> {
    const claimed = await this.prisma.savedItem.updateMany({ where: { id: savedItemId, userId }, data: { extractionStatus: ExtractionStatus.EXTRACTING, extractionError: null } });
    if (claimed.count === 0) return;
    const item = await this.prisma.savedItem.findFirst({ where: { id: savedItemId, userId }, select: { originalUrl: true } });
    if (!item) return;

    try {
      const result = await this.fetchMetadata(item.originalUrl);
      await this.prisma.savedItem.update({ where: { id: savedItemId }, data: { ...result, extractionStatus: ExtractionStatus.COMPLETED, extractionError: null } });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Metadata extraction failed';
      await this.prisma.savedItem.update({ where: { id: savedItemId }, data: { extractionStatus: ExtractionStatus.FAILED, extractionError: message.slice(0, 1000) } });
    }
  }

  private async fetchMetadata(input: string): Promise<{ title?: string; description?: string; readerContent?: string; siteName?: string; faviconUrl?: string; thumbnailUrl?: string; contentType?: ContentType }> {
    let current = new URL(input);
    let response: Response | null = null;
    for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
      if (!['http:', 'https:'].includes(current.protocol)) throw new Error('Only http and https redirects are allowed');
      await assertPublicHost(current);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
      try { response = await fetch(current, { redirect: 'manual', headers: { 'user-agent': USER_AGENT, accept: 'text/html,application/xhtml+xml,application/pdf,image/*,*/*;q=0.1' }, signal: controller.signal }); }
      finally { clearTimeout(timer); }
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location || redirects === MAX_REDIRECTS) throw new Error('Too many redirects');
        current = new URL(location, current);
        continue;
      }
      break;
    }
    if (!response?.ok) throw new Error(`Source returned HTTP ${response?.status ?? 0}`);
    const contentTypeHeader = response.headers.get('content-type')?.toLowerCase() ?? '';
    if (contentTypeHeader.includes('application/pdf')) return { siteName: current.hostname, contentType: ContentType.DOCUMENT, faviconUrl: `${current.origin}/favicon.ico` };
    if (contentTypeHeader.startsWith('image/')) return { siteName: current.hostname, contentType: ContentType.IMAGE, faviconUrl: `${current.origin}/favicon.ico`, thumbnailUrl: current.toString() };
    if (!contentTypeHeader.includes('html')) return { siteName: current.hostname, faviconUrl: `${current.origin}/favicon.ico` };
    const html = await readBody(response);
    const title = metaValue(html, ['og:title', 'twitter:title']) ?? htmlTitle(html);
    const description = metaValue(html, ['description', 'og:description', 'twitter:description']);
    const image = metaValue(html, ['og:image:secure_url', 'og:image', 'twitter:image', 'twitter:image:src']) ?? linkImage(html);
    return { title: title || undefined, description: description || undefined, readerContent: readerText(html) ?? undefined, siteName: metaValue(html, ['og:site_name']) ?? current.hostname, faviconUrl: `${current.origin}/favicon.ico`, thumbnailUrl: image ? new URL(image, current).toString() : undefined, contentType: ContentType.ARTICLE };
  }
}

