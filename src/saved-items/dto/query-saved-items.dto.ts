import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { ContentType } from '../../generated/prisma/client.js';

export const SAVED_ITEM_SORTS = ['newest', 'oldest', 'title'] as const;
export type SavedItemSort = (typeof SAVED_ITEM_SORTS)[number];

export class QuerySavedItemsDto {
  @ApiPropertyOptional({ description: 'Opaque cursor returned as nextCursor' })
  @IsOptional()
  @IsString()
  cursor?: string;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({ description: 'Full-text search over title, description, reader content, siteName, and url' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  q?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  collectionId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  tagId?: string;

  @ApiPropertyOptional({ enum: ContentType })
  @IsOptional()
  @IsEnum(ContentType)
  contentType?: ContentType;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  isFavorite?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  isArchived?: boolean;

  @ApiPropertyOptional({ enum: SAVED_ITEM_SORTS, default: 'newest' })
  @IsOptional()
  @IsIn(SAVED_ITEM_SORTS)
  sort?: SavedItemSort;

  @ApiPropertyOptional({ format: 'date-time', description: 'Items created on/after this date' })
  @IsOptional()
  @IsISO8601()
  createdFrom?: string;

  @ApiPropertyOptional({ format: 'date-time', description: 'Items created on/before this date' })
  @IsOptional()
  @IsISO8601()
  createdTo?: string;
}
