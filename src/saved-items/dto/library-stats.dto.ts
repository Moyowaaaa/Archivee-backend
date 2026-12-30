import { ApiProperty } from '@nestjs/swagger';

export class LibraryStatsDto {
  @ApiProperty({ description: 'Saved items that are not in trash' })
  total!: number;

  @ApiProperty({ description: 'Items saved in the last seven days' })
  recent!: number;

  @ApiProperty({ description: 'Favourite items that are not in trash' })
  favourites!: number;

  @ApiProperty({ description: 'Items currently in trash' })
  trash!: number;

  @ApiProperty({ description: 'Saved items that have not been opened' })
  unread!: number;
}
