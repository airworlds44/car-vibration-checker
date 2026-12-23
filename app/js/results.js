// Turns measurements into plain words. No measuring happens here.
import { SETTINGS } from './settings.js';
import { decide } from './analysis.js';

const S = SETTINGS;
const MILE = 1.609344;
export const toUnit = (kmh, unit) => (unit === 'mph' ? kmh / MILE : kmh);
export const speedText = (kmh, unit) => `${Math.round(toUnit(kmh, unit))}\u00a0${unit === 'mph' ? 'mph' : 'km/h'}`;
const time = (s) => {
  const r = Math.round(s);
  if (r < 60) return `${r} seconds`;
  const m = Math.floor(r / 60);
  return `${m} min ${r % 60} s`;
};

/** Example pair of speeds, as in the drive instructions. */
export const EXAMPLES = { kmh: [95, 105], mph: [60, 66] };
export const minSpeedText = (unit) => (unit === 'mph' ? '37 mph' : '60 km/h');

function adviceFor(problem, a, unit) {
  const [x, y] = EXAMPLES[unit];
  const u = unit === 'mph' ? 'mph' : 'km/h';
  const one = a.groups.find((g) => g.checks.enoughTime);
  switch (problem) {
    case 'noMotion': return ['The phone sent no movement readings.', 'Try again with a phone, and choose Allow when it asks about motion.'];
    case 'rateLow': return [`The phone sent only ${Math.round(a.sampleRateHz)} movement readings a second. We need at least ${S.motion.minRateHz}.`, 'Open this app in another browser on the same phone, or use another phone. Turn off battery saver first.'];
    case 'rateUneven': return ['The movement readings came at very uneven times.', 'Close other apps, turn off battery saver, and try again. If it happens again, use another browser.'];
    case 'noGps': return ['The phone could not tell how fast the car was going.', 'Allow location for this app, choose precise location if asked, and mount the phone where it can see the sky.'];
    case 'gpsPoor': return ['The GPS signal was too weak to know your speed well.', 'Mount the phone near the windscreen, away from metal, and choose an open road without tunnels or tall buildings.'];
    case 'gpsGaps': return ['The GPS signal kept dropping out.', 'Mount the phone near the windscreen and choose an open road without tunnels.'];
    case 'phoneMoved': return ['The phone moved about during the drive.', 'Fix the phone firmly in a holder so it cannot swing or slide, and leave it alone until you have parked.'];
    case 'interrupted': return ['The recording was interrupted, for example by a call or another app.', 'Turn on Do Not Disturb before you start, and keep this app on the screen for the whole drive.'];
    case 'motionGaps': return ['There were holes in the movement readings.', 'Close other apps, turn off battery saver, and keep this app on the screen for the whole drive.'];
    case 'tooFastForPhone': return ['At your speed, the wheels turned too fast for this phone to follow.', 'Choose two lower speeds, if you also feel the shake there. Another browser may help too.'];
    case 'slow': return [`Too little of the drive was above ${minSpeedText(unit)}.`, `Choose two speeds above ${minSpeedText(unit)} where you feel the shake, for example ${x} and ${y} ${u}.`];
    case 'speedsTooClose': return ['Your two speeds were too close together.', `Leave a bigger gap. If the first speed is ${x} ${u}, make the second at least ${y + (unit === 'mph' ? 2 : 3)} ${u}, if the limit allows.`];
    case 'oneSpeed': return [one ? `We only got enough steady driving at one speed, about ${speedText(one.speedKmh, unit)}.` : 'We only got enough steady driving at one speed.', `Hold a second speed for about 2 minutes too, at least 10% faster or slower. For example, ${x} and then ${y} ${u}.`];
    case 'unsteady': return ['The speed changed too much.', 'Hold each speed for about 2 minutes, as steady as you safely can. Small changes don’t matter.'];
    default: return ['The drive was too short.', 'Hold each of the two speeds for about 2 minutes.'];
  }
}

function whyNot(g, unit) {
  const c = g.checks;
  const at = `At ${speedText(g.speedKmh, unit)}`;
  if (g.clear) return `${at}, a clear shake came once per wheel turn.`;
  if (!c.standsOut) return `${at}, no single shake stood out from ordinary road vibration.`;
  if (!c.atWheelSpeed) return `${at}, the strongest shake did not come once per wheel turn.`;
  if (!c.persistent) return `${at}, a shake near wheel speed came and went too much to be sure.`;
  if (!c.staysPut) return `${at}, the shake did not keep in step with the wheels when the speed changed a little.`;
  return `${at}, there was not enough usable driving.`;
}

