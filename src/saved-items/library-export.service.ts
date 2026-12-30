import { Injectable } from '@nestjs/common';
import { Readable } from 'node:stream';
import { PrismaService } from '../database/prisma.service.js';

const PAGE_SIZE = 100;

@Injectable()
export class LibraryExportService {
  constructor(private readonly prisma: PrismaService) {}

  /** The whole library as JSON, streamed so reader text is never all in memory. */
  stream(userId: string): Readable {
    return Readable.from(this.chunks(userId), { objectMode: false });
  }

  private async *chunks(userId: string): AsyncGenerator<string> {
    const [collections, tags] = await Promise.all([
      this.prisma.collection.findMany({
        where: { userId },
        orderBy: { name: 'asc' },
        select: { name: true, description: true, color: true },
      }),
      this.prisma.tag.findMany({ where: { userId }, orderBy: { name: 'asc' }, select: { name: true } }),
    ]);

    const header = {
      version: 1,
      exportedAt: new Date().toISOString(),
      collections,
      tags: tags.map((tag) => tag.name),
    };
    yield `${JSON.stringify(header).slice(0, -1)},"items":[`;

    let after: string | undefined;
    let separator = '';
    while (true) {
      const items = await this.prisma.savedItem.findMany({
        where: { userId, deletedAt: null, ...(after ? { id: { gt: after } } : {}) },
        orderBy: { id: 'asc' },
        take: PAGE_SIZE,
        include: {
          collections: { include: { collection: { select: { name: true } } } },
          tags: { include: { tag: { select: { name: true } } } },
        },
      });
      for (const item of items) {
        yield separator + JSON.stringify({
          url: item.originalUrl,
          title: item.title,
          description: item.description,
          siteName: item.siteName,
          contentType: item.contentType,
          isFavorite: item.isFavorite,
          isArchived: item.isArchived,
          createdAt: item.createdAt,
          lastVisitedAt: item.lastVisitedAt,
          collections: item.collections.map((entry) => entry.collection.name),
          tags: item.tags.map((entry) => entry.tag.name),
          readerContent: item.readerContent,
        });
        separator = ',';
      }
      if (items.length < PAGE_SIZE) break;
      after = items[items.length - 1].id;
    }
    yield ']}';
  }
}
