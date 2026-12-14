import { ConflictException, NotFoundException } from '@nestjs/common';
import { CollectionsService } from './collections.service.js';
import { Prisma } from '../generated/prisma/client.js';

function makePrisma() {
  return {
    collection: {
      create: vi.fn(),
      findMany: vi.fn(),
      findFirst: vi.fn(),
      update: vi.fn(),
      deleteMany: vi.fn(),
    },
    savedItem: { findFirst: vi.fn() },
    savedItemCollection: { upsert: vi.fn(), deleteMany: vi.fn() },
  };
}

describe('CollectionsService', () => {
  it('stores a normalised name for case-insensitive uniqueness', async () => {
    const prisma = makePrisma();
    prisma.collection.create.mockResolvedValue({});
    const service = new CollectionsService(prisma as never);

    await service.create('user-1', { name: '  Work   Notes ' });
    expect(prisma.collection.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ name: 'Work   Notes', normalizedName: 'work notes' }),
      }),
    );
  });

  it('maps P2002 to ConflictException', async () => {
    const prisma = makePrisma();
    prisma.collection.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'test' }),
    );
    const service = new CollectionsService(prisma as never);

    await expect(service.create('user-1', { name: 'Work' })).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('rejects adding an item the user does not own', async () => {
    const prisma = makePrisma();
    prisma.collection.findFirst.mockResolvedValue({ id: 'c1' });
    prisma.savedItem.findFirst.mockResolvedValue(null);
    const service = new CollectionsService(prisma as never);

    await expect(service.addItem('user-1', 'c1', 'foreign-item')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.savedItemCollection.upsert).not.toHaveBeenCalled();
  });

  it('rejects accessing another user’s collection', async () => {
    const prisma = makePrisma();
    prisma.collection.findFirst.mockResolvedValue(null);
    const service = new CollectionsService(prisma as never);

    await expect(service.findOne('user-1', 'foreign-collection')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('deletes only collections owned by the user', async () => {
    const prisma = makePrisma();
    prisma.collection.deleteMany.mockResolvedValue({ count: 0 });
    const service = new CollectionsService(prisma as never);

    await expect(service.remove('user-1', 'c1')).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.collection.deleteMany).toHaveBeenCalledWith({
      where: { id: 'c1', userId: 'user-1' },
    });
  });
});
