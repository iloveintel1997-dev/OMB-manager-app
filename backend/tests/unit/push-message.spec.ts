import { NotificationsService, orderTier } from '../../src/notifications/notifications.service';

describe('push messages', () => {
  it('bigger orders get a louder channel and colour', () => {
    expect(orderTier(80)).toBe('normal');
    expect(orderTier(250)).toBe('big');
    expect(orderTier(720)).toBe('huge');
    const normal = NotificationsService.message('t', '$80.00 · New order #1', 'order.new', { orderId: 5, tier: 'normal', body: 'Downtown' });
    const huge = NotificationsService.message('t', 'BIG ORDER $720.00 · #2', 'order.new', { orderId: 6, tier: 'huge' });
    expect(normal.android.notification).toMatchObject({ channel_id: 'omb-orders', visibility: 'PRIVATE', tag: 'order-5' });
    expect(huge.android.notification).toMatchObject({ channel_id: 'omb-orders-big', color: '#D32F2F', notification_priority: 'PRIORITY_MAX' });
    expect(normal.notification).toEqual({ title: '$80.00 · New order #1', body: 'Downtown' });
  });

  it('a tap carries the order or delivery to open', () => {
    expect(NotificationsService.message('t', 'x', 'order.new', { orderId: 42 }).data).toMatchObject({ event: 'order.new', orderId: '42' });
    expect(NotificationsService.message('t', 'x', 'delivery.assigned', { deliveryJobId: 7 }).data).toMatchObject({ deliveryJobId: '7' });
    expect(NotificationsService.message('t', 'x', 'sync.failure').android.notification.channel_id).toBe('omb-operations');
  });
});
