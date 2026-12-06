import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import type { Request, Response } from 'express';
import { ZodError } from 'zod';

/** Единый формат ошибок API: { statusCode, code, message, details? }. */
@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger('Http');

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<Request>();

    if (exception instanceof ZodError) {
      res.status(400).json({
        statusCode: 400,
        code: 'VALIDATION',
        message: 'Некорректные данные',
        details: exception.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
      return;
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();
      if (typeof body === 'object' && body && 'code' in body) {
        res.status(status).json(body);
      } else {
        const message = typeof body === 'string' ? body : ((body as { message?: string }).message ?? exception.message);
        res.status(status).json({ statusCode: status, code: status === 404 ? 'NOT_FOUND' : 'HTTP_ERROR', message });
      }
      return;
    }

    this.logger.error({ msg: 'unhandled error', path: req.path, error: String((exception as Error)?.message ?? exception), stack: (exception as Error)?.stack });
    res.status(500).json({ statusCode: 500, code: 'INTERNAL', message: 'Внутренняя ошибка' });
  }
}
