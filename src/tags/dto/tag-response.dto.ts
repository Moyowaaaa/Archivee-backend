import { ApiProperty } from '@nestjs/swagger';

export class TagResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  itemCount!: number;

  @ApiProperty({ format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({ format: 'date-time' })
  updatedAt!: Date;
}

type TagRow = {
  id: string;
  name: string;
  createdAt: Date;
  updatedAt: Date;
  _count?: { items: number };
};

export function toTagResponse(row: TagRow): TagResponseDto {
  return {
    id: row.id,
    name: row.name,
    itemCount: row._count?.items ?? 0,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
