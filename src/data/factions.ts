export type FactionId = 'guild' | 'relief' | 'hollow' | 'meridian' | 'almanac';

export interface FactionDef {
  id: FactionId;
  name: string;
  line: string;
}

export const FACTIONS: readonly FactionDef[] = [
  { id: 'guild', name: 'Linewalkers Guild', line: 'Independent couriers. Dues are paid in stories and spare parts.' },
  { id: 'relief', name: 'Lantern Relief', line: 'Medics and growers keeping the lower settlements breathing.' },
  { id: 'hollow', name: 'Iron Hollow Union', line: 'Miners. They heat half the mountain and get a tenth of it.' },
  { id: 'meridian', name: 'Meridian Thermal', line: 'Sells heat. Owns the towers. Very sorry about the weather.' },
  { id: 'almanac', name: 'The Almanac', line: 'Nobody admits to being in it. They keep the old weather records.' },
];
