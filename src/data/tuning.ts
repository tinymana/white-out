/**
 * Snowboard handling constants. Everything that shapes the feel is here so it can
 * be tuned without touching the integrator. Units are SI unless noted.
 */
export const RIDE = {
  gravity: 10.2,

  // Glide friction and air drag.
  muPacked: 0.04,
  muIce: 0.014,
  muPowder: 0.062,
  dragStand: 0.0036,
  dragTuck: 0.0022,
  brakePacked: 0.66,
  brakeIce: 0.36,
  brakePowder: 0.72,

  // Edge hold, in multiples of gravity. Demand above this limit is what turns a carve into a skid.
  gripPacked: 1.9,
  gripPowder: 1.42,
  gripIce: 0.74,

  // Turning.
  edgeRate: 12,
  turnBase: 2.55,
  turnSpeedFalloff: 13.5,
  turnTuckLoss: 0.28,
  turnBrakeGain: 0.6,
  yawResponse: 14,
  /** Slip angles in radians that separate a clean carve from a full skid. */
  carveSlip: 0.075,
  skidSlip: 0.3,

  // Jumping.
  popBase: 3.3,
  popCharge: 3,
  chargeTime: 0.55,
  coyote: 0.13,
  stickG: 2.1,
  stickTuckG: 1,

  // Air.
  spinRate: 5.6,
  spinResponse: 7.5,
  /** Extra starting spin for steering while the jump is loaded. */
  windUp: 2.6,
  flipRate: 6.7,
  /** The assist lines up the landing inside this window, turning no faster than these rates. */
  squareWindow: 0.44,
  squareSpin: 9,
  squareFlip: 10.5,
  airSteer: 2.6,
  assistWindow: 0.6,

  // Rails.
  railReach: 0.8,
  railFriction: 0.028,
  railMinSpeed: 4,

  // Landing thresholds.
  /** Radians the assist may still have to correct for a landing to count as perfect. */
  perfectTiming: 0.62,
  cleanAngle: 0.5,
  crashAngle: 1.32,
  crashFlip: 1.2,
  sketchyImpact: 10.5,
  crashImpact: 17,

  // Collisions.
  crashHit: 9,
  wallSoft: 48,
  wallCrash: 105,

  // Boost.
  boostAccel: 8.2,
  boostDrain: 24,
  boostTop: 41,

  crashTime: 1.25,
  recoverSpeed: 7,
} as const;
