import { matchZone, normalizePostcode, pickDriver, ZoneDef } from '../../src/deliveries/zones';

const zones: ZoneDef[] = [
  { id: 1, name: 'Downtown', postcodePrefixes: ['M5V', 'M5H'], cities: [], isActive: true },
  { id: 2, name: 'King West tower', postcodePrefixes: ['M5V0'], cities: [], isActive: true },
  { id: 3, name: 'Mississauga', postcodePrefixes: [], cities: ['Mississauga'], isActive: true },
  { id: 4, name: 'Closed', postcodePrefixes: ['L5B'], cities: ['Brampton'], isActive: false },
];

describe('delivery zones', () => {
  it('normalizes Canadian postal codes', () => {
    expect(normalizePostcode(' m5v 0a1 ')).toBe('M5V0A1');
  });

  it('longest postal-code prefix wins', () => {
    expect(matchZone(zones, { postcode: 'M5V 0A1' })?.zone.name).toBe('King West tower');
    expect(matchZone(zones, { postcode: 'm5v 3l9' })?.zone.name).toBe('Downtown');
  });

  it('falls back to city (case and accent insensitive) and ignores inactive zones', () => {
    expect(matchZone(zones, { postcode: 'L4Z 1A1', city: ' MISSISSAUGA ' })?.zone.name).toBe('Mississauga');
    expect(matchZone(zones, { postcode: 'K1A 0B1', city: 'Brampton' })).toBeNull();
    expect(matchZone(zones, { postcode: '', city: '' })).toBeNull();
  });

  it('suggests the primary driver, otherwise the least busy one', () => {
    expect(pickDriver([{ id: 1, name: 'A', isPrimary: false, activeDeliveries: 0 }, { id: 2, name: 'B', isPrimary: true, activeDeliveries: 5 }])?.id).toBe(2);
    expect(pickDriver([{ id: 1, name: 'A', isPrimary: false, activeDeliveries: 3 }, { id: 2, name: 'B', isPrimary: false, activeDeliveries: 1 }])?.id).toBe(2);
    expect(pickDriver([])).toBeNull();
  });
});
