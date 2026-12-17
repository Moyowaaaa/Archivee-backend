import { RequestMethod, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module.js';
import { HttpExceptionFilter } from './common/filters/http-exception.filter.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const config = app.get(ConfigService);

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

  const frontendUrl = config.get<string>('FRONTEND_URL') ?? 'http://localhost:3001';
  const allowedOrigins =
    config.get<string>('NODE_ENV') === 'development'
      ? [frontendUrl, 'http://localhost:3000', 'http://127.0.0.1:3000', 'http://localhost:3001', 'http://127.0.0.1:3001']
      : [frontendUrl];
  app.enableCors({ origin: allowedOrigins, credentials: true });

  const docConfig = new DocumentBuilder()
    .setTitle('Archive API')
    .setDescription('Personal internet archive — saved items, collections, tags')
    .setVersion('1.0')
    .addBearerAuth()
    .build();
  const document = SwaggerModule.createDocument(app, docConfig);
  SwaggerModule.setup('docs', app, document);

  app.enableShutdownHooks();
  const port = config.get<number>('PORT') ?? 8000;
  await app.listen(port);
  // eslint-disable-next-line no-console
  console.log(`Archive API listening on http://localhost:${port}/api/v1 — docs at /docs`);
}

await bootstrap();
