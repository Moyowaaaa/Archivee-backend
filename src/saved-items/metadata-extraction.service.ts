import { Injectable, UnprocessableEntityException } from '@nestjs/common';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { ContentType, ExtractionStatus, SnapshotType } from '../generated/prisma/client.js';
import { PrismaService } from '../database/prisma.service.js';
import { LocalSnapshotService } from './local-snapshot.service.js';
import type { MetadataPreviewDto } from './dto/preview.dto.js';

const MAX_REDIRECTS = 5;
const MAX_BYTES = 1_000_000;
const MAX_ASSET_BYTES = 10_000_000;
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
  const fromCode = (match: string, code: number) => (code <= 0x10ffff ? String.fromCodePoint(code) : match);
  return value
    .replace(/&#x([0-9a-f]+);/gi, (match, hex: string) => fromCode(match, parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (match, digits: string) => fromCode(match, Number(digits)))
    .replace(/&quot;/gi, '"').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ').trim();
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

async function readBinaryBody(response: Response): Promise<Uint8Array> {
  const length = Number(response.headers.get('content-length') ?? 0);
  if (length > MAX_ASSET_BYTES) throw new Error('Asset is too large to archive safely');
  const buffer = new Uint8Array(await response.arrayBuffer());
  if (buffer.byteLength > MAX_ASSET_BYTES) throw new Error('Asset is too large to archive safely');
  return buffer;
}

@Injectable()
export class MetadataExtractionService {
  constructor(private readonly prisma: PrismaService, private readonly snapshots: LocalSnapshotService) {}

  /** One extraction attempt. Failures throw; the queue decides whether to retry. */
  async extract(userId: string, savedItemId: string): Promise<void> {
    const item = await this.prisma.savedItem.findFirst({ where: { id: savedItemId, userId }, select: { originalUrl: true } });
    if (!item) return;

    const { asset, ...metadata } = await this.fetchMetadata(item.originalUrl);
    await this.prisma.savedItem.updateMany({
      where: { id: savedItemId, userId },
      data: { ...metadata, extractionStatus: ExtractionStatus.COMPLETED, extractionError: null, extractionNextAttemptAt: null },
    });
    if (metadata.readerContent) await this.snapshots.saveReaderContent(userId, savedItemId, metadata.readerContent);
    if (asset) await this.snapshots.saveBinary(userId, savedItemId, asset.type, asset.bytes, asset.mimeType);
  }

  /** What the save dialog shows before anything is stored. Downloads no assets. */
  async preview(url: string): Promise<MetadataPreviewDto> {
    let found: Awaited<ReturnType<MetadataExtractionService['fetchMetadata']>>;
    try {
      found = await this.fetchMetadata(url, false);
    } catch {
      throw new UnprocessableEntityException('No preview is available for this link');
    }
    const words = found.readerContent?.split(/\s+/).length ?? 0;
    return {
      title: found.title ?? null,
      siteName: found.siteName ?? null,
      description: found.description ?? null,
      thumbnailUrl: found.thumbnailUrl ?? null,
      contentType: found.contentType ?? ContentType.WEBSITE,
      readMinutes: words >= 200 ? Math.round(words / 220) || 1 : null,
    };
  }

  private async fetchMetadata(input: string, archive = true): Promise<{ title?: string; description?: string; readerContent?: string; siteName?: string; faviconUrl?: string; thumbnailUrl?: string; contentType?: ContentType; asset?: { type: SnapshotType; bytes: Uint8Array; mimeType: string } }> {
    let current = new URL(input);
    let response: Response | null = null;
    for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
      if (!['http:', 'https:'].includes(current.protocol)) throw new Error('Only http and https redirects are allowed');
      await assertPublicHost(current);
      // The signal stays armed while the body is read, so a slow source cannot hold a worker.
      response = await fetch(current, { redirect: 'manual', headers: { 'user-agent': USER_AGENT, accept: 'text/html,application/xhtml+xml,application/pdf,image/*,*/*;q=0.1' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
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
    if (!archive && !contentTypeHeader.includes('html')) await response.body?.cancel();
    if (contentTypeHeader.includes('application/pdf')) return { siteName: current.hostname, contentType: ContentType.DOCUMENT, faviconUrl: `${current.origin}/favicon.ico`, asset: archive ? { type: SnapshotType.PDF, bytes: await readBinaryBody(response), mimeType: 'application/pdf' } : undefined };
    if (contentTypeHeader.startsWith('image/')) return { siteName: current.hostname, contentType: ContentType.IMAGE, faviconUrl: `${current.origin}/favicon.ico`, thumbnailUrl: current.toString(), asset: archive ? { type: SnapshotType.IMAGE, bytes: await readBinaryBody(response), mimeType: contentTypeHeader.split(';')[0] } : undefined };
    if (!contentTypeHeader.includes('html')) return { siteName: current.hostname, faviconUrl: `${current.origin}/favicon.ico` };
    const html = await readBody(response);
    const title = metaValue(html, ['og:title', 'twitter:title']) ?? htmlTitle(html);
    const description = metaValue(html, ['description', 'og:description', 'twitter:description']);
    const image = metaValue(html, ['og:image:secure_url', 'og:image', 'twitter:image', 'twitter:image:src']) ?? linkImage(html);
    let asset: { type: SnapshotType; bytes: Uint8Array; mimeType: string } | undefined;
    if (image && archive) {
      try { asset = await this.fetchAsset(new URL(image, current).toString()); } catch { /* image archival is best effort */ }
    }
    return { title: title || undefined, description: description || undefined, readerContent: readerText(html) ?? undefined, siteName: metaValue(html, ['og:site_name']) ?? current.hostname, faviconUrl: `${current.origin}/favicon.ico`, thumbnailUrl: image ? new URL(image, current).toString() : undefined, contentType: ContentType.ARTICLE, asset };
  }

  private async fetchAsset(input: string): Promise<{ type: SnapshotType; bytes: Uint8Array; mimeType: string }> {
    let current = new URL(input);
    for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
      await assertPublicHost(current);
      const response = await fetch(current, { redirect: 'manual', headers: { 'user-agent': USER_AGENT, accept: 'image/*' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location || redirects === MAX_REDIRECTS) throw new Error('Too many asset redirects');
        current = new URL(location, current);
        continue;
      }
      if (!response.ok) throw new Error(`Asset returned HTTP ${response.status}`);
      const mimeType = response.headers.get('content-type')?.split(';')[0].toLowerCase() ?? '';
      if (!mimeType.startsWith('image/')) throw new Error('Thumbnail is not an image');
      return { type: SnapshotType.IMAGE, bytes: await readBinaryBody(response), mimeType };
    }
    throw new Error('Unable to fetch asset');
  }
}

