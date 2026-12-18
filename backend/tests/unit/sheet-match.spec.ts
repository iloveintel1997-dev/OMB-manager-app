import ExcelJS from 'exceljs';
import { namesCompatible } from '../../src/inventory/driver-packs';
import { readDriverSheet } from '../../src/inventory/driver-sheet-import';

describe('driver sheet reading', () => {
  it('matches typos and word order, but not a different strain', () => {
    for (const [a, b] of [['TANGELOPE', 'Tangilope'], ['BLUE POSION', 'Blue Poison'], ['PINK WAYGU', 'Pink Wagyu'], ['GRANOLA FUNK', 'Exotic Granola Funk'], ['PREROLL WONKA', 'Wonka Shatter Pre Rolls'], ['GRABBA LEAVES', 'Grabba Leaf'], ['SHATTER 24K', '24K Gold Shatter'], ['ISLAND PINKS', 'Island Pink']]) {
      expect([a, namesCompatible(a, b)]).toEqual([a, true]);
    }
    for (const [a, b] of [['BERRY KUSH', 'Blueberry Kush'], ['MOON ROCK', 'Moon Rocket'], ['PENIS ENVY 4G', 'Penis Envy 7G']]) {
      expect([a, namesCompatible(a, b)]).toEqual([a, false]);
    }
  });

  it('reads two blocks side by side when the right block has no PRODUCT header, and sizes turned into dates', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Josh');
    ws.addRow(['Josh', '', '', '', '', '', 'West']);
    ws.addRow(['', '1 oz', new Date(Date.UTC(2026, 0, 2)), new Date(Date.UTC(2026, 0, 4)), '1G', '', '1 oz', '1/2 oz', '1/4 oz', '1G']);
    ws.addRow(['ASTRO PINK', '', '', 6, 5, 'PHANTOM OG', '', 12, '', '']);
    ws.addRow(['ACCESSORIES']);
    ws.addRow(['ELECTRIC LIGHTER', 3]);
    const { cells } = await readDriverSheet(Buffer.from(await wb.xlsx.writeBuffer()));
    expect(cells.map((c) => `${c.product}|${c.size}|${c.qty}`)).toEqual(['ASTRO PINK|1/4 oz|6', 'ASTRO PINK|1G|5', 'PHANTOM OG|1/2 oz|12', 'ELECTRIC LIGHTER|Qty|3']);
  });

  it('a workbook with the stock tab and a "Copy of" it reads the stock tab only (Barrie, 2026-12-18)', async () => {
    const wb = new ExcelJS.Workbook();
    for (const name of ['Copy of LINH-SAM', 'LINH-SAM']) {
      const ws = wb.addWorksheet(name);
      ws.addRow(['PRODUCT', '1 oz', '1/2 oz', '1/4 oz']);
      ws.addRow(['TANGILOPE', '', '', name.startsWith('Copy') ? 9 : 4]);
    }
    const hidden = wb.addWorksheet('Old', { state: 'hidden' });
    hidden.addRow(['PRODUCT', '1 oz', '1/2 oz', '1/4 oz']);
    hidden.addRow(['RUNTZ', 1, 1, 1]);
    const { cells, sheets } = await readDriverSheet(Buffer.from(await wb.xlsx.writeBuffer()));
    expect(sheets).toEqual(['LINH-SAM']);
    expect(cells.map((c) => `${c.product}|${c.size}|${c.qty}`)).toEqual(['TANGILOPE|1/4 oz|4']);
  });
});