/** Everything the result screen shows, as plain text. */
export function describe(a, felt, unit) {
  const code = decide(a, felt);
  const full = a.groups.filter((g) => g.checks.enoughTime).sort((x, y) => x.speedKmh - y.speedKmh);
  const r = { code, title: '', lead: '', body: [], next: [], nextTitle: 'What to do now', reasons: [], details: [] };

  if (code === 'notEnough') {
    const advice = a.problems.slice(0, 3).map((p) => adviceFor(p, a, unit));
    r.title = 'Not enough good data';
    r.lead = 'We can’t tell from this drive.';
    r.body = advice.map((x) => x[0]);
    r.nextTitle = 'What to do differently next time';
    r.next = advice.map((x) => x[1]);
    r.reasons = a.problems.map((p) => adviceFor(p, a, unit)[0]);
    if (felt !== false) r.body.push('This says nothing about your car, good or bad.');
  } else if (code === 'noShake') {
    r.title = 'No shake this time';
    r.lead = 'You didn’t feel the shake, so there was nothing to check.';
    r.body = ['This does not mean the car is fine.'];
    r.next = ['Repeat the drive when the shake is there, at two speeds where you feel it.', 'If the shake comes back and worries you, ask a garage.'];
    r.reasons = ['You answered No, so we did not compare the shake with your wheels.'];
  } else if (code === 'match') {
    r.title = 'The shake follows your wheels';
    r.lead = 'It came once per wheel turn at both speeds.';
    r.body = ['Other parts that turn with the wheels can feel the same, so this is a place to start and not a final answer.'];
    r.next = ['Ask a garage to check wheel balance and tyres first.', 'Tell them the speeds where you feel it.'];
    r.reasons = [...full.map((g) => whyNot(g, unit)), 'The shake kept in step with the wheels at two different speeds.'];
  } else if (code === 'noMatch') {
    const oneOnly = a.clearSpeeds === 1;
    r.title = 'Shake felt, but no clear match';
    r.lead = 'We can’t tell what the shake follows.';
    r.body = [oneOnly ? 'We saw a shake at wheel speed at only one of your speeds. That is not enough to be sure.' : 'We did not find a clear shake that came once per wheel turn at two speeds.', 'This does not rule out the wheels.'];
    r.next = oneOnly
      ? ['Repeat the drive at two speeds where you feel the shake.', 'If the shake goes on, ask a garage to look at the car.']
      : ['If the shake goes on, ask a garage to look at the car, and tell them the speeds where you feel it.', 'You can also repeat the drive at two speeds where the shake is strongest.'];
    r.reasons = full.map((g) => whyNot(g, unit));
    if (a.clearSpeeds >= 2) r.reasons.push('The two shakes did not keep the same step with the wheels, so they may not be the same shake.');
  } else {
    r.title = 'One question left';
    r.lead = 'Did you feel the shake during this drive?';
  }

  const d = r.details;
  d.push(['Movement readings', `${a.sampleRateHz.toFixed(1)} a second${a.unevenFraction > 0.1 ? ', uneven' : ''}`]);
  d.push(['Length of recording', time(a.durationS)]);
  if (a.groups.length) {
    for (const g of [...a.groups].sort((x, y) => x.speedKmh - y.speedKmh)) d.push([`Usable time at about ${speedText(g.speedKmh, unit)}`, `${time(g.seconds)}${g.checks.enoughTime ? '' : ` (needs ${S.peak.minUsableS} seconds)`}`]);
  } else d.push(['Usable time at a steady speed', '0 seconds']);
  const gps = a.gps;
  d.push(['GPS quality', gps.fixes === 0 ? 'No signal' : `${gps.medianAccuracyM === null ? 'Unknown' : gps.medianAccuracyM <= 10 ? 'Good' : gps.medianAccuracyM <= S.gps.maxAccuracyM ? 'Fair' : 'Poor'}: usually within ${gps.medianAccuracyM === null ? '?' : Math.round(gps.medianAccuracyM)} m, longest gap ${Math.round(gps.longestGapS)}\u00a0s, ${Math.round((100 * gps.poor) / gps.fixes)}% of readings not used`]);
  if (a.interruptions) d.push(['Interruptions', `${a.interruptions}, for example a call or another app`]);
  for (const g of full) {
    if (g.peakOrder) d.push([`Strongest shake at about ${speedText(g.speedKmh, unit)}`, `${g.peakOrder.toFixed(2)} times per wheel turn (a match needs 0.95 to 1.05), seen in ${Math.round(100 * g.windowFraction)}% of the checks`]);
  }
  return r;
}
