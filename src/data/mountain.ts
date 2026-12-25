/**
 * Authored layout for the first mountain. This is content, not code: move a
 * control point here and the terrain, collision, props, checkpoints, map and
 * tests all follow.
 *
 * Coordinates: x is lateral (positive = rider's right facing downhill), d is
 * distance down the mountain in metres (world z = -d), y is altitude in metres.
 */

export type RouteClass = 'common' | 'safe' | 'standard' | 'dangerous';
export type RouteId = 'safe' | 'standard' | 'dangerous';

export interface NodeDef {
  id: string;
  x: number;
  d: number;
  y: number;
  /** Downhill slope (rise/run) shared by every edge touching the node so forks stay smooth. */
  slope: number;
  /** Travel heading at the node, in radians from straight downhill. */
  yaw: number;
}

export interface EdgePoint {
  x: number;
  d: number;
  /** Extra descent bias: positive drops faster here than an even grade would. */
  y?: number;
  /** Half width of the rideable floor in metres. */
  w: number;
}

export interface KickerDef {
  /** Fraction along the edge, 0..1. */
  t: number;
  /** Offset from the centreline in metres. */
  lat: number;
  width: number;
  length: number;
  height: number;
}

export type RailKind = 'pipe' | 'log' | 'girder';

/** Something long and fallen that a board can slide along. The uphill end sits near the snow. */
export interface RailDef {
  kind: RailKind;
  t: number;
  lat: number;
  length: number;
  /** Height above the snow at the downhill end. */
  lift: number;
}

export type PropKind = 'towerLine' | 'gallery' | 'trestle' | 'lodge' | 'wreck' | 'snowcat' | 'vent';

export interface PropDef {
  kind: PropKind;
  t: number;
  t2?: number;
  lat?: number;
  spacing?: number;
}

export interface EdgeDef {
  id: string;
  name: string;
  from: string;
  to: string;
  routeClass: RouteClass;
  points: EdgePoint[];
  wNode: number;
  wall: { height: number; width: number };
  ridge: number;
  /** 0..1 chance weight of ice patches. */
  ice: number;
  /** 0..1 baseline loose snow on the floor. */
  powder: number;
  roller: number;
  trees: number;
  rocks: number;
  kickers: KickerDef[];
  rails?: RailDef[];
  props: PropDef[];
  avalanche?: { trigger: number; end: number; speed: number };
}

export interface MountainDef {
  id: string;
  name: string;
  seed: number;
  nodes: NodeDef[];
  edges: EdgeDef[];
  start: string;
  finish: string;
  routes: Record<RouteId, { name: string; blurb: string; hazards: string[]; edges: string[]; payout: number; parTime: number }>;
}

