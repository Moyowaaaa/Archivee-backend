import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  OnApplicationBootstrap,
} from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../database/prisma.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { normalizeUrl, InvalidUrlError } from '../common/utils/url.util.js';
import { CreateSavedItemDto } from './dto/create-saved-item.dto.js';
import { UpdateSavedItemDto } from './dto/update-saved-item.dto.js';
import { QuerySavedItemsDto, SavedItemSort } from './dto/query-saved-items.dto.js';
import {
  PaginatedSavedItemsDto,
  SavedItemResponseDto,
  toSavedItemResponse,
} from './dto/saved-item-response.dto.js';
import { LibraryStatsDto } from './dto/library-stats.dto.js';
import { ExtractionQueueService } from './extraction-queue.service.js';
import { LocalSnapshotService } from './local-snapshot.service.js';

const DEFAULT_LIMIT = 20;
export const TRASH_RETENTION_DAYS = 30;

const INCLUDE_RELATIONS = {
  collections: { include: { collection: { select: { id: true, name: true, color: true } } } },
  tags: { include: { tag: { select: { id: true, name: true } } } },
} satisfies Prisma.SavedItemInclude;

type Cursor = { v: string; id: string };

function encodeCursor(cursor: Cursor): string {
  return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');
}

function decodeCursor(raw: string): Cursor {
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as unknown;
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      typeof (parsed as Cursor).v !== 'string' ||
      typeof (parsed as Cursor).id !== 'string'
    ) {
      throw new Error('bad shape');
    }
    return parsed as Cursor;
  } catch {
    throw new BadRequestException('Invalid cursor');
  }
}

@Injectable()
export class SavedItemsService implements OnApplicationBootstrap {
  private readonly logger = new Logger(SavedItemsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly snapshots: LocalSnapshotService,
    private readonly queue: ExtractionQueueService,
  ) {}

  onApplicationBootstrap(): void {
    void this.purgeExpiredTrash().catch((error: unknown) => {
      this.logger.error('Trash purge failed', error instanceof Error ? error.stack : String(error));
    });
  }

