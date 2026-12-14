import { IsString } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class RefreshDto {
  @ApiProperty({ description: 'Opaque refresh token issued at login' })
  @IsString()
  refreshToken!: string;
}
