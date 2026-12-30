import { RequestMethod, ValidationPipe, INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { HttpExceptionFilter } from './../src/common/filters/http-exception.filter.js';
import { PrismaService } from './../src/database/prisma.service.js';

describe('Saved items (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const tag = randomUUID().slice(0, 8);
  const emailA = `e2e-sv-${tag}-a@example.com`;
  const emailB = `e2e-sv-${tag}-b@example.com`;
  const password = 'Str0ng-Password!';
  let tokenA = '';
  let tokenB = '';

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` }) as Record<string, string>;

  async function register(email: string): Promise<string> {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ email, password })
      .expect(201);
    return res.body.accessToken as string;
  }

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api/v1', {
      exclude: [
        { path: 'health', method: RequestMethod.GET },
        { path: 'health/live', method: RequestMethod.GET },
      ],
    });
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    app.useGlobalFilters(new HttpExceptionFilter());
    prisma = moduleFixture.get(PrismaService);
    await app.init();

    tokenA = await register(emailA);
    tokenB = await register(emailB);
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { email: { startsWith: `e2e-sv-${tag}-` } } });
    await app.close();
  });

  it('requires authentication', async () => {
    await request(app.getHttpServer()).get('/api/v1/saved-items').expect(401);
    await request(app.getHttpServer()).post('/api/v1/saved-items').send({ url: 'https://a.com' }).expect(401);
  });

  it('creates an item with PENDING extraction status', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/saved-items')
      .set(auth(tokenA))
      .send({ url: 'https://example.com/first?utm_source=newsletter#frag' })
      .expect(201);

    expect(res.body.originalUrl).toBe('https://example.com/first?utm_source=newsletter#frag');
    expect(res.body.normalizedUrl).toBe('https://example.com/first');
    expect(res.body.extractionStatus).toBe('PENDING');
    expect(res.body.isFavorite).toBe(false);
  });

  it('rejects invalid URLs (400)', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/saved-items')
      .set(auth(tokenA))
      .send({ url: 'ftp://example.com/file' })
      .expect(400);
  });

  it('returns 409 with the existing item for a duplicate normalised URL', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/saved-items')
      .set(auth(tokenA))
      .send({ url: 'https://example.com/dup-check' })
      .expect(201);
    const dup = await request(app.getHttpServer())
      .post('/api/v1/saved-items')
      .set(auth(tokenA))
      .send({ url: 'https://EXAMPLE.com/dup-check/?utm_medium=x' })
      .expect(409);
    expect(dup.body.message).toBe('This URL is already saved');
    expect(dup.body.existingItem.normalizedUrl).toBe('https://example.com/dup-check');
  });

  it('lets a different user save the same URL', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/saved-items')
      .set(auth(tokenB))
      .send({ url: 'https://example.com/first' })
      .expect(201);
  });

  it('pages with a cursor and keeps pages consistent', async () => {
    for (let i = 0; i < 5; i++) {
      await request(app.getHttpServer())
        .post('/api/v1/saved-items')
        .set(auth(tokenB))
        .send({ url: `https://example.com/page-${i}` })
        .expect(201);
    }
    const first = await request(app.getHttpServer())
      .get('/api/v1/saved-items?limit=2')
      .set(auth(tokenB))
      .expect(200);
    expect(first.body.data).toHaveLength(2);
    expect(first.body.hasMore).toBe(true);

    const second = await request(app.getHttpServer())
      .get(`/api/v1/saved-items?limit=2&cursor=${encodeURIComponent(first.body.nextCursor)}`)
      .set(auth(tokenB))
      .expect(200);

    const ids = new Set([...first.body.data, ...second.body.data].map((i: { id: string }) => i.id));
    expect(ids.size).toBe(4);
  });

  it('filters by favourite and searched text; search is user-scoped', async () => {
    const fav = await request(app.getHttpServer())
      .post('/api/v1/saved-items')
      .set(auth(tokenA))
      .send({ url: 'https://example.com/unique-favourite', isFavorite: true })
      .expect(201);
    await request(app.getHttpServer())
      .patch(`/api/v1/saved-items/${fav.body.id}`)
      .set(auth(tokenA))
      .send({ title: 'Zebra Notes' })
      .expect(200);

    const favourites = await request(app.getHttpServer())
      .get('/api/v1/saved-items?isFavorite=true')
      .set(auth(tokenA))
      .expect(200);
    expect(favourites.body.data.every((i: { isFavorite: boolean }) => i.isFavorite)).toBe(true);

    const searched = await request(app.getHttpServer())
      .get('/api/v1/saved-items?q=zebra')
      .set(auth(tokenA))
      .expect(200);
    expect(searched.body.data).toHaveLength(1);

    // The same search on another user's archive finds nothing.
    const otherUser = await request(app.getHttpServer())
      .get('/api/v1/saved-items?q=zebra')
      .set(auth(tokenB))
      .expect(200);
    expect(otherUser.body.data).toHaveLength(0);
  });

  it('archives and unarchives', async () => {
    const created = await request(app.getHttpServer())
      .post('/api/v1/saved-items')
      .set(auth(tokenA))
      .send({ url: 'https://example.com/to-archive' })
      .expect(201);

    const archived = await request(app.getHttpServer())
      .patch(`/api/v1/saved-items/${created.body.id}`)
      .set(auth(tokenA))
      .send({ isArchived: true })
      .expect(200);
    expect(archived.body.isArchived).toBe(true);
    expect(archived.body.archivedAt).toBeTruthy();

    const listed = await request(app.getHttpServer())
      .get('/api/v1/saved-items?isArchived=true')
      .set(auth(tokenA))
      .expect(200);
    expect(listed.body.data.some((i: { id: string }) => i.id === created.body.id)).toBe(true);

    const restored = await request(app.getHttpServer())
      .patch(`/api/v1/saved-items/${created.body.id}`)
      .set(auth(tokenA))
      .send({ isArchived: false })
      .expect(200);
    expect(restored.body.archivedAt).toBeNull();
  });

  it('records a visit', async () => {
    const created = await request(app.getHttpServer())
      .post('/api/v1/saved-items')
      .set(auth(tokenA))
      .send({ url: 'https://example.com/visit-me' })
      .expect(201);
    const visited = await request(app.getHttpServer())
      .post(`/api/v1/saved-items/${created.body.id}/visit`)
      .set(auth(tokenA))
      .expect(200);
    expect(visited.body.lastVisitedAt).toBeTruthy();
  });

  it('refuses to modify protected fields', async () => {
    const created = await request(app.getHttpServer())
      .post('/api/v1/saved-items')
      .set(auth(tokenA))
      .send({ url: 'https://example.com/protected' })
      .expect(201);
    await request(app.getHttpServer())
      .patch(`/api/v1/saved-items/${created.body.id}`)
      .set(auth(tokenA))
      .send({ extractionStatus: 'COMPLETED' })
      .expect(400);
    await request(app.getHttpServer())
      .patch(`/api/v1/saved-items/${created.body.id}`)
      .set(auth(tokenA))
      .send({ userId: randomUUID() })
      .expect(400);
  });

  it('prevents cross-user access', async () => {
    const created = await request(app.getHttpServer())
      .post('/api/v1/saved-items')
      .set(auth(tokenA))
      .send({ url: 'https://example.com/private-to-a' })
      .expect(201);

    await request(app.getHttpServer())
      .get(`/api/v1/saved-items/${created.body.id}`)
      .set(auth(tokenB))
      .expect(404);
    await request(app.getHttpServer())
      .patch(`/api/v1/saved-items/${created.body.id}`)
      .set(auth(tokenB))
      .send({ title: 'hijacked' })
      .expect(404);
    await request(app.getHttpServer())
      .delete(`/api/v1/saved-items/${created.body.id}`)
      .set(auth(tokenB))
      .expect(404);

    await request(app.getHttpServer())
      .get(`/api/v1/saved-items/${created.body.id}`)
      .set(auth(tokenA))
      .expect(200);
  });

  it('moves an item to trash, lists it, restores it, and can purge it', async () => {
    const created = await request(app.getHttpServer())
      .post('/api/v1/saved-items')
      .set(auth(tokenA))
      .send({ url: 'https://example.com/delete-me' })
      .expect(201);

    await request(app.getHttpServer())
      .delete(`/api/v1/saved-items/${created.body.id}`)
      .set(auth(tokenA))
      .expect(204);
    await request(app.getHttpServer())
      .get(`/api/v1/saved-items/${created.body.id}`)
      .set(auth(tokenA))
      .expect(404);

    const trash = await request(app.getHttpServer())
      .get('/api/v1/saved-items/trash')
      .set(auth(tokenA))
      .expect(200);
    expect(trash.body.data.some((item: { id: string; deletedAt: string | null }) => item.id === created.body.id && item.deletedAt)).toBe(true);

    const restored = await request(app.getHttpServer())
      .post(`/api/v1/saved-items/${created.body.id}/restore`)
      .set(auth(tokenA))
      .expect(200);
    expect(restored.body.deletedAt).toBeNull();
    await request(app.getHttpServer())
      .get(`/api/v1/saved-items/${created.body.id}`)
      .set(auth(tokenA))
      .expect(200);

    await request(app.getHttpServer())
      .delete(`/api/v1/saved-items/${created.body.id}`)
      .set(auth(tokenA))
      .expect(204);
    await request(app.getHttpServer())
      .delete(`/api/v1/saved-items/${created.body.id}/purge`)
      .set(auth(tokenA))
      .expect(204);
    await request(app.getHttpServer())
      .post(`/api/v1/saved-items/${created.body.id}/restore`)
      .set(auth(tokenA))
      .expect(404);
  });

  it('restores a trashed item when the same URL is saved again', async () => {
    const created = await request(app.getHttpServer())
      .post('/api/v1/saved-items')
      .set(auth(tokenA))
      .send({ url: 'https://example.com/trash-resave' })
      .expect(201);
    await request(app.getHttpServer())
      .delete(`/api/v1/saved-items/${created.body.id}`)
      .set(auth(tokenA))
      .expect(204);

    const resaved = await request(app.getHttpServer())
      .post('/api/v1/saved-items')
      .set(auth(tokenA))
      .send({ url: 'https://example.com/trash-resave' })
      .expect(201);
    expect(resaved.body.id).toBe(created.body.id);
    expect(resaved.body.deletedAt).toBeNull();
  });

  it('returns library stats that exclude trashed items from live totals', async () => {
    const beforeB = await request(app.getHttpServer())
      .get('/api/v1/saved-items/stats')
      .set(auth(tokenB))
      .expect(200);
    const live = await request(app.getHttpServer())
      .post('/api/v1/saved-items')
      .set(auth(tokenA))
      .send({ url: `https://example.com/stats-live-${tag}` })
      .expect(201);
    const trashed = await request(app.getHttpServer())
      .post('/api/v1/saved-items')
      .set(auth(tokenA))
      .send({ url: `https://example.com/stats-trash-${tag}` })
      .expect(201);
    await request(app.getHttpServer())
      .patch(`/api/v1/saved-items/${live.body.id}`)
      .set(auth(tokenA))
      .send({ isFavorite: true })
      .expect(200);
    await request(app.getHttpServer())
      .delete(`/api/v1/saved-items/${trashed.body.id}`)
      .set(auth(tokenA))
      .expect(204);

    const stats = await request(app.getHttpServer())
      .get('/api/v1/saved-items/stats')
      .set(auth(tokenA))
      .expect(200);
    expect(stats.body.total).toBeGreaterThanOrEqual(1);
    expect(stats.body.recent).toBeGreaterThanOrEqual(1);
    expect(stats.body.favourites).toBeGreaterThanOrEqual(1);
    expect(stats.body.trash).toBeGreaterThanOrEqual(1);
    expect(stats.body.unread).toBeGreaterThanOrEqual(1);

    const other = await request(app.getHttpServer())
      .get('/api/v1/saved-items/stats')
      .set(auth(tokenB))
      .expect(200);
    expect(other.body).toEqual(beforeB.body);
  });

  it('rejects assigning another user’s collection on create', async () => {
    const userB = await prisma.user.findUniqueOrThrow({ where: { email: emailB } });
    const collectionB = await prisma.collection.create({
      data: { userId: userB.id, name: `Private ${tag}`, normalizedName: `private ${tag}` },
    });
    await request(app.getHttpServer())
      .post('/api/v1/saved-items')
      .set(auth(tokenA))
      .send({ url: 'https://example.com/with-foreign-collection', collectionIds: [collectionB.id] })
      .expect(404);
  });
  it('refuses to preview private addresses and invalid URLs', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/saved-items/preview')
      .set(auth(tokenA))
      .send({ url: 'http://127.0.0.1:8000/health' })
      .expect(422);
    await request(app.getHttpServer())
      .post('/api/v1/saved-items/preview')
      .set(auth(tokenA))
      .send({ url: 'file:///etc/passwd' })
      .expect(400);
    await request(app.getHttpServer())
      .post('/api/v1/saved-items/preview')
      .send({ url: 'https://example.com' })
      .expect(401);
  });

  it('exports only the caller’s live items', async () => {
    const token = await register(`e2e-sv-${tag}-export@example.com`);
    const save = (url: string) =>
      request(app.getHttpServer()).post('/api/v1/saved-items').set(auth(token)).send({ url }).expect(201);
    await save('https://example.com/export-keep');
    const gone = await save('https://example.com/export-trashed');
    await request(app.getHttpServer()).delete(`/api/v1/saved-items/${gone.body.id}`).set(auth(token)).expect(204);

    const res = await request(app.getHttpServer()).get('/api/v1/saved-items/export').set(auth(token)).expect(200);

    expect(res.headers['content-disposition']).toContain('attachment');
    expect(res.body.version).toBe(1);
    expect(res.body.items.map((item: { url: string }) => item.url)).toEqual(['https://example.com/export-keep']);
  });

  it('empties only the caller’s trash', async () => {
    const mine = await register(`e2e-sv-${tag}-empty@example.com`);
    const theirs = await register(`e2e-sv-${tag}-other@example.com`);
    const trash = async (token: string) => {
      const saved = await request(app.getHttpServer())
        .post('/api/v1/saved-items')
        .set(auth(token))
        .send({ url: 'https://example.com/empty-me' })
        .expect(201);
      await request(app.getHttpServer()).delete(`/api/v1/saved-items/${saved.body.id}`).set(auth(token)).expect(204);
    };
    await trash(mine);
    await trash(theirs);

    const res = await request(app.getHttpServer()).delete('/api/v1/saved-items/trash').set(auth(mine)).expect(200);
    expect(res.body).toEqual({ purged: 1 });

    const other = await request(app.getHttpServer()).get('/api/v1/saved-items/trash').set(auth(theirs)).expect(200);
    expect(other.body.data).toHaveLength(1);
  });

});
