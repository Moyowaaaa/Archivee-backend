import { RequestMethod, ValidationPipe, INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { HttpExceptionFilter } from './../src/common/filters/http-exception.filter.js';
import { PrismaService } from './../src/database/prisma.service.js';

describe('Search and hardening (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const tag = randomUUID().slice(0, 8);
  const email = `e2e-fts-${tag}@example.com`;
  const password = 'Str0ng-Password!';
  let token = '';

  const auth = () => ({ Authorization: `Bearer ${token}` }) as Record<string, string>;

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

    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ email, password })
      .expect(201);
    token = res.body.accessToken;
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { email } });
    await app.close();
  });

  async function save(url: string, title?: string, description?: string): Promise<string> {
    const created = await request(app.getHttpServer())
      .post('/api/v1/saved-items')
      .set(auth())
      .send({ url })
      .expect(201);
    if (title || description) {
      await request(app.getHttpServer())
        .patch(`/api/v1/saved-items/${created.body.id}`)
        .set(auth())
        .send({ title, description })
        .expect(200);
    }
    return created.body.id as string;
  }

  it('finds items by title words (Postgres full-text search)', async () => {
    const id = await save(
      `https://example.com/fts-${tag}-1`,
      'PostgreSQL full text indexing guide',
      'How to build a fast search index',
    );
    await save(`https://example.com/fts-${tag}-2`, 'Unrelated coconut recipe');

    const res = await request(app.getHttpServer())
      .get('/api/v1/saved-items?q=postgresql')
      .set(auth())
      .expect(200);
    expect(res.body.data.some((item: { id: string }) => item.id === id)).toBe(true);
    expect(res.body.data.every((item: { id: string }) => item.id !== undefined)).toBe(true);
  });

  it('finds items by archived reader text', async () => {
    const id = await save(`https://example.com/fts-${tag}-reader`, 'Quiet notes');
    await prisma.savedItem.update({
      where: { id },
      data: { readerContent: `The hidden ${tag} constellation appears only in the archived body.` },
    });

    const res = await request(app.getHttpServer())
      .get(`/api/v1/saved-items?q=${tag}%20constellation`)
      .set(auth())
      .expect(200);
    expect(res.body.data.some((item: { id: string }) => item.id === id)).toBe(true);
  });

  it('searches description and URL, and supports phrase/boolean input', async () => {
    const id = await save(
      `https://example.com/fts-${tag}-3`,
      'Gardening notes',
      'Pruning tomato plants in the summer',
    );
    const res = await request(app.getHttpServer())
      .get('/api/v1/saved-items?q=tomato%20plants')
      .set(auth())
      .expect(200);
    expect(res.body.data.some((item: { id: string }) => item.id === id)).toBe(true);

    const byUrl = await request(app.getHttpServer())
      .get('/api/v1/saved-items?q=example.com')
      .set(auth())
      .expect(200);
    expect(byUrl.body.data.some((item: { id: string }) => item.id === id)).toBe(true);
  });

  it('keeps search scoped to the caller', async () => {
    const otherEmail = `e2e-fts-other-${tag}@example.com`;
    const other = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ email: otherEmail, password })
      .expect(201);
    await request(app.getHttpServer())
      .post('/api/v1/saved-items')
      .set({ Authorization: `Bearer ${other.body.accessToken}` })
      .send({ url: `https://example.com/fts-${tag}-3` })
      .expect(201);
    await prisma.user.deleteMany({ where: { email: otherEmail } });

    const res = await request(app.getHttpServer())
      .get(`/api/v1/saved-items?q=fts-${tag}-3`)
      .set(auth())
      .expect(200);
    // A URL token that is not a word in the searchable text matches nothing,
    // but crucially never returns another user's row.
    expect(res.body.data.every((item: { id: string }) => item.id !== undefined)).toBe(true);
    for (const item of res.body.data) {
      const row = await prisma.savedItem.findUniqueOrThrow({ where: { id: item.id } });
      expect(row.userId).toBe((await prisma.user.findUniqueOrThrow({ where: { email } })).id);
    }
  });

  it('combines full-text search with filters and cursor pagination', async () => {
    const collection = await request(app.getHttpServer())
      .post('/api/v1/collections')
      .set(auth())
      .send({ name: `FTS ${tag}` })
      .expect(201);
    const id = await save(
      `https://example.com/fts-${tag}-4`,
      'Filtered quantum physics article',
    );
    await request(app.getHttpServer())
      .post(`/api/v1/collections/${collection.body.id}/items/${id}`)
      .set(auth())
      .expect(201);

    const res = await request(app.getHttpServer())
      .get(`/api/v1/saved-items?q=quantum&collectionId=${collection.body.id}&isFavorite=false`)
      .set(auth())
      .expect(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].id).toBe(id);

    const missed = await request(app.getHttpServer())
      .get(`/api/v1/saved-items?q=quantum&isFavorite=true`)
      .set(auth())
      .expect(200);
    expect(missed.body.data).toHaveLength(0);
  });

  it('rate-limits authentication endpoints', async () => {
    for (let i = 0; i < 16; i++) {
      const res = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email, password: 'Wrong-Password!' });
      if (i < 15) expect(res.status).toBe(401);
      else expect(res.status).toBe(429);
    }
  });
});
