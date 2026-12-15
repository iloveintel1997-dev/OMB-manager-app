import { BadRequestException, Injectable } from '@nestjs/common';
import { MovementType, Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

type Tx = Prisma.TransactionClient;

export interface MovementInput {
  wcProductId: number;
  wcVariationId: number;
  label?: string;
  type: MovementType;
  quantityDelta: number;
  /** Unique per (type, reference): replays of the same event never post twice. */
  reference: string;
  unitCost?: string | null;
  actorUserId?: number | null;
  note?: string | null;
  /** Reject the movement if it would take on-hand below zero (manual adjustments). */
  forbidNegative?: boolean;
}

export interface MovementResult {
  applied: boolean; // false when the (type, reference) already existed
  inventoryItemId: number;
  balanceAfter: number;
}

export type InventoryMode = 'LEDGER' | 'WOO_MANAGED';

@Injectable()
export class InventoryLedgerService {
  constructor(private readonly prisma: PrismaService) {}

  async mode(tx: Tx | PrismaService = this.prisma): Promise<InventoryMode> {
    const s = await tx.businessSetting.findUnique({ where: { key: 'inventory.mode' } });
    return s?.value === 'WOO_MANAGED' ? 'WOO_MANAGED' : 'LEDGER';
  }

  /**
   * Posts one movement inside the caller's transaction. Locks the inventory item row
   * (SELECT … FOR UPDATE) so concurrent movements serialize and balances stay consistent.
   */
  async post(tx: Tx, m: MovementInput): Promise<MovementResult> {
    if (!Number.isInteger(m.quantityDelta) || m.quantityDelta === 0) throw new BadRequestException('quantityDelta must be a non-zero integer');

    const existing = await tx.inventoryMovement.findUnique({ where: { type_reference: { type: m.type, reference: m.reference } } });
    if (existing) return { applied: false, inventoryItemId: existing.inventoryItemId, balanceAfter: existing.balanceAfter };

    const item = await tx.inventoryItem.upsert({
      where: { wcProductId_wcVariationId: { wcProductId: m.wcProductId, wcVariationId: m.wcVariationId } },
      create: { wcProductId: m.wcProductId, wcVariationId: m.wcVariationId, label: (m.label ?? `#${m.wcProductId}/${m.wcVariationId}`).slice(0, 255) },
      update: {},
    });
    const locked = await tx.$queryRaw<{ on_hand: number }[]>`SELECT on_hand FROM inventory_items WHERE id = ${item.id} FOR UPDATE`;
    const current = Number(locked[0]?.on_hand ?? 0);
    const next = current + m.quantityDelta;
    if (m.forbidNegative && next < 0) throw new BadRequestException(`Adjustment would make stock negative (on hand ${current})`);

    await tx.inventoryMovement.create({
      data: {
        inventoryItemId: item.id,
        type: m.type,
        quantityDelta: m.quantityDelta,
        balanceAfter: next,
        reference: m.reference.slice(0, 120),
        unitCost: m.unitCost ?? null,
        actorUserId: m.actorUserId ?? null,
        note: m.note?.slice(0, 255) ?? null,
      },
    });
    await tx.inventoryItem.update({ where: { id: item.id }, data: { onHand: next, version: { increment: 1 } } });
    return { applied: true, inventoryItemId: item.id, balanceAfter: next };
  }

  /** Net quantity already posted for a reference prefix (e.g. all movements of one order line), optionally on one item. */
  async postedForPrefix(tx: Tx, prefix: string, inventoryItemId?: number): Promise<number> {
    // Raw SQL with an explicit collation: Prisma's startsWith (LIKE) failed on the hosting MySQL with
    // "Illegal mix of collations" because the bound value and the column used different collations.
    const rows = inventoryItemId
      ? await tx.$queryRaw<{ s: unknown }[]>`
      SELECT COALESCE(SUM(quantity_delta), 0) AS s FROM inventory_movements
      WHERE type IN ('SALE', 'SALE_REVERSAL') AND inventory_item_id = ${inventoryItemId}
        AND LEFT(reference, ${prefix.length}) = CONVERT(${prefix} USING utf8mb4) COLLATE utf8mb4_unicode_ci`
      : await tx.$queryRaw<{ s: unknown }[]>`
      SELECT COALESCE(SUM(quantity_delta), 0) AS s FROM inventory_movements
      WHERE type IN ('SALE', 'SALE_REVERSAL')
        AND LEFT(reference, ${prefix.length}) = CONVERT(${prefix} USING utf8mb4) COLLATE utf8mb4_unicode_ci`;
    return Number(rows[0]?.s ?? 0);
  }
}