  async create(userId: string, dto: CreateSavedItemDto): Promise<SavedItemResponseDto> {
    let normalizedUrl: string;
    try {
      normalizedUrl = normalizeUrl(dto.url);
    } catch (error) {
      if (error instanceof InvalidUrlError) throw new BadRequestException(error.message);
      throw error;
    }

    await this.assertOwned(userId, dto.collectionIds, dto.tagIds);

    try {
      const response = await this.prisma.$transaction(async (tx) => {
        const item = await tx.savedItem.create({
          data: {
            userId,
            originalUrl: dto.url.trim(),
            normalizedUrl,
            isFavorite: dto.isFavorite ?? false,
            contentType: dto.contentType,
          },
        });
        if (dto.collectionIds?.length) {
          await tx.savedItemCollection.createMany({
            data: [...new Set(dto.collectionIds)].map((collectionId) => ({
              savedItemId: item.id,
              collectionId,
            })),
            skipDuplicates: true,
          });
        }
        if (dto.tagIds?.length) {
          await tx.savedItemTag.createMany({
            data: [...new Set(dto.tagIds)].map((tagId) => ({ savedItemId: item.id, tagId })),
            skipDuplicates: true,
          });
        }
        return tx.savedItem.findUniqueOrThrow({
          where: { id: item.id },
          include: INCLUDE_RELATIONS,
        });
      }).then(toSavedItemResponse);
      this.queue.kick();
      return response;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const existing = await this.prisma.savedItem.findUnique({
          where: { userId_normalizedUrl: { userId, normalizedUrl } },
          include: INCLUDE_RELATIONS,
        });
        if (existing?.deletedAt) {
          const restored = await this.prisma.savedItem.update({
            where: { id: existing.id },
            data: { deletedAt: null, isFavorite: dto.isFavorite ?? existing.isFavorite },
            include: INCLUDE_RELATIONS,
          });
          if (restored.extractionStatus !== 'COMPLETED') {
            await this.queue.requeue(restored.id);
          }
          return toSavedItemResponse(restored);
        }
        throw new ConflictException({
          statusCode: 409,
          message: 'This URL is already saved',
          existingItem: existing ? toSavedItemResponse(existing) : undefined,
        });
      }
      throw error;
    }
  }

  async extract(userId: string, id: string): Promise<SavedItemResponseDto> {
    const item = await this.prisma.savedItem.findFirst({ where: { id, userId, deletedAt: null } });
    if (!item) throw new NotFoundException('Saved item not found');
    await this.queue.runNow(userId, id);
    return this.findOne(userId, id);
  }

  async content(userId: string, id: string): Promise<{ available: boolean; content: string | null; capturedAt: Date | null }> {
    await this.assertExists(userId, id);
    const snapshot = await this.snapshots.readReaderContent(userId, id);
    return { available: Boolean(snapshot), content: snapshot?.content ?? null, capturedAt: snapshot?.capturedAt ?? null };
  }

  async asset(userId: string, id: string): Promise<{ bytes: Buffer; mimeType: string } | null> {
    await this.assertExists(userId, id);
    return this.snapshots.readAsset(id);
  }

  async findAll(userId: string, query: QuerySavedItemsDto): Promise<PaginatedSavedItemsDto> {
    const limit = query.limit ?? DEFAULT_LIMIT;
    const sort = query.sort ?? 'newest';
    const cursor = query.cursor ? decodeCursor(query.cursor) : null;

    const filters: Prisma.SavedItemWhereInput[] = [{ userId }, { deletedAt: null }];
    const q = query.q?.trim();

    if (q) {
      // Full-text search cannot be expressed through Prisma's typed API;
      // the raw query returns only ids, then Prisma loads the full rows
      // and their relations in a single follow-up query.
      const ids = await this.searchIds(userId, query, q, cursor, limit, sort);
      const rows = ids.length
        ? await this.prisma.savedItem.findMany({
            where: { id: { in: ids }, userId },
            include: INCLUDE_RELATIONS,
          })
        : [];
      const byId = new Map(rows.map((row) => [row.id, row]));
      const ordered = ids.map((id) => byId.get(id)).filter((row): row is NonNullable<typeof row> => Boolean(row));
      return this.paginate(ordered, limit, sort);
    }
    if (query.collectionId) {
      filters.push({ collections: { some: { collectionId: query.collectionId } } });
    }
    if (query.tagId) {
      filters.push({ tags: { some: { tagId: query.tagId } } });
    }
    if (query.contentType) filters.push({ contentType: query.contentType });
    if (query.isFavorite !== undefined) filters.push({ isFavorite: query.isFavorite });
    if (query.isArchived !== undefined) filters.push({ isArchived: query.isArchived });
    if (query.createdFrom || query.createdTo) {
      const createdAt: Prisma.DateTimeFilter = {};
      if (query.createdFrom) createdAt.gte = new Date(query.createdFrom);
      if (query.createdTo) createdAt.lte = new Date(query.createdTo);
      filters.push({ createdAt });
    }

    const orderBy: Prisma.SavedItemOrderByWithRelationInput[] =
      sort === 'title'
        ? [{ title: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }]
        : [{ createdAt: sort === 'oldest' ? 'asc' : 'desc' }, { id: sort === 'oldest' ? 'asc' : 'desc' }];

    if (cursor) filters.push(this.cursorFilter(sort, cursor));

    const rows = await this.prisma.savedItem.findMany({
      where: { AND: filters },
      include: INCLUDE_RELATIONS,
      orderBy,
      take: limit + 1,
    });

    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const last = page.at(-1);
    const nextCursor =
      hasMore && last
        ? encodeCursor({
            v: sort === 'title' ? (last.title ?? '') : last.createdAt.toISOString(),
            id: last.id,
          })
        : null;

    return this.paginate(rows, limit, sort);
  }

  private paginate(
    rows: Parameters<typeof toSavedItemResponse>[0][],
    limit: number,
    sort: SavedItemSort,
  ): PaginatedSavedItemsDto {
    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const last = page.at(-1);
    const nextCursor =
      hasMore && last
        ? encodeCursor({
            v: sort === 'title' ? (last.title ?? '') : last.createdAt.toISOString(),
            id: last.id,
          })
        : null;
    return {
      data: page.map((row) => toSavedItemResponse(row)),
      nextCursor,
      hasMore,
    };
  }

  /** Ids matching Postgres full-text search, in feed order, with one extra id to signal hasMore. */
  private async searchIds(
    userId: string,
    query: QuerySavedItemsDto,
    q: string,
    cursor: Cursor | null,
    limit: number,
    sort: SavedItemSort,
  ): Promise<string[]> {
    const conditions: Prisma.Sql[] = [
      Prisma.sql`si."userId" = ${userId}`,
      Prisma.sql`si."deletedAt" IS NULL`,
      Prisma.sql`si."searchVector" @@ websearch_to_tsquery('english', ${q})`,
    ];

    if (query.collectionId) {
      conditions.push(Prisma.sql`EXISTS (
        SELECT 1 FROM "saved_item_collections" sic
        WHERE sic."savedItemId" = si.id AND sic."collectionId" = ${query.collectionId}
      )`);
    }
    if (query.tagId) {
      conditions.push(Prisma.sql`EXISTS (
        SELECT 1 FROM "saved_item_tags" sit
        WHERE sit."savedItemId" = si.id AND sit."tagId" = ${query.tagId}
      )`);
    }
    if (query.contentType) conditions.push(Prisma.sql`si."contentType" = ${query.contentType}`);
    if (query.isFavorite !== undefined)
      conditions.push(Prisma.sql`si."isFavorite" = ${query.isFavorite}`);
    if (query.isArchived !== undefined)
      conditions.push(Prisma.sql`si."isArchived" = ${query.isArchived}`);
    if (query.createdFrom) conditions.push(Prisma.sql`si."createdAt" >= ${new Date(query.createdFrom)}`);
    if (query.createdTo) conditions.push(Prisma.sql`si."createdAt" <= ${new Date(query.createdTo)}`);

    if (cursor) {
      const direction = sort === 'oldest' ? '>' : '<';
      if (sort === 'title') {
        conditions.push(Prisma.sql`(
          si."title" > ${cursor.v} OR (si."title" = ${cursor.v} AND si.id > ${cursor.id})
        )`);
      } else {
        const value = new Date(cursor.v);
        conditions.push(direction === '<'
          ? Prisma.sql`(si."createdAt" < ${value} OR (si."createdAt" = ${value} AND si.id < ${cursor.id}))`
          : Prisma.sql`(si."createdAt" > ${value} OR (si."createdAt" = ${value} AND si.id > ${cursor.id}))`);
      }
    }

    const order =
      sort === 'title'
        ? Prisma.sql`si."title" ASC NULLS LAST, si.id ASC`
        : sort === 'oldest'
          ? Prisma.sql`si."createdAt" ASC, si.id ASC`
          : Prisma.sql`si."createdAt" DESC, si.id DESC`;

    const sql = Prisma.sql`
      SELECT si.id FROM "saved_items" si
      WHERE ${Prisma.join(conditions, ' AND ')}
      ORDER BY ${order}
      LIMIT ${limit + 1}
    `;
    const rows = await this.prisma.$queryRaw<{ id: string }[]>(sql);
    return rows.map((row) => row.id);
  }

  async findOne(userId: string, id: string): Promise<SavedItemResponseDto> {
    const item = await this.prisma.savedItem.findFirst({
      where: { id, userId, deletedAt: null },
      include: INCLUDE_RELATIONS,
    });
    if (!item) throw new NotFoundException('Saved item not found');
    return toSavedItemResponse(item);
  }

  async update(userId: string, id: string, dto: UpdateSavedItemDto): Promise<SavedItemResponseDto> {
    await this.assertExists(userId, id);
    await this.assertOwned(userId, dto.collectionIds, dto.tagIds);

    const data: Prisma.SavedItemUpdateInput = {};
    if (dto.title !== undefined) data.title = dto.title;
    if (dto.description !== undefined) data.description = dto.description;
    if (dto.isFavorite !== undefined) data.isFavorite = dto.isFavorite;
    if (dto.isArchived !== undefined) {
      data.isArchived = dto.isArchived;
      data.archivedAt = dto.isArchived ? new Date() : null;
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      if (Object.keys(data).length > 0) {
        await tx.savedItem.update({ where: { id }, data });
      }
      if (dto.collectionIds !== undefined) {
        await tx.savedItemCollection.deleteMany({ where: { savedItemId: id } });
        if (dto.collectionIds.length) {
          await tx.savedItemCollection.createMany({
            data: [...new Set(dto.collectionIds)].map((collectionId) => ({
              savedItemId: id,
              collectionId,
            })),
            skipDuplicates: true,
          });
        }
      }
      if (dto.tagIds !== undefined) {
        await tx.savedItemTag.deleteMany({ where: { savedItemId: id } });
        if (dto.tagIds.length) {
          await tx.savedItemTag.createMany({
            data: [...new Set(dto.tagIds)].map((tagId) => ({ savedItemId: id, tagId })),
            skipDuplicates: true,
          });
        }
      }
      return tx.savedItem.findUniqueOrThrow({ where: { id }, include: INCLUDE_RELATIONS });
    });

    return toSavedItemResponse(updated);
  }

  async remove(userId: string, id: string): Promise<void> {
    await this.assertExists(userId, id);
    await this.prisma.savedItem.update({ where: { id }, data: { deletedAt: new Date() } });
  }

  async stats(userId: string): Promise<LibraryStatsDto> {
    const weekAgo = new Date(Date.now() - 7 * 86_400_000);
    const [total, recent, favourites, trash, unread] = await Promise.all([
      this.prisma.savedItem.count({ where: { userId, deletedAt: null } }),
      this.prisma.savedItem.count({
        where: { userId, deletedAt: null, createdAt: { gte: weekAgo } },
      }),
      this.prisma.savedItem.count({ where: { userId, deletedAt: null, isFavorite: true } }),
      this.prisma.savedItem.count({ where: { userId, deletedAt: { not: null } } }),
      this.prisma.savedItem.count({ where: { userId, deletedAt: null, lastVisitedAt: null } }),
    ]);
    return { total, recent, favourites, trash, unread };
  }

  async findTrash(userId: string): Promise<PaginatedSavedItemsDto> {
    const rows = await this.prisma.savedItem.findMany({
      where: { userId, deletedAt: { not: null } },
      include: INCLUDE_RELATIONS,
      orderBy: { deletedAt: 'desc' },
    });
    return { data: rows.map(toSavedItemResponse), nextCursor: null, hasMore: false };
  }

  async restore(userId: string, id: string): Promise<SavedItemResponseDto> {
    const item = await this.prisma.savedItem.findFirst({ where: { id, userId, deletedAt: { not: null } } });
    if (!item) throw new NotFoundException('Saved item not found');
    const restored = await this.prisma.savedItem.update({
      where: { id },
      data: { deletedAt: null },
      include: INCLUDE_RELATIONS,
    });
    if (restored.extractionStatus !== 'COMPLETED') {
      await this.queue.requeue(restored.id);
    }
    return toSavedItemResponse(restored);
  }

  async purge(userId: string, id: string): Promise<void> {
    const item = await this.prisma.savedItem.findFirst({ where: { id, userId, deletedAt: { not: null } } });
    if (!item) throw new NotFoundException('Saved item not found');
    await this.snapshots.removeItem(userId, id);
    await this.prisma.savedItem.delete({ where: { id } });
  }

  async emptyTrash(userId: string): Promise<{ purged: number }> {
    return { purged: await this.deleteTrashed({ userId, deletedAt: { not: null } }) };
  }

  /** Permanently removes anything that has sat in trash past the retention window. */
  @Cron(CronExpression.EVERY_HOUR)
  async purgeExpiredTrash(): Promise<number> {
    const cutoff = new Date(Date.now() - TRASH_RETENTION_DAYS * 86_400_000);
    return this.deleteTrashed({ deletedAt: { lt: cutoff } });
  }

  private async deleteTrashed(where: Prisma.SavedItemWhereInput): Promise<number> {
    const rows = await this.prisma.savedItem.findMany({ where, select: { id: true, userId: true } });
    let purged = 0;
    for (const row of rows) {
      // Repeating the filter in the delete spares an item restored a moment ago.
      const { count } = await this.prisma.savedItem.deleteMany({ where: { ...where, id: row.id } });
      if (!count) continue;
      await this.snapshots.removeItem(row.userId, row.id);
      purged += 1;
    }
    return purged;
  }

  async markVisited(userId: string, id: string): Promise<SavedItemResponseDto> {
    await this.assertExists(userId, id);
    const item = await this.prisma.savedItem.update({
      where: { id },
      data: { lastVisitedAt: new Date() },
      include: INCLUDE_RELATIONS,
    });
    return toSavedItemResponse(item);
  }

  private async assertExists(userId: string, id: string): Promise<void> {
    const found = await this.prisma.savedItem.findFirst({ where: { id, userId, deletedAt: null }, select: { id: true } });
    if (!found) throw new NotFoundException('Saved item not found');
  }

  /** Every referenced collection and tag must belong to the authenticated user. */
  private async assertOwned(
    userId: string,
    collectionIds?: string[],
    tagIds?: string[],
  ): Promise<void> {
    if (collectionIds?.length) {
      const unique = [...new Set(collectionIds)];
      const count = await this.prisma.collection.count({
        where: { id: { in: unique }, userId },
      });
      if (count !== unique.length) {
        throw new NotFoundException('One or more collections were not found');
      }
    }
    if (tagIds?.length) {
      const unique = [...new Set(tagIds)];
      const count = await this.prisma.tag.count({ where: { id: { in: unique }, userId } });
      if (count !== unique.length) {
        throw new NotFoundException('One or more tags were not found');
      }
    }
  }

  private cursorFilter(sort: string, cursor: Cursor): Prisma.SavedItemWhereInput {
    const direction = sort === 'oldest' ? 'gt' : 'lt';
    if (sort === 'title') {
      return {
        OR: [
          { title: { gt: cursor.v } },
          { AND: [{ title: cursor.v }, { id: { gt: cursor.id } }] },
        ],
      };
    }
    const value = new Date(cursor.v);
    return {
      OR: [
        { createdAt: { [direction]: value } },
        { AND: [{ createdAt: value }, { id: { [direction]: cursor.id } }] },
      ],
    };
  }
}