export const HARROW_FACE: MountainDef = {
  id: 'harrow-face',
  name: 'Harrow Face',
  seed: 20940,
  start: 'S',
  finish: 'E',
  nodes: [
    { id: 'S', x: 0, d: 0, y: 1040, slope: 0.27, yaw: 0 },
    { id: 'A', x: 0, d: 430, y: 934, slope: 0.24, yaw: 0 },
    { id: 'B', x: 80, d: 810, y: 828, slope: 0.27, yaw: 0 },
    { id: 'M1', x: 60, d: 2090, y: 420, slope: 0.27, yaw: -0.15 },
    { id: 'M2', x: -30, d: 2300, y: 366, slope: 0.25, yaw: 0.05 },
    { id: 'E', x: 0, d: 2780, y: 262, slope: 0.12, yaw: 0 },
  ],
  edges: [
    {
      id: 'gate-run',
      name: 'Gate Run',
      from: 'S',
      to: 'A',
      routeClass: 'common',
      wNode: 20,
      points: [
        { x: 16, d: 120, w: 19 },
        { x: -16, d: 270, w: 20 },
      ],
      wall: { height: 9, width: 24 },
      ridge: 0.8,
      ice: 0,
      powder: 0.18,
      roller: 0.35,
      trees: 0.25,
      rocks: 0.1,
      kickers: [
        { t: 0.56, lat: 5, width: 7, length: 9, height: 1.15 },
        { t: 0.8, lat: -6, width: 7, length: 9, height: 1.3 },
      ],
      rails: [{ kind: 'pipe', t: 0.33, lat: -7, length: 18, lift: 0.7 }],
      props: [{ kind: 'towerLine', t: 0.05, t2: 0.92, lat: -24, spacing: 92 }],
    },
    {
      id: 'pilgrim-upper',
      name: 'Pilgrim Road',
      from: 'A',
      to: 'M2',
      routeClass: 'safe',
      wNode: 19,
      points: [
        { x: -96, d: 540, w: 18 },
        { x: -240, d: 650, w: 18 },
        { x: -352, d: 800, w: 20 },
        { x: -350, d: 980, w: 19 },
        { x: -252, d: 1120, w: 18 },
        { x: -236, d: 1270, w: 20 },
        { x: -350, d: 1400, w: 19 },
        { x: -470, d: 1550, w: 20 },
        { x: -462, d: 1740, w: 20 },
        { x: -310, d: 1890, w: 18 },
        { x: -190, d: 2050, w: 18 },
        { x: -92, d: 2200, w: 18 },
      ],
      wall: { height: 7, width: 26 },
      ridge: 0.7,
      ice: 0.04,
      powder: 0.34,
      roller: 0.35,
      trees: 1,
      rocks: 0.15,
      kickers: [
        { t: 0.13, lat: 5, width: 7, length: 8, height: 1 },
        { t: 0.31, lat: -6, width: 7, length: 8, height: 1.1 },
        // The resort's old terrain park, still standing below the lodge.
        { t: 0.498, lat: 2, width: 8, length: 9, height: 1.5 },
        { t: 0.558, lat: -3, width: 9, length: 10, height: 1.9 },
        { t: 0.65, lat: -5, width: 7, length: 8, height: 1.1 },
        { t: 0.75, lat: 6, width: 7, length: 8, height: 1.2 },
        { t: 0.9, lat: -4, width: 7, length: 9, height: 1.3 },
      ],
      rails: [
        { kind: 'log', t: 0.21, lat: 6, length: 15, lift: 0.6 },
        { kind: 'pipe', t: 0.474, lat: -6, length: 20, lift: 0.8 },
        { kind: 'pipe', t: 0.528, lat: 3, length: 24, lift: 1 },
        { kind: 'pipe', t: 0.532, lat: -7, length: 18, lift: 0.7 },
        { kind: 'log', t: 0.83, lat: 4, length: 16, lift: 0.7 },
      ],
      props: [
        { kind: 'towerLine', t: 0.1, t2: 0.36, lat: -25, spacing: 88 },
        { kind: 'lodge', t: 0.44, lat: -34 },
        { kind: 'vent', t: 0.5, lat: 14 },
        { kind: 'snowcat', t: 0.62, lat: 15 },
        { kind: 'towerLine', t: 0.72, t2: 0.95, lat: 25, spacing: 88 },
      ],
    },
    {
      id: 'shoulder',
      name: 'The Shoulder',
      from: 'A',
      to: 'B',
      routeClass: 'common',
      wNode: 17,
      points: [
        { x: 62, d: 550, w: 16 },
        { x: 96, d: 690, w: 16 },
      ],
      wall: { height: 9, width: 20 },
      ridge: 0.8,
      ice: 0.1,
      powder: 0.2,
      roller: 0.6,
      trees: 0.6,
      rocks: 0.3,
      kickers: [{ t: 0.6, lat: -4, width: 7, length: 9, height: 1.3 }],
      rails: [{ kind: 'girder', t: 0.33, lat: 4, length: 20, lift: 0.8 }],
      props: [{ kind: 'towerLine', t: 0.05, t2: 0.95, lat: -23, spacing: 86 }],
    },
    {
      id: 'pylon-line',
      name: 'Pylon Line',
      from: 'B',
      to: 'M1',
      routeClass: 'standard',
      wNode: 15,
      points: [
        { x: -4, d: 920, w: 14 },
        { x: -112, d: 1030, w: 15 },
        { x: -104, d: 1170, w: 15 },
        { x: 24, d: 1290, w: 14 },
        { x: 34, d: 1410, w: 13 },
        { x: -92, d: 1540, w: 14 },
        { x: -160, d: 1670, w: 15 },
        { x: -88, d: 1810, w: 14 },
        { x: 34, d: 1940, w: 14 },
      ],
      wall: { height: 11, width: 18 },
      ridge: 0.9,
      ice: 0.34,
      powder: 0.24,
      roller: 0.95,
      trees: 0.7,
      rocks: 0.55,
      kickers: [
        { t: 0.14, lat: 4, width: 7, length: 9, height: 1.4 },
        { t: 0.4, lat: -4, width: 7, length: 9, height: 1.5 },
        { t: 0.83, lat: 3, width: 7, length: 10, height: 1.6 },
      ],
      rails: [
        { kind: 'girder', t: 0.33, lat: -3, length: 24, lift: 0.9 },
        { kind: 'pipe', t: 0.62, lat: -4, length: 20, lift: 0.8 },
        { kind: 'girder', t: 0.765, lat: 2, length: 22, lift: 0.9 },
      ],
      props: [
        { kind: 'towerLine', t: 0.04, t2: 0.42, lat: -19, spacing: 82 },
        { kind: 'gallery', t: 0.5, t2: 0.585 },
        { kind: 'wreck', t: 0.69, lat: 12 },
        { kind: 'towerLine', t: 0.62, t2: 0.98, lat: 20, spacing: 82 },
      ],
    },
    {
      id: 'widows-throat',
      name: "Widow's Throat",
      from: 'B',
      to: 'M1',
      routeClass: 'dangerous',
      wNode: 13,
      points: [
        { x: 152, d: 920, w: 11, y: -7 },
        { x: 200, d: 1060, w: 10, y: -18 },
        { x: 204, d: 1210, w: 9.5, y: -25 },
        { x: 184, d: 1370, w: 9, y: -28 },
        { x: 190, d: 1540, w: 9.5, y: -25 },
        { x: 178, d: 1710, w: 9.5, y: -20 },
        { x: 128, d: 1880, w: 11, y: -10 },
      ],
      wall: { height: 44, width: 15 },
      ridge: 1.25,
      ice: 0.5,
      powder: 0.16,
      roller: 1.1,
      trees: 0.1,
      rocks: 0.9,
      kickers: [
        { t: 0.24, lat: 0, width: 8, length: 10, height: 1.7 },
        { t: 0.45, lat: -2, width: 7, length: 10, height: 1.9 },
        { t: 0.76, lat: 2, width: 7, length: 10, height: 1.9 },
      ],
      rails: [
        { kind: 'girder', t: 0.33, lat: 3.5, length: 22, lift: 0.9 },
        { kind: 'girder', t: 0.67, lat: -3, length: 22, lift: 0.9 },
      ],
      props: [
        { kind: 'trestle', t: 0.18 },
        { kind: 'trestle', t: 0.39 },
        { kind: 'wreck', t: 0.6, lat: -7.5 },
        { kind: 'trestle', t: 0.83 },
      ],
      avalanche: { trigger: 0.27, end: 0.86, speed: 21 },
    },
    {
      id: 'lower-switch',
      name: 'Lower Switch',
      from: 'M1',
      to: 'M2',
      routeClass: 'common',
      wNode: 16,
      points: [{ x: 14, d: 2200, w: 16 }],
      wall: { height: 9, width: 22 },
      ridge: 0.8,
      ice: 0.12,
      powder: 0.24,
      roller: 0.5,
      trees: 0.5,
      rocks: 0.25,
      kickers: [{ t: 0.66, lat: 5, width: 7, length: 9, height: 1.4 }],
      rails: [{ kind: 'log', t: 0.36, lat: -3, length: 18, lift: 0.7 }],
      props: [],
    },
    {
      id: 'hollow-apron',
      name: 'Hollow Apron',
      from: 'M2',
      to: 'E',
      routeClass: 'common',
      wNode: 20,
      points: [
        { x: 18, d: 2430, w: 21 },
        { x: -10, d: 2600, w: 22 },
      ],
      wall: { height: 10, width: 24 },
      ridge: 0.9,
      ice: 0.08,
      powder: 0.2,
      roller: 0.4,
      trees: 0.35,
      rocks: 0.15,
      kickers: [
        { t: 0.3, lat: -6, width: 8, length: 10, height: 1.5 },
        { t: 0.55, lat: 6, width: 8, length: 10, height: 1.5 },
        { t: 0.74, lat: 0, width: 10, length: 11, height: 2.1 },
      ],
      rails: [{ kind: 'pipe', t: 0.42, lat: 2, length: 28, lift: 1 }],
      props: [{ kind: 'towerLine', t: 0.05, t2: 0.8, lat: 27, spacing: 94 }],
    },
  ],
  routes: {
    safe: {
      name: 'Pilgrim Road',
      blurb: 'The old resort piste. Long, wide and forested. The refugees walked it in; you can ride it out.',
      hazards: ['Trees outside the markers', 'Longest time in the cold'],
      edges: ['gate-run', 'pilgrim-upper', 'hollow-apron'],
      payout: 1,
      parTime: 165,
    },
    standard: {
      name: 'Pylon Line',
      blurb: 'Under the dead chairlift. Rollers, ice sheets and one avalanche gallery still standing.',
      hazards: ['Ice patches', 'Fallen lift hardware', 'Exposed to wind'],
      edges: ['gate-run', 'shoulder', 'pylon-line', 'lower-switch', 'hollow-apron'],
      payout: 1.3,
      parTime: 150,
    },
    dangerous: {
      name: "Widow's Throat",
      blurb: 'A cut between two cliffs. Steepest and shortest, and the snowpack above it has opinions.',
      hazards: ['Avalanche terrain', 'Narrow canyon', 'Heavy ice', 'Rockfall debris'],
      edges: ['gate-run', 'shoulder', 'widows-throat', 'lower-switch', 'hollow-apron'],
      payout: 1.75,
      parTime: 132,
    },
  },
};
