import { Body, Controller, Delete, Get, Global, HttpCode, Injectable, Logger, Module, Param, Post, Put } from '@nestjs/common';
import { createSign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { PrismaService } from '../prisma/prisma.service';
import { env } from '../config/env';
import { AuthUser, CurrentUser } from '../common/auth-context';
import { ZodPipe } from '../common/validation';

export const NOTIFICATION_EVENTS = [
  'order.new',
  'order.cancelled',
  'delivery.assigned',
  'delivery.reassigned',
  'delivery.cancelled',
  'delivery.failed',
  'delivery.completed',
  'inventory.low',
  'inventory.out',
  'financial.alert',
  'sync.failure',
  'orders.reminder',
] as const;
export type NotificationEvent = (typeof NOTIFICATION_EVENTS)[number];

interface ServiceAccount {
  client_email: string;
  private_key: string;
  token_uri: string;
}

/** What a tap opens, and how loud a new-order alert is (bigger orders stand out more). */
export interface PushExtra {
  body?: string;
  orderId?: number;
  deliveryJobId?: number;
  tier?: OrderTier;
}
export type OrderTier = 'normal' | 'big' | 'huge';

/** Order value tiers for new-order alerts (CAD). */
export const BIG_ORDER = 250;
export const HUGE_ORDER = 500;
export const orderTier = (total: number): OrderTier => (total >= HUGE_ORDER ? 'huge' : total >= BIG_ORDER ? 'big' : 'normal');

const TIER_STYLE: Record<OrderTier, { channel: string; color: string; priority: string }> = {
  normal: { channel: 'omb-orders', color: '#2E7D32', priority: 'PRIORITY_HIGH' },
  big: { channel: 'omb-orders-big', color: '#F57C00', priority: 'PRIORITY_MAX' },
  huge: { channel: 'omb-orders-big', color: '#D32F2F', priority: 'PRIORITY_MAX' },
};

/**
 * Firebase Cloud Messaging (HTTP v1) sender without the firebase-admin SDK (keeps the deployment small on shared
 * hosting). Never customer names or addresses in a push. New-order alerts to owners / managers show the order value
 * (Paul asked for it); the notification is PRIVATE, so a locked phone hides its content.
 */
@Injectable()
export class NotificationsService {
  private readonly log = new Logger(NotificationsService.name);
  private token: { value: string; expiresAt: number } | null = null;
  private sa: ServiceAccount | null | undefined;
  private projectId: string | null = null;

  constructor(private readonly prisma: PrismaService) {}

  async notifyRoles(roleCodes: string[], event: NotificationEvent, title: string, dedupeKey: string, extra: PushExtra = {}): Promise<void> {
    const users = await this.prisma.user.findMany({ where: { status: 'ACTIVE', roles: { some: { role: { code: { in: roleCodes } } } } }, select: { id: true } });
    for (const u of users) await this.notifyUser(u.id, event, title, `${dedupeKey}:u${u.id}`, extra);
  }

  async notifyUser(userId: number, event: NotificationEvent, title: string, dedupeKey: string, extra: PushExtra = {}): Promise<void> {
    try {
      const pref = await this.prisma.notificationPreference.findUnique({ where: { userId_eventType: { userId, eventType: event } } });
      const already = await this.prisma.notificationLog.findUnique({ where: { dedupeKey } });
      if (already) return;
      if (pref && !pref.enabled) {
        await this.prisma.notificationLog.create({ data: { userId, eventType: event, dedupeKey, title, status: 'SKIPPED', error: 'disabled by user' } });
        return;
      }
      const tokens = await this.prisma.deviceToken.findMany({ where: { userId } });
      if (!tokens.length || !this.serviceAccount()) {
        await this.prisma.notificationLog.create({ data: { userId, eventType: event, dedupeKey, title, status: 'SKIPPED', error: tokens.length ? 'FCM not configured' : 'no device token' } });
        return;
      }
      let error: string | null = null;
      for (const t of tokens) {
        const r = await this.send(t.token, title, event, extra);
        if (r === 'unregistered') await this.prisma.deviceToken.delete({ where: { id: t.id } }).catch(() => undefined);
        else if (r !== 'ok') error = r;
      }
      await this.prisma.notificationLog.create({ data: { userId, eventType: event, dedupeKey, title, status: error ? 'FAILED' : 'SENT', error } });
    } catch (err) {
      // Notifications must never break the business operation that triggered them.
      this.log.warn(`notify failed: ${(err as Error).message}`);
    }
  }

  private serviceAccount(): ServiceAccount | null {
    if (this.sa !== undefined) return this.sa;
    const e = env();
    try {
      let raw: string | null = null;
      if (e.FCM_SERVICE_ACCOUNT_JSON?.trim()) {
        const v = e.FCM_SERVICE_ACCOUNT_JSON.trim();
        raw = v.startsWith('{') ? v : Buffer.from(v, 'base64').toString('utf8'); // pasted JSON or its base64
      } else if (e.FCM_SERVICE_ACCOUNT_JSON_PATH) {
        raw = readFileSync(e.FCM_SERVICE_ACCOUNT_JSON_PATH, 'utf8');
      }
      if (!raw) return (this.sa = null);
      const sa = JSON.parse(raw) as ServiceAccount & { project_id?: string };
      // Pasting can turn the key's "\n" escapes into real or doubled backslashes; normalise both.
      sa.private_key = sa.private_key.replace(/\\n/g, '\n');
      sa.token_uri = sa.token_uri || 'https://oauth2.googleapis.com/token';
      this.projectId = e.FCM_PROJECT_ID || sa.project_id || null;
      this.sa = this.projectId && sa.client_email && sa.private_key ? sa : null;
      if (!this.sa) this.log.error('FCM service account is missing project_id, client_email or private_key');
    } catch (err) {
      this.log.error(`Cannot read FCM service account: ${(err as Error).message}`);
      this.sa = null;
    }
    return this.sa;
  }

  /** Whether push is configured (for the test button and status screens). */
  get configured(): boolean {
    return this.serviceAccount() !== null;
  }

  /** Sends one test push to the user's devices and reports per-device results (no dedupe, no logging of tokens). */
  async sendTest(userId: number): Promise<{ configured: boolean; devices: number; sent: number; errors: string[] }> {
    const tokens = await this.prisma.deviceToken.findMany({ where: { userId } });
    if (!this.configured) return { configured: false, devices: tokens.length, sent: 0, errors: [] };
    let sent = 0;
    const errors: string[] = [];
    for (const t of tokens) {
      const r = await this.send(t.token, 'Omybuds Manager: test notification', 'test');
      if (r === 'ok') sent++;
      else if (r === 'unregistered') await this.prisma.deviceToken.delete({ where: { id: t.id } }).catch(() => undefined);
      else errors.push(r);
    }
    return { configured: true, devices: tokens.length, sent, errors };
  }

  private async accessToken(sa: ServiceAccount): Promise<string> {
    if (this.token && this.token.expiresAt > Date.now() + 60_000) return this.token.value;
    const now = Math.floor(Date.now() / 1000);
    const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: sa.token_uri, iat: now, exp: now + 3600 })}`;
    const signature = createSign('RSA-SHA256').update(unsigned).sign(sa.private_key).toString('base64url');
    const res = await fetch(sa.token_uri, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${signature}` }),
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) throw new Error(`OAuth token request failed: HTTP ${res.status}`);
    const j = (await res.json()) as { access_token: string; expires_in: number };
    this.token = { value: j.access_token, expiresAt: Date.now() + j.expires_in * 1000 };
    return j.access_token;
  }

  /** The FCM v1 message. */
  static message(deviceToken: string, title: string, event: string, extra: PushExtra = {}) {
    const style = extra.tier ? TIER_STYLE[extra.tier] : { channel: 'omb-operations', color: '#2E7D32', priority: 'PRIORITY_DEFAULT' };
    const data: Record<string, string> = { event, title };
    if (extra.body) data.body = extra.body;
    if (extra.orderId) data.orderId = String(extra.orderId);
    if (extra.deliveryJobId) data.deliveryJobId = String(extra.deliveryJobId);
    if (extra.tier) data.tier = extra.tier;
    return {
      token: deviceToken,
      notification: extra.body ? { title, body: extra.body } : { title },
      data,
      android: {
        priority: 'HIGH',
        // A tap opens the app with `data` in the launch intent; the app then opens the order / delivery.
        notification: { visibility: 'PRIVATE', channel_id: style.channel, color: style.color, notification_priority: style.priority, ...(extra.orderId ? { tag: `order-${extra.orderId}` } : {}) },
      },
    };
  }

  private async send(deviceToken: string, title: string, event: string, extra: PushExtra = {}): Promise<'ok' | 'unregistered' | string> {
    const sa = this.serviceAccount();
    if (!sa) return 'FCM not configured';
    try {
      const res = await fetch(`https://fcm.googleapis.com/v1/projects/${this.projectId}/messages:send`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${await this.accessToken(sa)}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: NotificationsService.message(deviceToken, title, event, extra) }),
        signal: AbortSignal.timeout(10000),
      });
      if (res.status === 404) return 'unregistered';
      return res.ok ? 'ok' : `HTTP ${res.status}`;
    } catch (err) {
      return (err as Error).message.slice(0, 200);
    }
  }
}

