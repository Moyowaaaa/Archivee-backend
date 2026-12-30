import { RequestMethod, ValidationPipe, INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { HttpExceptionFilter } from './../src/common/filters/http-exception.filter.js';
import { PrismaService } from './../src/database/prisma.service.js';

describe('Collections and tags (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const tag = randomUUID().slice(0, 8);
  const emailA = `e2e-org-${tag}-a@example.com`;
  const emailB = `e2e-org-${tag}-b@example.com`;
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

  async function saveItem(token: string, url: string): Promise<string> {
    const res = await request(app.getHttpServer())
      .post('/api/v1/saved-items')
      .set(auth(token))
      .send({ url })
      .expect(201);
    return res.body.id as string;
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
    await prisma.user.deleteMany({ where: { email: { startsWith: `e2e-org-${tag}-` } } });
    await app.close();
  });

  it('creates and lists collections; duplicates are case-insensitive per user', async () => {
    const created = await request(app.getHttpServer())
      .post('/api/v1/collections')
      .set(auth(tokenA))
      .send({ name: '  Work  ', description: 'Things to do' })
      .expect(201);
    expect(created.body.name).toBe('Work');
    expect(created.body.itemCount).toBe(0);

    await request(app.getHttpServer())
      .post('/api/v1/collections')
      .set(auth(tokenA))
      .send({ name: 'wOrK' })
      .expect(409);

    // Same name is allowed for a different user.
    await request(app.getHttpServer())
      .post('/api/v1/collections')
      .set(auth(tokenB))
      .send({ name: 'work' })
      .expect(201);

    const list = await request(app.getHttpServer()).get('/api/v1/collections').set(auth(tokenA)).expect(200);
    expect(list.body).toHaveLength(1);
  });

  it('updates and deletes a collection without deleting its saved items', async () => {
    const collection = await request(app.getHttpServer())
      .post('/api/v1/collections')
      .set(auth(tokenA))
      .send({ name: `Reading ${tag}` })
      .expect(201);
    const itemId = await saveItem(tokenA, `https://example.com/collection-${tag}`);

    await request(app.getHttpServer())
      .post(`/api/v1/collections/${collection.body.id}/items/${itemId}`)
      .set(auth(tokenA))
      .expect(201);
    // Re-adding is harmless (no duplicate association).
    await request(app.getHttpServer())
      .post(`/api/v1/collections/${collection.body.id}/items/${itemId}`)
      .set(auth(tokenA))
      .expect(201);

    const details = await request(app.getHttpServer())
      .get(`/api/v1/collections/${collection.body.id}`)
      .set(auth(tokenA))
      .expect(200);
    expect(details.body.itemCount).toBe(1);
    expect(details.body.savedItems.data).toHaveLength(1);

    await request(app.getHttpServer())
      .delete(`/api/v1/saved-items/${itemId}`)
      .set(auth(tokenA))
      .expect(204);
    const afterTrash = await request(app.getHttpServer())
      .get(`/api/v1/collections/${collection.body.id}`)
      .set(auth(tokenA))
      .expect(200);
    expect(afterTrash.body.itemCount).toBe(0);
    await request(app.getHttpServer())
      .post(`/api/v1/saved-items/${itemId}/restore`)
      .set(auth(tokenA))
      .expect(200);

    const filtered = await request(app.getHttpServer())
      .get(`/api/v1/saved-items?collectionId=${collection.body.id}`)
      .set(auth(tokenA))
      .expect(200);
    expect(filtered.body.data).toHaveLength(1);

    const renamed = await request(app.getHttpServer())
      .patch(`/api/v1/collections/${collection.body.id}`)
      .set(auth(tokenA))
      .send({ name: `Reading renamed ${tag}` })
      .expect(200);
    expect(renamed.body.name).toBe(`Reading renamed ${tag}`);

    await request(app.getHttpServer())
      .delete(`/api/v1/collections/${collection.body.id}/items/${itemId}`)
      .set(auth(tokenA))
      .expect(204);
    await request(app.getHttpServer())
      .delete(`/api/v1/collections/${collection.body.id}`)
      .set(auth(tokenA))
      .expect(204);
    await request(app.getHttpServer())
      .get(`/api/v1/saved-items/${itemId}`)
      .set(auth(tokenA))
      .expect(200);
  });

  it('creates, renames and deletes tags; names are case-insensitive per user', async () => {
    const created = await request(app.getHttpServer())
      .post('/api/v1/tags')
      .set(auth(tokenA))
      .send({ name: `  tech ${tag}  ` })
      .expect(201);
    expect(created.body.name).toBe(`tech ${tag}`);

    await request(app.getHttpServer())
      .post('/api/v1/tags')
      .set(auth(tokenA))
      .send({ name: `TECH ${tag}` })
      .expect(409);

    const renamed = await request(app.getHttpServer())
      .patch(`/api/v1/tags/${created.body.id}`)
      .set(auth(tokenA))
      .send({ name: `Technology ${tag}` })
      .expect(200);
    expect(renamed.body.name).toBe(`Technology ${tag}`);

    await request(app.getHttpServer()).delete(`/api/v1/tags/${created.body.id}`).set(auth(tokenA)).expect(204);
  });

  it('applies and removes tags; filters by tag; deleting the tag keeps the item', async () => {
    const createdTag = await request(app.getHttpServer())
      .post('/api/v1/tags')
      .set(auth(tokenA))
      .send({ name: `tagged-${tag}` })
      .expect(201);
    const itemId = await saveItem(tokenA, `https://example.com/tagged-${tag}`);

    await request(app.getHttpServer())
      .post(`/api/v1/tags/${createdTag.body.id}/items/${itemId}`)
      .set(auth(tokenA))
      .expect(201);
    await request(app.getHttpServer())
      .post(`/api/v1/tags/${createdTag.body.id}/items/${itemId}`)
      .set(auth(tokenA))
      .expect(201);

    const filtered = await request(app.getHttpServer())
      .get(`/api/v1/saved-items?tagId=${createdTag.body.id}`)
      .set(auth(tokenA))
      .expect(200);
    expect(filtered.body.data).toHaveLength(1);
    expect(filtered.body.data[0].tags).toEqual([{ id: createdTag.body.id, name: `tagged-${tag}` }]);

    await request(app.getHttpServer())
      .delete(`/api/v1/tags/${createdTag.body.id}`)
      .set(auth(tokenA))
      .expect(204);
    await request(app.getHttpServer())
      .get(`/api/v1/saved-items/${itemId}`)
      .set(auth(tokenA))
      .expect(200);
  });

  it('prevents cross-user operations on collections and tags', async () => {
    const collection = await request(app.getHttpServer())
      .post('/api/v1/collections')
      .set(auth(tokenA))
      .send({ name: `Private collection ${tag}` })
      .expect(201);
    const createdTag = await request(app.getHttpServer())
      .post('/api/v1/tags')
      .set(auth(tokenA))
      .send({ name: `private-tag-${tag}` })
      .expect(201);
    const itemId = await saveItem(tokenB, `https://example.com/cross-${tag}`);

    await request(app.getHttpServer()).get(`/api/v1/collections/${collection.body.id}`).set(auth(tokenB)).expect(404);
    await request(app.getHttpServer()).patch(`/api/v1/collections/${collection.body.id}`).set(auth(tokenB)).send({ name: 'x' }).expect(404);
    await request(app.getHttpServer()).delete(`/api/v1/collections/${collection.body.id}`).set(auth(tokenB)).expect(404);
    await request(app.getHttpServer())
      .post(`/api/v1/collections/${collection.body.id}/items/${itemId}`)
      .set(auth(tokenB))
      .expect(404);
    await request(app.getHttpServer())
      .post(`/api/v1/tags/${createdTag.body.id}/items/${itemId}`)
      .set(auth(tokenA))
      .expect(404);
    await request(app.getHttpServer()).patch(`/api/v1/tags/${createdTag.body.id}`).set(auth(tokenB)).send({ name: 'x' }).expect(404);
  });
});
