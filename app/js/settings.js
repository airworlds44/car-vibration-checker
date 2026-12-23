// Every threshold used by the app lives in this one file.
// "spec" marks a starting value taken from the specification and left unchanged.
// "added" marks a check or a number the specification left open; the README says why each is there.

export const SETTINGS = Object.freeze({
  tyre: Object.freeze({
    minWidthMm: 125, maxWidthMm: 355,
    minAspect: 25, maxAspect: 85,
    minRimIn: 10, maxRimIn: 24,
    minDiameterMm: 480, maxDiameterMm: 900,
    loadedFactor: 0.97, // spec: a loaded tyre rolls about 3% less than the plain formula
  }),

  motion: Object.freeze({
    minRateHz: 40, // spec
    duplicateMs: 0.5, // added: two readings closer than this count as one
    maxFillGapS: 0.25, // added: a longer hole in the readings makes that stretch unusable
    maxRepeatFraction: 0.25, // added: more repeats than this means the sensor is slower than the browser claims
    unevenToleranceMs: 8, // added: a reading is "off beat" if its interval is this far from the usual one (half a beat at 60 a second)
    maxUnevenFraction: 0.25, // added: more off-beat readings than this is "very uneven"
    gravitySmoothS: 1.0, // added: length of the average that is removed as gravity
  }),

  gps: Object.freeze({
    maxAccuracyM: 20, // spec
    maxGapS: 3, // spec
    smoothS: 1.5, // added: width of the smoothing applied to speed
  }),

  moved: Object.freeze({
    maxTurnRateDps: 25, // added: slower phone vibration is averaged out before this is applied
    maxTiltDeg: 12, // added: change in the direction of gravity inside one window
  }),

  window: Object.freeze({
    turns: 64, // spec
    overlap: 0.5, // spec
    samplesPerTurn: 16, // added
    fftSize: 2048, // added: 1024 samples, zero-padded once
    minSpeedKmh: 60, // spec
    maxSpeedChangeKmh: 3, // spec
    maxWheelToSampleRate: 0.4, // spec
  }),

  peak: Object.freeze({
    maxOffset: 0.05, // spec: within 5% of once per wheel turn
    searchLow: 0.6, searchHigh: 1.4, // spec
    nearby: Object.freeze([[0.7, 0.9], [1.1, 1.3]]), // spec
    minProminenceDb: 8, // spec
    minWindowFraction: 0.5, // spec
    windowTolerance: 0.02, // added: how close one window's own peak must be to count as "the same peak"
    minUsableS: 60, // spec
    // added: inside one steady speed, small changes in speed must not drag the peak away from once per turn.
    // Wheel shake has a slope of 0. GPS error alone can make that look like anything from -1 to 0.
    // Folded engine vibration is usually well outside. This check can only turn a match into "no match".
    slopeRange: Object.freeze([-1.2, 0.3]),
    slopeSigmas: 2,
    slopeReach: 0.06, // window peaks further away than this are ignored when measuring the slope
  }),

  match: Object.freeze({
    minSpeedGap: 0.10, // spec: two speeds at least 10% apart
    maxPeakDisagreement: 0.03, // spec: peak positions agree within 3%
    speedGroupHalfWidth: 0.03, // added: windows within 3% of one speed belong together
  }),

  parkedCheck: Object.freeze({
    motionS: 6,
    gpsWaitS: 45,
    minGpsFixes: 3,
  }),

  moving: Object.freeze({
    movingKmh: 6, // above this the car counts as moving
    freshS: 10, // a position older than this says nothing about now
  }),

  storage: Object.freeze({ flushMs: 4000 }),
});
