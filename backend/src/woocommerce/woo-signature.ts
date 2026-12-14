import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * WooCommerce signs webhook deliveries with base64(HMAC-SHA256(raw body, secret))
 * in the X-WC-Webhook-Signature header. The raw, unparsed body must be used.
 */
export function computeWooSignature(rawBody: Buffer, secret: string): string {
  return createHmac('sha256', secret).update(rawBody).digest('base64');
}

export function verifyWooSignature(rawBody: Buffer, signature: string | undefined, secret: string): boolean {
  if (!signature) return false;
  const expected = Buffer.from(computeWooSignature(rawBody, secret));
  const given = Buffer.from(signature.trim());
  return expected.length === given.length && timingSafeEqual(expected, given);
}

/** WooCommerce sends `webhook_id=<n>` (form-encoded, unsigned) once when a webhook is created. */
export function isWooPing(rawBody: Buffer, contentType: string | undefined): boolean {
  if (!contentType?.includes('application/x-www-form-urlencoded')) return false;
  return /^webhook_id=\d+$/.test(rawBody.toString('utf8').trim());
}
