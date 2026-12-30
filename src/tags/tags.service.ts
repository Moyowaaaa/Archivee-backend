import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { normalizeName } from '../common/utils/name.util.js';
import { CreateTagDto } from './dto/create-tag.dto.js';
import { UpdateTagDto } from './dto/update-tag.dto.js';
import { TagResponseDto, toTagResponse } from './dto/tag-response.dto.js';

const INCLUDE_COUNT = {
  _count: { select: { items: { where: { savedItem: { deletedAt: null } } } } },
} satisfies Prisma.TagInclude;

@Injectable()
export class TagsService {
  constructor(private readonly prisma: PrismaService) {}

  async create(userId: string, dto: CreateTagDto): Promise<TagResponseDto> {
    const name = dto.name.trim();
    try {
      const row = await this.prisma.tag.create({
        data: { userId, name, normalizedName: normalizeName(name) },
        include: INCLUDE_COUNT,
      });
      return toTagResponse(row);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('A tag with this name already exists');
      }
      throw error;
    }
  }

  async findAll(userId: string): Promise<TagResponseDto[]> {
    const rows = await this.prisma.tag.findMany({
      where: { userId },
      include: INCLUDE_COUNT,
      orderBy: { name: 'asc' },
    });
    return rows.map(toTagResponse);
  }

  async update(userId: string, id: string, dto: UpdateTagDto): Promise<TagResponseDto> {
    await this.assertOwned(userId, id);
    const name = dto.name.trim();
    try {
      const row = await this.prisma.tag.update({
        where: { id },
        data: { name, normalizedName: normalizeName(name) },
        include: INCLUDE_COUNT,
      });
      return toTagResponse(row);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('A tag with this name already exists');
      }
      throw error;
    }
  }

  async remove(userId: string, id: string): Promise<void> {
    const result = await this.prisma.tag.deleteMany({ where: { id, userId } });
    if (result.count === 0) throw new NotFoundException('Tag not found');
  }

  async apply(userId: string, id: string, savedItemId: string): Promise<void> {
    await Promise.all([this.assertOwned(userId, id), this.assertItemOwned(userId, savedItemId)]);
    await this.prisma.savedItemTag.upsert({
      where: { savedItemId_tagId: { savedItemId, tagId: id } },
      create: { savedItemId, tagId: id },
      update: {},
    });
  }

  async removeFrom(userId: string, id: string, savedItemId: string): Promise<void> {
    await Promise.all([this.assertOwned(userId, id), this.assertItemOwned(userId, savedItemId)]);
    await this.prisma.savedItemTag.deleteMany({ where: { savedItemId, tagId: id } });
  }

  private async assertOwned(userId: string, id: string): Promise<void> {
    const row = await this.prisma.tag.findFirst({ where: { id, userId }, select: { id: true } });
    if (!row) throw new NotFoundException('Tag not found');
  }

  private async assertItemOwned(userId: string, savedItemId: string): Promise<void> {
    const row = await this.prisma.savedItem.findFirst({
      where: { id: savedItemId, userId, deletedAt: null },
      select: { id: true },
    });
    if (!row) throw new NotFoundException('Saved item not found');
  }
}
