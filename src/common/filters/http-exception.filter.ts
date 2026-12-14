import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse();
    const request = ctx.getRequest();

    if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      const map: Record<string, { status: number; message: string }> = {
        P2002: { status: HttpStatus.CONFLICT, message: 'Resource already exists' },
        P2025: { status: HttpStatus.NOT_FOUND, message: 'Resource not found' },
        P2003: { status: HttpStatus.BAD_REQUEST, message: 'Invalid reference' },
      };
      const mapped = map[exception.code] ?? {
        status: HttpStatus.INTERNAL_SERVER_ERROR,
        message: 'Internal server error',
      };
      if (mapped.status >= 500) this.logger.error(exception.message, exception.stack);
      response.status(mapped.status).json({
        statusCode: mapped.status,
        message: mapped.message,
        path: request.url,
        timestamp: new Date().toISOString(),
      });
      return;
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();
      if (status >= 500) this.logger.error(exception.message, exception.stack);

      if (typeof body === 'object' && body !== null) {
        const { message, ...rest } = body as Record<string, unknown>;
        response.status(status).json({
          ...rest,
          statusCode: status,
          message,
          path: request.url,
          timestamp: new Date().toISOString(),
        });
        return;
      }

      response.status(status).json({
        statusCode: status,
        message: body,
        path: request.url,
        timestamp: new Date().toISOString(),
      });
      return;
    }

    this.logger.error(
      exception instanceof Error ? exception.message : String(exception),
      exception instanceof Error ? exception.stack : undefined,
    );
    response.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      message: 'Internal server error',
      path: request.url,
      timestamp: new Date().toISOString(),
    });
  }
}
