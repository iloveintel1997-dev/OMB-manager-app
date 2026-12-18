import ExcelJS from 'exceljs';
import { namesCompatible } from '../../src/inventory/driver-packs';
import { matchCells, readDriverSheet } from '../../src/inventory/driver-sheet-import';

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

describe('driver sheets as the drivers write them (5 live sheets checked 2026-12-18)', () => {
  const catalog = [
    { wcProductId: 1, name: 'Bubble Hash', status: 'publish', variations: [{ wcVariationId: 11, option: '1G' }, { wcVariationId: 12, option: '2G' }] },
    { wcProductId: 2, name: 'OH! Cannabis 3000MG Gummies', status: 'publish', variations: [{ wcVariationId: 21, option: 'Sativa' }, { wcVariationId: 22, option: 'Indica' }] },
    { wcProductId: 3, name: 'Moon Rocket Infused Pre-Roll', status: 'publish', variations: [{ wcVariationId: 31, option: 'Indica' }, { wcVariationId: 32, option: 'Sativa' }, { wcVariationId: 33, option: 'Hybrid' }] },
    { wcProductId: 4, name: 'Moon Rocket Grabba Pre-Roll', status: 'publish', variations: [] },
    { wcProductId: 5, name: 'Moon Rocket Grabba', status: 'publish', variations: [{ wcVariationId: 51, option: 'Sativa' }, { wcVariationId: 52, option: '1G' }] },
    { wcProductId: 6, name: '1.2G Live Resin 510 Cartridge', status: 'publish', variations: [{ wcVariationId: 61, option: 'Sativa' }, { wcVariationId: 62, option: 'Indica' }] },
    { wcProductId: 7, name: 'Premium Pre-Roll Box (7 x 1g)', status: 'publish', variations: [{ wcVariationId: 71, option: 'Sativa' }, { wcVariationId: 72, option: 'Indica' }] },
    { wcProductId: 8, name: 'Grabba Pre-Rolls Box', status: 'publish', variations: [{ wcVariationId: 81, option: 'Indica' }] },
    { wcProductId: 9, name: 'THC Tincture', status: 'publish', variations: [] },
  ];

  it('reads every list on the tab and leaves the pay table out', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Uncle');
    const set = (r: number, cells: Record<string, string | number>) => Object.entries(cells).forEach(([c, v]) => (ws.getCell(`${c}${r}`).value = v));
    set(1, { A: 'EDIBLES', F: 'CONCENTRATE' });
    // Strain columns, then the next list's PRODUCT header right after them: two lists, not one.
    set(2, { A: 'PROUDCT', C: 'Sativa', D: 'Hybrid', E: 'INDICA', F: 'PRODUCT', G: '1G', H: '2G' });
    set(3, { F: 'BUBBA HASH', G: 4, H: 2 });
    set(4, { A: 'OH! CANNABIS 3000MG GUMMIES', C: 10, E: 15 });
    // "Hyb" for Hybrid; MOON ROCKET is the infused pre-roll, its Grabba column the grabba pre-roll.
    set(5, { G: 'Indica', H: 'Sativa', I: 'Hyb', J: 'Grabba' });
    set(6, { F: 'MOON ROCKET', G: 7, H: 12, I: 11, J: 3 });
    // A strain header one column right of the names; names that start with a number.
    set(7, { C: 'Sativa', D: 'Hybrid', E: 'INDICA', F: 'HASH SAMPLE', G: 'Afghan', H: 'Rosin', I: 'Bubble' });
    set(8, { A: 'PRE ROLLS BOX', C: 5, E: 6, G: 1, H: 3, I: 2 });
    set(9, { A: '1.2G LIVE RISEN 510 CARTRIDGE', C: 18, E: 22 });
    set(10, { A: 'PRE ROLL BOX GRABBA', E: 8 });
    set(11, { A: 'THC TINCTURE', B: 5 });
    set(13, { B: 'Payment Type', D: 'Amount' });
    set(14, { B: 'Cash', C: 45 });
    set(15, { A: 'Total Sales', D: 0 });
    const { cells } = await readDriverSheet(Buffer.from(await wb.xlsx.writeBuffer()));
    const { matched, unmatched } = matchCells(cells, catalog);
    const got = matched.map((m) => `${m.productName}|${m.option}|${m.qty}`).sort();
    expect(got).toEqual([
      '1.2G Live Resin 510 Cartridge|Indica|22', '1.2G Live Resin 510 Cartridge|Sativa|18',
      'Bubble Hash|1G|4', 'Bubble Hash|2G|2',
      'Grabba Pre-Rolls Box|Indica|8',
      'Moon Rocket Grabba Pre-Roll||3', 'Moon Rocket Infused Pre-Roll|Hybrid|11', 'Moon Rocket Infused Pre-Roll|Indica|7', 'Moon Rocket Infused Pre-Roll|Sativa|12',
      'OH! Cannabis 3000MG Gummies|Indica|15', 'OH! Cannabis 3000MG Gummies|Sativa|10',
      'Premium Pre-Roll Box (7 x 1g)|Indica|6', 'Premium Pre-Roll Box (7 x 1g)|Sativa|5',
      'THC Tincture||5',
    ]);
    // Hash samples have no website product: they stay on the sheet under their own name; nothing from the pay table.
    expect(unmatched.map((u) => `${u.product}|${u.size}|${u.qty}`).sort()).toEqual(['HASH SAMPLE|Afghan|1', 'HASH SAMPLE|Bubble|2', 'HASH SAMPLE|Rosin|3']);
  });
});
