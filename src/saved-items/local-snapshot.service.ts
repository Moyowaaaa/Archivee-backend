import { Injectable } from '@nestjs/common';
import { mkdir, readFile, rm, rename, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { SnapshotStatus, SnapshotType } from '../generated/prisma/client.js';
import { PrismaService } from '../database/prisma.service.js';

@Injectable()
export class LocalSnapshotService {
  private readonly root = resolve(process.env.STORAGE_ROOT ?? join(process.cwd(), 'storage'));

  constructor(private readonly prisma: PrismaService) {}

  async saveReaderContent(userId: string, savedItemId: string, content: string): Promise<void> {
    const storageKey = join(userId, savedItemId, 'reader.txt');
    const absolutePath = this.pathFor(storageKey);
    const temporaryPath = `${absolutePath}.tmp`;
    await mkdir(join(this.root, userId, savedItemId), { recursive: true });
    await writeFile(temporaryPath, content, 'utf8');
    await rename(temporaryPath, absolutePath);

    const existing = await this.prisma.contentSnapshot.findFirst({
      where: { savedItemId, snapshotType: SnapshotType.READER_CONTENT },
      orderBy: { createdAt: 'desc' },
    });
    const data = {
      storageKey,
      capturedAt: new Date(),
      status: SnapshotStatus.COMPLETED,
      metadata: { format: 'text/plain', characters: content.length },
    };
    if (existing) await this.prisma.contentSnapshot.update({ where: { id: existing.id }, data });
    else await this.prisma.contentSnapshot.create({ data: { savedItemId, snapshotType: SnapshotType.READER_CONTENT, ...data } });
  }

  async readReaderContent(userId: string, savedItemId: string): Promise<{ content: string; capturedAt: Date | null } | null> {
    const snapshot = await this.prisma.contentSnapshot.findFirst({
      where: { savedItemId, snapshotType: SnapshotType.READER_CONTENT, status: SnapshotStatus.COMPLETED },
      orderBy: { createdAt: 'desc' },
    });
    if (!snapshot?.storageKey) return null;
    try {
      return { content: await readFile(this.pathFor(snapshot.storageKey), 'utf8'), capturedAt: snapshot.capturedAt };
    } catch {
      await this.prisma.contentSnapshot.update({ where: { id: snapshot.id }, data: { status: SnapshotStatus.FAILED } });
      return null;
    }
  }

  async saveBinary(userId: string, savedItemId: string, type: SnapshotType, bytes: Uint8Array, mimeType: string): Promise<void> {
    const extension = mimeType.includes('pdf') ? 'pdf' : mimeType.split('/')[1]?.split('+')[0] || 'bin';
    const filename = type === SnapshotType.IMAGE ? `asset.${extension}` : `document.${extension}`;
    const storageKey = join(userId, savedItemId, filename);
    const absolutePath = this.pathFor(storageKey);
    await mkdir(join(this.root, userId, savedItemId), { recursive: true });
    await writeFile(absolutePath, bytes);
    const existing = await this.prisma.contentSnapshot.findFirst({ where: { savedItemId, snapshotType: type }, orderBy: { createdAt: 'desc' } });
    const data = { storageKey, capturedAt: new Date(), status: SnapshotStatus.COMPLETED, metadata: { format: mimeType, bytes: bytes.byteLength } };
    if (existing) await this.prisma.contentSnapshot.update({ where: { id: existing.id }, data });
    else await this.prisma.contentSnapshot.create({ data: { savedItemId, snapshotType: type, ...data } });
  }

  async readAsset(savedItemId: string): Promise<{ bytes: Buffer; mimeType: string } | null> {
    const snapshot = await this.prisma.contentSnapshot.findFirst({
      where: { savedItemId, snapshotType: { in: [SnapshotType.IMAGE, SnapshotType.PDF] }, status: SnapshotStatus.COMPLETED },
      orderBy: { createdAt: 'desc' },
    });
    if (!snapshot?.storageKey) return null;
    try {
      const metadata = snapshot.metadata && typeof snapshot.metadata === 'object' && !Array.isArray(snapshot.metadata) ? snapshot.metadata as { format?: unknown } : {};
      return { bytes: await readFile(this.pathFor(snapshot.storageKey)), mimeType: typeof metadata.format === 'string' ? metadata.format : 'application/octet-stream' };
    } catch {
      await this.prisma.contentSnapshot.update({ where: { id: snapshot.id }, data: { status: SnapshotStatus.FAILED } });
      return null;
    }
  }

  async removeItem(userId: string, savedItemId: string): Promise<void> {
    await rm(this.pathFor(join(userId, savedItemId)), { recursive: true, force: true });
  }

  private pathFor(storageKey: string): string {
    const absolute = resolve(this.root, storageKey);
    const relativePath = relative(this.root, absolute);
    if (isAbsolute(relativePath) || relativePath === '..' || relativePath.startsWith(`..${sep}`)) {
      throw new Error('Invalid snapshot storage key');
    }
    return absolute;
  }
}
