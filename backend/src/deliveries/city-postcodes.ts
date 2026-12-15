/**
 * Postal-code areas (first 3 characters, "FSA") of cities around Toronto. A zone that lists one of
 * these cities also matches every postal code starting with these prefixes, so staff only type the
 * city name. Sources: Canada Post FSA lists (checked 2026-12). Edit here if Canada Post adds areas.
 */
export const CITY_POSTCODE_PREFIXES: Record<string, string[]> = {
  Toronto: ['M'], // every Toronto postal code starts with M
  Mississauga: ['L4T', 'L4V', 'L4W', 'L4X', 'L4Y', 'L4Z', 'L5A', 'L5B', 'L5C', 'L5E', 'L5G', 'L5H', 'L5J', 'L5K', 'L5L', 'L5M', 'L5N', 'L5P', 'L5R', 'L5S', 'L5T', 'L5V', 'L5W'],
  Brampton: ['L6P', 'L6R', 'L6S', 'L6T', 'L6V', 'L6W', 'L6X', 'L6Y', 'L6Z', 'L7A'],
  Vaughan: ['L4H', 'L4J', 'L4K', 'L4L', 'L6A'],
  Markham: ['L3P', 'L3R', 'L3S', 'L3T', 'L6B', 'L6C', 'L6E', 'L6G'],
  'Richmond Hill': ['L4B', 'L4C', 'L4E', 'L4S'],
  Oakville: ['L6H', 'L6J', 'L6K', 'L6L', 'L6M'],
  Burlington: ['L7L', 'L7M', 'L7N', 'L7P', 'L7R', 'L7S', 'L7T'],
  Milton: ['L9E', 'L9T'],
  Pickering: ['L1V', 'L1W', 'L1X', 'L1Y'],
  Ajax: ['L1S', 'L1T', 'L1Z'],
  Whitby: ['L1M', 'L1N', 'L1P', 'L1R'],
  Oshawa: ['L1G', 'L1H', 'L1J', 'L1K', 'L1L'],
  Newmarket: ['L3X', 'L3Y'],
  Aurora: ['L4G'],
  // Toronto districts the website lists separately (longer prefixes win over Toronto's "M").
  Scarborough: ['M1B', 'M1C', 'M1E', 'M1G', 'M1H', 'M1J', 'M1K', 'M1L', 'M1M', 'M1N', 'M1P', 'M1R', 'M1S', 'M1T', 'M1V', 'M1W', 'M1X'],
  'North York': ['M2H', 'M2J', 'M2K', 'M2L', 'M2M', 'M2N', 'M2P', 'M2R', 'M3A', 'M3B', 'M3C', 'M3H', 'M3J', 'M3K', 'M3L', 'M3M', 'M3N', 'M4A', 'M5M', 'M6A', 'M6B', 'M6L', 'M9L', 'M9M'],
  Etobicoke: ['M8V', 'M8W', 'M8X', 'M8Y', 'M8Z', 'M9A', 'M9B', 'M9C', 'M9P', 'M9R', 'M9V', 'M9W'],
  'East York': ['M4B', 'M4C', 'M4G', 'M4H', 'M4J'],
  Woodbridge: ['L4H', 'L4L'],
  'East Gwillimbury': ['L9N'],
  Bradford: ['L3Z'],
  'West Gwillimbury': ['L3Z'],
  Innisfil: ['L9S'],
  Barrie: ['L4M', 'L4N', 'L9J'],
  Hamilton: ['L8E', 'L8G', 'L8H', 'L8J', 'L8K', 'L8L', 'L8M', 'L8N', 'L8P', 'L8R', 'L8S', 'L8T', 'L8V', 'L8W', 'L9A', 'L9B', 'L9C', 'L9G', 'L9H', 'L9K'],
};

/**
 * Delivery areas listed on the website's Delivery page ("Where We Deliver Across Ontario"), by region.
 * The app offers these when adding a driver; each becomes a zone of its own. Edit when the website list changes.
 */
export const WEBSITE_CITIES: { region: string; cities: string[] }[] = [
  { region: 'Greater Toronto Area', cities: ['Toronto', 'Etobicoke', 'Mississauga', 'Brampton', 'Scarborough', 'Oakville', 'Pickering', 'Ajax', 'Whitby', 'Oshawa'] },
  { region: 'York Region', cities: ['Vaughan', 'Richmond Hill', 'Woodbridge', 'North York', 'East York', 'Newmarket', 'East Gwillimbury'] },
  { region: 'Simcoe County', cities: ['Barrie', 'Innisfil', 'Bradford'] },
];

const key = (c: string) => c.trim().toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');
const BY_KEY = new Map(Object.entries(CITY_POSTCODE_PREFIXES).map(([c, p]) => [key(c), p]));

/** Built-in postal prefixes for a city name ("mississauga" → [L4T, …]); empty when unknown. */
export function prefixesForCity(city: string): string[] {
  return BY_KEY.get(key(city)) ?? [];
}
