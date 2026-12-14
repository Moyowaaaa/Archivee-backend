import { ConflictException, NotFoundException } from '@nestjs/common';
import { TagsService } from './tags.service.js';
import { Prisma } from '../generated/prisma/client.js';

function makePrisma() {
  return {
    tag: {
      create: vi.fn(),
      findMany: vi.fn(),
      findFirst: vi.fn(),
      update: vi.fn(),
      deleteMany: vi.fn(),
    },
    savedItem: { findFirst: vi.fn() },
    savedItemTag: { upsert: vi.fn(), deleteMany: vi.fn() },
  };
}

describe('TagsService', () => {
  it('stores a normalised name for case-insensitive uniqueness', async () => {
    const prisma = makePrisma();
    prisma.tag.create.mockResolvedValue({});
    const service = new TagsService(prisma as never);

    await service.create('user-1', { name: '  TO  Read ' });
    expect(prisma.tag.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ name: 'TO  Read', normalizedName: 'to read' }),
      }),
    );
  });

  it('maps duplicate names to 409', async () => {
    const prisma = makePrisma();
    prisma.tag.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'test' }),
    );
    const service = new TagsService(prisma as never);

    await expect(service.create('user-1', { name: 'work' })).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('rejects tagging an item the user does not own', async () => {
    const prisma = makePrisma();
    prisma.tag.findFirst.mockResolvedValue({ id: 't1' });
    prisma.savedItem.findFirst.mockResolvedValue(null);
    const service = new TagsService(prisma as never);

    await expect(service.apply('user-1', 't1', 'foreign-item')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.savedItemTag.upsert).not.toHaveBeenCalled();
  });

  it('rejects updating another user’s tag', async () => {
    const prisma = makePrisma();
    prisma.tag.findFirst.mockResolvedValue(null);
    const service = new TagsService(prisma as never);

    await expect(service.update('user-1', 'foreign', { name: 'x' })).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
