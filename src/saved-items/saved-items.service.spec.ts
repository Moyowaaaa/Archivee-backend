import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { SavedItemsService } from './saved-items.service.js';
import { Prisma } from '../generated/prisma/client.js';

function makeTx() {
  return {
    savedItem: {
      create: vi.fn(async (args: { data: Record<string, unknown> }) => ({ id: 'item-1', ...args.data })),
      findUniqueOrThrow: vi.fn(async () => ({ id: 'item-1' })),
    },
    savedItemCollection: { createMany: vi.fn() },
    savedItemTag: { createMany: vi.fn() },
  };
}

function makePrisma(overrides: Record<string, unknown> = {}) {
  const tx = makeTx();
  return {
    savedItem: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      deleteMany: vi.fn(),
    },
    collection: { count: vi.fn(async () => 0) },
    tag: { count: vi.fn(async () => 0) },
    $transaction: vi.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
    __tx: tx,
    ...overrides,
  };
}

describe('SavedItemsService', () => {
  describe('create', () => {
    it('stores the original URL unchanged and a normalised URL separately', async () => {
      const prisma = makePrisma();
      const service = new SavedItemsService(prisma as never);

      await service.create('user-1', { url: 'HTTPS://Example.com/Article/?utm_source=x#top' });

      const data = prisma.__tx.savedItem.create.mock.calls[0][0].data;
      expect(data.originalUrl).toBe('HTTPS://Example.com/Article/?utm_source=x#top');
      expect(data.normalizedUrl).toBe('https://example.com/Article');
      expect(data.userId).toBe('user-1');
      // Extraction has not happened: never pretend it has.
      expect(data.extractionStatus).toBeUndefined();
    });

    it('rejects invalid and unsupported URLs with 400', async () => {
      const service = new SavedItemsService(makePrisma() as never);
      await expect(service.create('user-1', { url: 'not a url' })).rejects.toBeInstanceOf(
        BadRequestException,
      );
      await expect(service.create('user-1', { url: 'ftp://example.com/x' })).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it('returns 409 with the existing item on duplicate normalised URLs', async () => {
      const prisma = makePrisma();
      prisma.$transaction.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('duplicate', {
          code: 'P2002',
          clientVersion: 'test',
        }),
      );
      prisma.savedItem.findUnique.mockResolvedValue({
        id: 'existing',
        originalUrl: 'https://example.com/a',
        normalizedUrl: 'https://example.com/a',
        userId: 'user-1',
      });
      const service = new SavedItemsService(prisma as never);

      const error = await service
        .create('user-1', { url: 'https://example.com/a?utm_source=t' })
        .catch((e: Error) => e);

      expect(error).toBeInstanceOf(ConflictException);
      const body = (error as ConflictException).getResponse() as { existingItem: { id: string } };
      expect(body.existingItem.id).toBe('existing');
      expect(prisma.savedItem.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { userId_normalizedUrl: { userId: 'user-1', normalizedUrl: 'https://example.com/a' } },
        }),
      );
    });

    it('rejects collections that do not belong to the user', async () => {
      const prisma = makePrisma();
      prisma.collection.count.mockResolvedValue(0);
      const service = new SavedItemsService(prisma as never);

      await expect(
        service.create('user-1', { url: 'https://example.com/a', collectionIds: ['other-users-collection'] }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.__tx.savedItem.create).not.toHaveBeenCalled();
    });

    it('rejects tags that do not belong to the user', async () => {
      const prisma = makePrisma();
      prisma.tag.count.mockResolvedValue(0);
      const service = new SavedItemsService(prisma as never);

      await expect(
        service.create('user-1', { url: 'https://example.com/a', tagIds: ['foreign-tag'] }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('findAll pagination', () => {
    it('returns a nextCursor when more rows exist and passes it back as a filter', async () => {
      const prisma = makePrisma();
      const base = {
        originalUrl: 'https://example.com/a',
        normalizedUrl: 'https://example.com/a',
        contentType: 'OTHER',
        extractionStatus: 'PENDING',
        extractionError: null,
        title: null,
        description: null,
        siteName: null,
        faviconUrl: null,
        thumbnailUrl: null,
        isFavorite: false,
        isArchived: false,
        archivedAt: null,
        lastVisitedAt: null,
        updatedAt: new Date('2026-01-01'),
        collections: [],
        tags: [],
      };
      prisma.savedItem.findMany.mockResolvedValue([
        { ...base, id: 'a', createdAt: new Date('2026-01-03') },
        { ...base, id: 'b', createdAt: new Date('2026-01-02') },
        { ...base, id: 'c', createdAt: new Date('2026-01-01') },
      ]);

      const service = new SavedItemsService(prisma as never);
      const page = await service.findAll('user-1', { limit: 2 });

      expect(page.data).toHaveLength(2);
      expect(page.hasMore).toBe(true);
      expect(page.nextCursor).toBeTruthy();
      expect(prisma.savedItem.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ take: 3 }),
      );

      prisma.savedItem.findMany.mockResolvedValue([]);
      await service.findAll('user-1', { limit: 2, cursor: page.nextCursor! });
      const where = prisma.savedItem.findMany.mock.calls[1][0].where;
      expect(JSON.stringify(where)).toContain('"lt"');
    });

    it('rejects a tampered cursor with 400', async () => {
      const service = new SavedItemsService(makePrisma() as never);
      await expect(service.findAll('user-1', { cursor: 'garbage' })).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });
  });

  describe('ownership', () => {
    it('findOne scopes by userId', async () => {
      const prisma = makePrisma();
      prisma.savedItem.findFirst.mockResolvedValue(null);
      const service = new SavedItemsService(prisma as never);

      await expect(service.findOne('user-1', 'item-of-other-user')).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(prisma.savedItem.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'item-of-other-user', userId: 'user-1' } }),
      );
    });

    it('remove scopes the delete by userId', async () => {
      const prisma = makePrisma();
      prisma.savedItem.deleteMany.mockResolvedValue({ count: 0 });
      const service = new SavedItemsService(prisma as never);

      await expect(service.remove('user-1', 'other')).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.savedItem.deleteMany).toHaveBeenCalledWith({
        where: { id: 'other', userId: 'user-1' },
      });
    });
  });
});
