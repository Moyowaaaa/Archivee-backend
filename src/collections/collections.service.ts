import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { normalizeName } from '../common/utils/name.util.js';
import { CreateCollectionDto } from './dto/create-collection.dto.js';
import { UpdateCollectionDto } from './dto/update-collection.dto.js';
import { CollectionResponseDto, toCollectionResponse } from './dto/collection-response.dto.js';

const INCLUDE_COUNT = {
  _count: { select: { items: { where: { savedItem: { deletedAt: null } } } } },
} satisfies Prisma.CollectionInclude;

@Injectable()
export class CollectionsService {
  constructor(private readonly prisma: PrismaService) {}

  async create(userId: string, dto: CreateCollectionDto): Promise<CollectionResponseDto> {
    const name = dto.name.trim();
    try {
      const row = await this.prisma.collection.create({
        data: {
          userId,
          name,
          normalizedName: normalizeName(name),
          description: dto.description ?? null,
          color: dto.color ?? null,
        },
        include: INCLUDE_COUNT,
      });
      return toCollectionResponse(row);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('A collection with this name already exists');
      }
      throw error;
    }
  }

  async findAll(userId: string): Promise<CollectionResponseDto[]> {
    const rows = await this.prisma.collection.findMany({
      where: { userId },
      include: INCLUDE_COUNT,
      orderBy: { name: 'asc' },
    });
    return rows.map(toCollectionResponse);
  }

  async findOne(userId: string, id: string): Promise<CollectionResponseDto> {
    const row = await this.prisma.collection.findFirst({
      where: { id, userId },
      include: INCLUDE_COUNT,
    });
    if (!row) throw new NotFoundException('Collection not found');
    return toCollectionResponse(row);
  }

  async update(
    userId: string,
    id: string,
    dto: UpdateCollectionDto,
  ): Promise<CollectionResponseDto> {
    await this.assertOwned(userId, id);
    const data: Prisma.CollectionUpdateInput = {};
    if (dto.name !== undefined) {
      const name = dto.name.trim();
      data.name = name;
      data.normalizedName = normalizeName(name);
    }
    if (dto.description !== undefined) data.description = dto.description;
    if (dto.color !== undefined) data.color = dto.color;

    try {
      const row = await this.prisma.collection.update({
        where: { id },
        data,
        include: INCLUDE_COUNT,
      });
      return toCollectionResponse(row);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('A collection with this name already exists');
      }
      throw error;
    }
  }

  async remove(userId: string, id: string): Promise<void> {
    const result = await this.prisma.collection.deleteMany({ where: { id, userId } });
    if (result.count === 0) throw new NotFoundException('Collection not found');
  }

  async addItem(userId: string, id: string, savedItemId: string): Promise<void> {
    await Promise.all([this.assertOwned(userId, id), this.assertItemOwned(userId, savedItemId)]);
    await this.prisma.savedItemCollection.upsert({
      where: { savedItemId_collectionId: { savedItemId, collectionId: id } },
      create: { savedItemId, collectionId: id },
      update: {},
    });
  }

  async removeItem(userId: string, id: string, savedItemId: string): Promise<void> {
    await Promise.all([this.assertOwned(userId, id), this.assertItemOwned(userId, savedItemId)]);
    await this.prisma.savedItemCollection.deleteMany({ where: { savedItemId, collectionId: id } });
  }

  private async assertOwned(userId: string, id: string): Promise<void> {
    const row = await this.prisma.collection.findFirst({
      where: { id, userId },
      select: { id: true },
    });
    if (!row) throw new NotFoundException('Collection not found');
  }

  private async assertItemOwned(userId: string, savedItemId: string): Promise<void> {
    const row = await this.prisma.savedItem.findFirst({
      where: { id: savedItemId, userId, deletedAt: null },
      select: { id: true },
    });
    if (!row) throw new NotFoundException('Saved item not found');
  }
}
