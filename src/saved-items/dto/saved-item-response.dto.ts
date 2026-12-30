import { ApiProperty } from '@nestjs/swagger';
import { ContentType, ExtractionStatus } from '../../generated/prisma/client.js';

export class CollectionSummaryDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ nullable: true })
  color!: string | null;
}

export class TagSummaryDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  name!: string;
}

export class SavedItemResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  originalUrl!: string;

  @ApiProperty()
  normalizedUrl!: string;

  @ApiProperty({ nullable: true })
  title!: string | null;

  @ApiProperty({ nullable: true })
  description!: string | null;

  @ApiProperty({ nullable: true, description: 'Plain-text readable content extracted from the source page' })
  readerContent!: string | null;

  @ApiProperty({ nullable: true })
  siteName!: string | null;

  @ApiProperty({ nullable: true })
  faviconUrl!: string | null;

  @ApiProperty({ nullable: true })
  thumbnailUrl!: string | null;

  @ApiProperty({ enum: ContentType })
  contentType!: ContentType;

  @ApiProperty({ enum: ExtractionStatus })
  extractionStatus!: ExtractionStatus;

  @ApiProperty({ nullable: true })
  extractionError!: string | null;

  @ApiProperty()
  isFavorite!: boolean;

  @ApiProperty()
  isArchived!: boolean;

  @ApiProperty({ nullable: true, format: 'date-time' })
  archivedAt!: Date | null;

  @ApiProperty({ nullable: true, format: 'date-time' })
  lastVisitedAt!: Date | null;

  @ApiProperty({ format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({ format: 'date-time' })
  updatedAt!: Date;

  @ApiProperty({ nullable: true, format: 'date-time' })
  deletedAt!: Date | null;

  @ApiProperty({ type: [CollectionSummaryDto] })
  collections!: CollectionSummaryDto[];

  @ApiProperty({ type: [TagSummaryDto] })
  tags!: TagSummaryDto[];
}

export class PaginatedSavedItemsDto {
  @ApiProperty({ type: [SavedItemResponseDto] })
  data!: SavedItemResponseDto[];

  @ApiProperty({ nullable: true, description: 'Pass as ?cursor= to fetch the next page' })
  nextCursor!: string | null;

  @ApiProperty()
  hasMore!: boolean;
}

type SavedItemRow = {
  id: string;
  originalUrl: string;
  normalizedUrl: string;
  title: string | null;
  description: string | null;
  readerContent?: string | null;
  siteName: string | null;
  faviconUrl: string | null;
  thumbnailUrl: string | null;
  contentType: ContentType;
  extractionStatus: ExtractionStatus;
  extractionError: string | null;
  isFavorite: boolean;
  isArchived: boolean;
  archivedAt: Date | null;
  lastVisitedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  deletedAt?: Date | null;
  collections?: { collection: { id: string; name: string; color: string | null } }[];
  tags?: { tag: { id: string; name: string } }[];
};

export function toSavedItemResponse(item: SavedItemRow): SavedItemResponseDto {
  return {
    id: item.id,
    originalUrl: item.originalUrl,
    normalizedUrl: item.normalizedUrl,
    title: item.title,
    description: item.description,
    readerContent: item.readerContent ?? null,
    siteName: item.siteName,
    faviconUrl: item.faviconUrl,
    thumbnailUrl: item.thumbnailUrl,
    contentType: item.contentType,
    extractionStatus: item.extractionStatus,
    extractionError: item.extractionError,
    isFavorite: item.isFavorite,
    isArchived: item.isArchived,
    archivedAt: item.archivedAt,
    lastVisitedAt: item.lastVisitedAt,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    deletedAt: item.deletedAt ?? null,
    collections: (item.collections ?? []).map((c) => ({
      id: c.collection.id,
      name: c.collection.name,
      color: c.collection.color,
    })),
    tags: (item.tags ?? []).map((t) => ({ id: t.tag.id, name: t.tag.name })),
  };
}
