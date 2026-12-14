import { DeliveryStatus } from '../generated/prisma/enums';

type Actor = 'STAFF' | 'DRIVER';

/** Allowed transitions of the delivery workflow and who may perform them. */
const TRANSITIONS: Record<DeliveryStatus, Partial<Record<DeliveryStatus, Actor[]>>> = {
  READY: { ASSIGNED: ['STAFF'], CANCELLED: ['STAFF'] },
  ASSIGNED: { PICKED_UP: ['DRIVER', 'STAFF'], READY: ['STAFF'], ASSIGNED: ['STAFF'], CANCELLED: ['STAFF'] },
  PICKED_UP: { OUT_FOR_DELIVERY: ['DRIVER', 'STAFF'], RETURNED: ['DRIVER', 'STAFF'] },
  OUT_FOR_DELIVERY: { DELIVERED: ['DRIVER', 'STAFF'], FAILED: ['DRIVER', 'STAFF'] },
  FAILED: { READY: ['STAFF'], RETURNED: ['DRIVER', 'STAFF'] },
  DELIVERED: {},
  RETURNED: { READY: ['STAFF'] },
  CANCELLED: {},
};

export interface TransitionCheck {
  ok: boolean;
  reason?: string;
}

export function canTransition(from: DeliveryStatus, to: DeliveryStatus, actor: Actor): TransitionCheck {
  const allowed = TRANSITIONS[from]?.[to];
  if (!allowed) return { ok: false, reason: `Transition ${from} → ${to} is not allowed` };
  if (!allowed.includes(actor)) return { ok: false, reason: `${actor} cannot move a delivery from ${from} to ${to}` };
  return { ok: true };
}

export const TERMINAL: DeliveryStatus[] = ['DELIVERED', 'CANCELLED'];
