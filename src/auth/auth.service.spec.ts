import { ConflictException, UnauthorizedException } from '@nestjs/common';
import { AuthService } from './auth.service.js';
import { hashToken } from '../common/utils/crypto.util.js';

function makePrisma(overrides: Record<string, unknown> = {}) {
  return {
    user: {
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    session: {
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        session: {
          create: vi.fn(async () => ({ id: 'new-session' })),
          update: vi.fn(async () => ({})),
        },
      }),
    ),
    ...overrides,
  };
}

function makeJwt() {
  return { signAsync: vi.fn(async () => 'access-token') };
}

function makeConfig() {
  return {
    get: vi.fn((key: string) => {
      if (key === 'JWT_ACCESS_TTL') return '15m';
      if (key === 'JWT_REFRESH_TTL') return '30d';
      return undefined;
    }),
  };
}

const baseUser = {
  id: 'user-1',
  email: 'user@example.com',
  firstName: null,
  lastName: null,
  emailVerifiedAt: null,
  defaultCollectionId: null,
  createdAt: new Date(),
  updatedAt: new Date(),
};

describe('AuthService', () => {
  it('register creates a user and issues tokens', async () => {
    const prisma = makePrisma();
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.user.create.mockResolvedValue({ ...baseUser, passwordHash: 'hash' });
    prisma.session.create.mockResolvedValue({ id: 's1' });
    const service = new AuthService(prisma as never, makeJwt() as never, makeConfig() as never);

    const result = await service.register({ email: 'User@Example.com', password: 'Str0ng-Password!' });
    expect(result.accessToken).toBe('access-token');
    expect(result.refreshToken).toBeTruthy();
    expect(result.user.email).toBe('user@example.com');
    expect(prisma.user.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ email: 'user@example.com' }) }),
    );
    const storedHash = prisma.user.create.mock.calls[0][0].data.passwordHash as string;
    expect(storedHash).toMatch(/^scrypt\$/);
    expect(storedHash).not.toContain('Str0ng-Password!');
  });

  it('register rejects duplicate email', async () => {
    const prisma = makePrisma();
    prisma.user.findUnique.mockResolvedValue(baseUser);
    const service = new AuthService(prisma as never, makeJwt() as never, makeConfig() as never);
    await expect(
      service.register({ email: 'user@example.com', password: 'Str0ng-Password!' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('login succeeds with correct password', async () => {
    const { hashPassword } = await import('../common/utils/crypto.util.js');
    const passwordHash = await hashPassword('Str0ng-Password!');
    const prisma = makePrisma();
    prisma.user.findUnique.mockResolvedValue({ ...baseUser, passwordHash });
    prisma.session.create.mockResolvedValue({ id: 's1' });
    const service = new AuthService(prisma as never, makeJwt() as never, makeConfig() as never);

    const result = await service.login({ email: 'user@example.com', password: 'Str0ng-Password!' }, {});
    expect(result.user.id).toBe('user-1');
  });

  it('login rejects wrong password and unknown email with the same error', async () => {
    const { hashPassword } = await import('../common/utils/crypto.util.js');
    const passwordHash = await hashPassword('Str0ng-Password!');
    const prisma = makePrisma();
    prisma.user.findUnique.mockResolvedValue({ ...baseUser, passwordHash });
    const service = new AuthService(prisma as never, makeJwt() as never, makeConfig() as never);

    const wrongPassword = await service
      .login({ email: 'user@example.com', password: 'wrong-password' }, {})
      .catch((e: Error) => e);
    expect(wrongPassword).toBeInstanceOf(UnauthorizedException);
    expect((wrongPassword as Error).message).toBe('Invalid email or password');

    prisma.user.findUnique.mockResolvedValue(null);
    const unknownEmail = await service
      .login({ email: 'nobody@example.com', password: 'whatever-password' }, {})
      .catch((e: Error) => e);
    expect(unknownEmail).toBeInstanceOf(UnauthorizedException);
    expect((unknownEmail as Error).message).toBe('Invalid email or password');
  });

  it('refresh rotates the token and revokes the old session', async () => {
    const prisma = makePrisma();
    prisma.session.findUnique.mockResolvedValue({
      id: 's1',
      userId: 'user-1',
      userAgent: null,
      ipAddress: null,
      revokedAt: null,
      replacedById: null,
      expiresAt: new Date(Date.now() + 1000 * 60 * 60),
      user: baseUser,
    });
    const service = new AuthService(prisma as never, makeJwt() as never, makeConfig() as never);

    const result = await service.refresh('old-refresh-token');
    expect(result.refreshToken).toBeTruthy();
    expect(result.refreshToken).not.toBe('old-refresh-token');
    expect(prisma.$transaction).toHaveBeenCalled();
  });

  it('refresh rejects a reused (revoked) token and revokes the chain', async () => {
    const prisma = makePrisma();
    prisma.session.findUnique.mockResolvedValue({
      id: 's1',
      userId: 'user-1',
      revokedAt: new Date(),
      replacedById: 's2',
      expiresAt: new Date(Date.now() + 1000 * 60 * 60),
      user: baseUser,
    });
    prisma.session.update.mockResolvedValue({});
    const service = new AuthService(prisma as never, makeJwt() as never, makeConfig() as never);

    await expect(service.refresh('reused-token')).rejects.toBeInstanceOf(UnauthorizedException);
    expect(prisma.session.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 's1' } }),
    );
  });

  it('refresh rejects unknown and expired tokens', async () => {
    const prisma = makePrisma();
    const service = new AuthService(prisma as never, makeJwt() as never, makeConfig() as never);

    prisma.session.findUnique.mockResolvedValue(null);
    await expect(service.refresh('nope')).rejects.toBeInstanceOf(UnauthorizedException);

    prisma.session.findUnique.mockResolvedValue({
      id: 's1',
      userId: 'user-1',
      revokedAt: null,
      replacedById: null,
      expiresAt: new Date(Date.now() - 1000),
      user: baseUser,
    });
    await expect(service.refresh('expired')).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('logout revokes the session', async () => {
    const prisma = makePrisma();
    prisma.session.findUnique.mockResolvedValue({ id: 's1', replacedById: null, revokedAt: null });
    prisma.session.update.mockResolvedValue({});
    const service = new AuthService(prisma as never, makeJwt() as never, makeConfig() as never);

    await service.logout('some-token');
    expect(prisma.session.findUnique).toHaveBeenCalledWith({
      where: { tokenHash: hashToken('some-token') },
    });
    expect(prisma.session.update).toHaveBeenCalled();
  });
});
