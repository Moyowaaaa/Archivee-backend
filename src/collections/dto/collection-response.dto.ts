import { ApiProperty } from '@nestjs/swagger';

export class CollectionResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ nullable: true })
  description!: string | null;

  @ApiProperty({ nullable: true })
  color!: string | null;

  @ApiProperty()
  itemCount!: number;

  @ApiProperty({ format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({ format: 'date-time' })
  updatedAt!: Date;
}

type CollectionRow = {
  id: string;
  name: string;
  description: string | null;
  color: string | null;
  createdAt: Date;
  updatedAt: Date;
  _count?: { items: number };
};

export function toCollectionResponse(row: CollectionRow): CollectionResponseDto {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    color: row.color,
    itemCount: row._count?.items ?? 0,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
