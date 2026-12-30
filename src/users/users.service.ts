import { BadRequestException, Injectable, UnauthorizedException } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service.js';
import { hashPassword, verifyPassword } from '../common/utils/crypto.util.js';
import { toUserResponse, UserResponseDto } from './dto/user-response.dto.js';

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  async findById(id: string): Promise<UserResponseDto | null> {
    const user = await this.prisma.user.findUnique({ where: { id } });
    return user ? toUserResponse(user) : null;
  }

  async updateProfile(
    id: string,
    data: { firstName?: string; lastName?: string; defaultCollectionId?: string | null },
  ): Promise<UserResponseDto> {
    if (data.defaultCollectionId) {
      const owned = await this.prisma.collection.findFirst({
        where: { id: data.defaultCollectionId, userId: id },
        select: { id: true },
      });
      if (!owned) throw new BadRequestException('Choose one of your collections');
    }
    const user = await this.prisma.user.update({
      where: { id },
      data: {
        ...(data.firstName !== undefined ? { firstName: data.firstName } : {}),
        ...(data.lastName !== undefined ? { lastName: data.lastName } : {}),
        ...(data.defaultCollectionId !== undefined ? { defaultCollectionId: data.defaultCollectionId } : {}),
      },
    });
    return toUserResponse(user);
  }

  async setPasswordHash(id: string, passwordHash: string): Promise<void> {
    await this.prisma.user.update({ where: { id }, data: { passwordHash } });
  }

  async changePassword(userId: string, currentPassword: string, newPassword: string): Promise<void> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new UnauthorizedException('Invalid email or password');
    const ok = await verifyPassword(currentPassword, user.passwordHash);
    if (!ok) throw new UnauthorizedException('Invalid email or password');
    const passwordHash = await hashPassword(newPassword);
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: userId }, data: { passwordHash } }),
      this.prisma.session.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);
  }
}
