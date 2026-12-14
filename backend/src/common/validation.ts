import { ArgumentMetadata, BadRequestException, PipeTransform } from '@nestjs/common';
import { z, ZodType } from 'zod';

/** Validates and strips request input with a zod schema. Usage: @Body(new ZodPipe(schema)). */
export class ZodPipe<T extends ZodType> implements PipeTransform {
  constructor(private readonly schema: T) {}

  transform(value: unknown, _meta: ArgumentMetadata): z.infer<T> {
    const result = this.schema.safeParse(value);
    if (!result.success) {
      throw new BadRequestException({
        message: 'Validation failed',
        issues: result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }
    return result.data;
  }
}

export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export const idParam = z.coerce.number().int().positive();

/** Idempotency-Key header format: UUID or similar opaque token, 8..80 chars. */
export const idempotencyKeySchema = z
  .string()
  .min(8)
  .max(80)
  .regex(/^[A-Za-z0-9_\-:.]+$/);

export function parseIdempotencyKey(header: string | string[] | undefined): string {
  const value = Array.isArray(header) ? header[0] : header;
  const r = idempotencyKeySchema.safeParse(value);
  if (!r.success) throw new BadRequestException('A valid Idempotency-Key header is required');
  return r.data;
}

export function parseDateRange(from?: string, to?: string): { from: Date; to: Date } {
  const schema = z.object({ from: z.iso.datetime({ offset: true }).or(z.iso.date()), to: z.iso.datetime({ offset: true }).or(z.iso.date()) });
  const r = schema.safeParse({ from, to });
  if (!r.success) throw new BadRequestException('from and to must be ISO dates');
  const f = new Date(r.data.from);
  const t = new Date(r.data.to);
  if (f > t) throw new BadRequestException('from must be before to');
  if (t.getTime() - f.getTime() > 400 * 86400_000) throw new BadRequestException('Range too large (max 400 days)');
  return { from: f, to: t };
}
