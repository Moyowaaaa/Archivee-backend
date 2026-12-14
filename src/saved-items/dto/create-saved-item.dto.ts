import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsOptional,
  IsString,
  IsUrl,
  MaxLength,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ContentType } from '../../generated/prisma/client.js';

export class CreateSavedItemDto {
  @ApiProperty({ example: 'https://example.com/article', maxLength: 2048 })
  @IsString()
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true })
  @MaxLength(2048)
  url!: string;

  @ApiPropertyOptional({ type: [String], description: 'Collections the item belongs to' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  collectionIds?: string[];

  @ApiPropertyOptional({ type: [String], description: 'Tags applied to the item' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  tagIds?: string[];

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  isFavorite?: boolean;

  @ApiPropertyOptional({ enum: ContentType, default: ContentType.OTHER })
  @IsOptional()
  @IsEnum(ContentType)
  contentType?: ContentType;
}
