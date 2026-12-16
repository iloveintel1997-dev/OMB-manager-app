import { bonusProgress, linkSpends, loyaltyOrder, pendingPoints, pointsLog, wpsDate } from '../../src/customers/loyalty';

/** Paul: follow each customer's points in detail, as the website keeps them (samples from omybuds.com). */
describe('loyalty points from the website', () => {
  const details = {
    registration: [{ registration: 100, date: '2026-06-05 04:44:10am' }],
    admin_points: [{ admin_points: '178', date: '2026-06-08 05:32:16pm', sign: '+', reason: 'points transferred' }, { admin_points: '20', date: '2026-06-09 01:00:00pm', sign: '-', reason: 'fix' }],
    pro_conversion_points: [{ pro_conversion_points: 100, date: '2026-12-07 06:02:34am', refered_order_id: 9082 }],
    cart_subtotal_point: [{ cart_subtotal_point: 155, date: '2026-11-23 09:31:51pm' }],
    order__rewards_points: [{ order__rewards_points: 5, date: '2026-12-16 03:58:58am', reason: 'Review for order #8808', icon: '📝' }],
  };

  it('reads the log with signs and order numbers, newest first', () => {
    expect(wpsDate('2026-11-23 09:31:51pm')).toBe('2026-11-23 21:31:51');
    expect(wpsDate('2026-06-05 12:10:00am')).toBe('2026-06-05 00:10:00');
    const log = pointsLog(details);
    expect(log[0]).toMatchObject({ type: 'order__rewards_points', points: 5, wcOrderId: 8808, reason: 'Review for order #8808' });
    expect(log.find((e) => e.type === 'cart_subtotal_point')).toMatchObject({ points: -155 });
    expect(log.find((e) => e.reason === 'fix')).toMatchObject({ points: -20 });
    expect(log.find((e) => e.type === 'pro_conversion_points')).toMatchObject({ points: 100, wcOrderId: 9082 });
  });

  it('shows which order points were spent on, what each order earned, and what is still pending', () => {
    const log = pointsLog(details);
    const orders = [
      loyaltyOrder({ id: 9300, number: '9300', status: 'on-hold', total: '171.60', date_created: '2026-12-15T10:00:00', meta_data: [] }, log),
      loyaltyOrder({ id: 9082, number: '9082', status: 'completed', total: '100.00', date_created: '2026-12-06T10:00:00', meta_data: [{ key: '_omb_rv_status', value: 'pending' }, { key: '_omb_rv_data', value: { 1345: { r: 5, t: 'Very good', n: '2 OZ FOR 200', c: 1 } } }, { key: '_omb_rv_time', value: '1797343266' }] }, log),
      loyaltyOrder({ id: 8808, number: '8808', status: 'completed', total: '95.40', date_created: '2026-11-23T21:30:00', meta_data: [{ key: 'wps_cart_discount#points', value: '155' }, { key: 'wps_cart_discount#$fee_id', value: '7.75' }, { key: '_omb_rv_status', value: 'approved' }] }, log),
    ];
    expect(orders[0]).toMatchObject({ pointsPending: 172, pointsEarned: null });
    expect(orders[1]).toMatchObject({ pointsEarned: 100, review: { status: 'pending', items: [{ product: '2 OZ FOR 200', rating: 5, text: 'Very good' }] } });
    expect(orders[2]).toMatchObject({ pointsSpent: 155, pointsDiscount: '7.75', review: { status: 'approved' } });
    const linked = linkSpends(log, orders);
    expect(linked.find((e) => e.type === 'cart_subtotal_point')).toMatchObject({ wcOrderId: 8808, orderNumber: '8808' });
    expect(pendingPoints(orders)).toEqual([
      { kind: 'order', label: '#9300 (on-hold)', points: 172, wcOrderId: 9300 },
      { kind: 'review', label: 'Review #9082', points: 5, wcOrderId: 9082 },
    ]);
  });

  it('counts the 1,000-point bonus after 7 orders as the website does', () => {
    const details = { order__rewards_points: [{ order__rewards_points: 1000, date: '2026-07-01 04:51:27pm' }, { order__rewards_points: 5, date: '2026-12-01 01:00:00am', reason: 'Review for order #1' }], reward_every_7_orders: [{ reward_every_7_orders: 1000, date: '2026-05-01 05:43:59am' }] };
    const meta = [{ key: 'points_details', value: details }];
    expect(bonusProgress(meta, 17)).toMatchObject({ count: 2, points: 2000, lastAt: '2026-07-01 16:51:27', completedOrders: 17, progress: 3, ready: false });
    expect(bonusProgress([...meta, { key: '_omybuds_last_reward_order', value: '7' }], 15)).toMatchObject({ progress: 7, ready: true });
    expect(bonusProgress([], 3)).toMatchObject({ count: 0, progress: 3, ready: false });
  });
});
