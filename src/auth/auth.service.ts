import {
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../database/prisma.service.js';
import { generateToken, hashPassword, hashToken, verifyPassword } from '../common/utils/crypto.util.js';
import { RegisterDto } from './dto/register.dto.js';
import { LoginDto } from './dto/login.dto.js';
import { AuthResponseDto } from './dto/auth-response.dto.js';
import { toUserResponse } from '../users/dto/user-response.dto.js';

const INVALID_CREDENTIALS = 'Invalid email or password';

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function parseTtlSeconds(ttl: string): number {
  const match = /^(\d+)([smhd])$/.exec(ttl.trim());
  if (!match) return 900;
  const value = Number(match[1]);
  const unit = match[2];
  const multipliers: Record<string, number> = { s: 1, m: 60, h: 3600, d: 86400 };
  return value * multipliers[unit];
}

@Injectable()
export class AuthService {
  private readonly dummyHashPromise: Promise<string>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
  ) {
    this.dummyHashPromise = hashPassword('dummy-password-for-timing-parity');
  }

  async register(dto: RegisterDto): Promise<AuthResponseDto> {
    const email = normalizeEmail(dto.email);
    const existing = await this.prisma.user.findUnique({ where: { email } });
    if (existing) throw new ConflictException('An account with this email already exists');

    const passwordHash = await hashPassword(dto.password);
    const user = await this.prisma.user.create({
      data: {
        email,
        passwordHash,
        firstName: dto.firstName ?? null,
        lastName: dto.lastName ?? null,
      },
    });
    return this.issueTokens(user.id, user.email, user);
  }

  async login(dto: LoginDto, meta: { userAgent?: string; ipAddress?: string }): Promise<AuthResponseDto> {
    const email = normalizeEmail(dto.email);
    const user = await this.prisma.user.findUnique({ where: { email } });
    const hashToCheck = user?.passwordHash ?? (await this.dummyHashPromise);
    const passwordOk = await verifyPassword(dto.password, hashToCheck);
    if (!user || !passwordOk) throw new UnauthorizedException(INVALID_CREDENTIALS);
    return this.issueTokens(user.id, user.email, user, meta);
  }

  async refresh(refreshToken: string): Promise<AuthResponseDto> {
    const tokenHash = hashToken(refreshToken);
    const session = await this.prisma.session.findUnique({
      where: { tokenHash },
      include: { user: true },
    });
    if (!session) throw new UnauthorizedException('Invalid refresh token');

    if (session.revokedAt) {
      // Reuse of a rotated/revoked token: revoke the whole chain.
      await this.revokeChain(session);
      throw new UnauthorizedException('Refresh token reuse detected');
    }
    if (session.expiresAt < new Date()) {
      throw new UnauthorizedException('Refresh token expired');
    }

    const newRefreshToken = generateToken();
    const newTokenHash = hashToken(newRefreshToken);
    const refreshTtl = parseTtlSeconds(this.config.get<string>('JWT_REFRESH_TTL') ?? '30d');

    const updated = await this.prisma.$transaction(async (tx) => {
      const created = await tx.session.create({
        data: {
          userId: session.userId,
          tokenHash: newTokenHash,
          userAgent: session.userAgent,
          ipAddress: session.ipAddress,
          expiresAt: new Date(Date.now() + refreshTtl * 1000),
        },
      });
      await tx.session.update({
        where: { id: session.id },
        data: { revokedAt: new Date(), replacedById: created.id },
      });
      return created;
    });

    const accessToken = await this.signAccessToken(session.userId, session.user.email);
    return {
      tokenType: 'Bearer',
      accessToken,
      refreshToken: newRefreshToken,
      expiresIn: parseTtlSeconds(this.config.get<string>('JWT_ACCESS_TTL') ?? '15m'),
      user: toUserResponse(session.user),
    };
    void updated;
  }

  async logout(refreshToken: string): Promise<void> {
    const tokenHash = hashToken(refreshToken);
    const session = await this.prisma.session.findUnique({ where: { tokenHash } });
    if (!session) return;
    await this.revokeChain(session);
  }

  private async revokeChain(session: { id: string; replacedById: string | null }): Promise<void> {
    await this.prisma.session.update({
      where: { id: session.id },
      data: { revokedAt: new Date() },
    });
    if (session.replacedById) {
      const next = await this.prisma.session.findUnique({ where: { id: session.replacedById } });
      if (next && !next.revokedAt) await this.revokeChain(next);
    }
  }

  private async signAccessToken(userId: string, email: string): Promise<string> {
    return this.jwt.signAsync({ sub: userId, email });
  }

  private async issueTokens(
    userId: string,
    email: string,
    user: {
      id: string;
      email: string;
      firstName: string | null;
      lastName: string | null;
      emailVerifiedAt: Date | null;
      defaultCollectionId: string | null;
      createdAt: Date;
      updatedAt: Date;
    },
    meta: { userAgent?: string; ipAddress?: string } = {},
  ): Promise<AuthResponseDto> {
    const refreshToken = generateToken();
    const refreshTtl = parseTtlSeconds(this.config.get<string>('JWT_REFRESH_TTL') ?? '30d');
    await this.prisma.session.create({
      data: {
        userId,
        tokenHash: hashToken(refreshToken),
        userAgent: meta.userAgent ?? null,
        ipAddress: meta.ipAddress ?? null,
        expiresAt: new Date(Date.now() + refreshTtl * 1000),
      },
    });
    const accessToken = await this.signAccessToken(userId, email);
    return {
      tokenType: 'Bearer',
      accessToken,
      refreshToken,
      expiresIn: parseTtlSeconds(this.config.get<string>('JWT_ACCESS_TTL') ?? '15m'),
      user: toUserResponse(user),
    };
  }
}
