import { ApiProperty } from '@nestjs/swagger';
import { IsString, IsUrl, MaxLength } from 'class-validator';
import { ContentType } from '../../generated/prisma/client.js';

export class PreviewUrlDto {
  @ApiProperty({ example: 'https://example.com/article', maxLength: 2048 })
  @IsString()
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true })
  @MaxLength(2048)
  url!: string;
}

export class MetadataPreviewDto {
  @ApiProperty({ nullable: true })
  title!: string | null;

  @ApiProperty({ nullable: true })
  siteName!: string | null;

  @ApiProperty({ nullable: true })
  description!: string | null;

  @ApiProperty({ nullable: true })
  thumbnailUrl!: string | null;

  @ApiProperty({ enum: ContentType })
  contentType!: ContentType;

  @ApiProperty({ nullable: true })
  readMinutes!: number | null;
}
