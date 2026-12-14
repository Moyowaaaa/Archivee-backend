import { RequestMethod, ValidationPipe, INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { HttpExceptionFilter } from './../src/common/filters/http-exception.filter.js';

describe('Foundation (e2e)', () => {
  let app: INestApplication<App>;

  beforeEach(async () => {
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
    await app.init();
  });

  it('/health/live (GET) — liveness, no DB', () => {
    return request(app.getHttpServer()).get('/health/live').expect(200).expect({ status: 'ok' });
  });

  it('/health (GET) — readiness, DB reachable', () => {
    return request(app.getHttpServer())
      .get('/health')
      .expect(200)
      .expect((res) => {
        if (res.body.status !== 'ok')
          throw new Error(`expected status ok, got ${JSON.stringify(res.body)}`);
      });
  });

  it('/api/v1/unknown (GET) — unknown route is 404', () => {
    return request(app.getHttpServer()).get('/api/v1/unknown-route-xyz').expect(404);
  });

  afterEach(async () => {
    await app.close();
  });
});