const tokenSchema = z.object({ token: z.string().min(20).max(255) });
const prefsSchema = z.object({ preferences: z.array(z.object({ eventType: z.enum(NOTIFICATION_EVENTS), enabled: z.boolean() })) });

@Controller('notifications')
export class NotificationsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  /** "Send test notification" button: pushes to the caller's own devices. */
  @Post('test')
  @HttpCode(200)
  test(@CurrentUser() user: AuthUser) {
    return this.notifications.sendTest(user.id);
  }

  @Post('device-tokens')
  @HttpCode(204)
  async register(@CurrentUser() user: AuthUser, @Body(new ZodPipe(tokenSchema)) body: z.infer<typeof tokenSchema>) {
    await this.prisma.deviceToken.upsert({ where: { token: body.token }, create: { userId: user.id, token: body.token }, update: { userId: user.id, lastSeenAt: new Date() } });
  }

  @Delete('device-tokens/:token')
  @HttpCode(204)
  async unregister(@CurrentUser() user: AuthUser, @Param('token') token: string) {
    await this.prisma.deviceToken.deleteMany({ where: { token, userId: user.id } });
  }

  @Get('preferences')
  async prefs(@CurrentUser() user: AuthUser) {
    const rows = await this.prisma.notificationPreference.findMany({ where: { userId: user.id } });
    return { items: NOTIFICATION_EVENTS.map((e) => ({ eventType: e, enabled: rows.find((r) => r.eventType === e)?.enabled ?? true })) };
  }

  @Put('preferences')
  async setPrefs(@CurrentUser() user: AuthUser, @Body(new ZodPipe(prefsSchema)) body: z.infer<typeof prefsSchema>) {
    for (const p of body.preferences) {
      await this.prisma.notificationPreference.upsert({ where: { userId_eventType: { userId: user.id, eventType: p.eventType } }, create: { userId: user.id, eventType: p.eventType, enabled: p.enabled }, update: { enabled: p.enabled } });
    }
    return this.prefs(user);
  }
}

@Global()
@Module({ providers: [NotificationsService], controllers: [NotificationsController], exports: [NotificationsService] })
export class NotificationsModule {}
