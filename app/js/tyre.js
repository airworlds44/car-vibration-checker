import { SETTINGS } from './settings.js';

const T = SETTINGS.tyre;
const EXAMPLE = 'for example 205/55 R16';

export function parseTyre(input) {
  const fail = (message) => ({ ok: false, message });
  let s = String(input ?? '').normalize('NFKC').toUpperCase().trim();
  if (!s) return fail(`Type the size printed on the side of your tyre, ${EXAMPLE}.`);
  s = s.replace(/[\\|]/g, '/').replace(/[–—]/g, '-').replace(/\s+/g, ' ');

  if (/^\d{2}(\.\d+)?\s*[X×]\s*\d/.test(s)) {
    return fail('That looks like an off-road size in inches, which this app cannot use. If the tyre also shows a size like 265/70 R16, type that one.');
  }
  if (/^(P|LT)?\s*\d{3}\s*(R|ZR)\s*\d{2}(?!\d)/.test(s)) {
    return fail(`The middle number is missing. The size has three numbers, ${EXAMPLE}. On some older tyres it is not printed; a tyre shop can tell you, and it is often 80.`);
  }

  // prefix, width, aspect, construction letters, rim, then load and speed marks that we do not need
  const m = s.match(/^(?:P|LT|T|C)?\s*(\d{2,3})\s*[/ -]\s*(\d{2,3})\s*[/ -]?\s*(?:ZR|RF|R|B|D|HR|VR|SR)?\s*F?\s*-?\s*(\d{2}(?:[.,]5)?)(?!\d)(.*)$/);
  if (!m) return fail(`We could not read that size. It has three numbers, ${EXAMPLE}.`);
  const width = Number(m[1]);
  const aspect = Number(m[2]);
  const rim = Number(m[3].replace(',', '.'));
  if (!/^\s*C?\s*(\(?\d{2,3}(\/\d{2,3})?\s*[A-Z]\d?\)?)?[\sA-Z0-9+/()*.-]*$/.test(m[4])) {
    return fail(`We could not read the end of that size. You can leave off everything after the third number, ${EXAMPLE}.`);
  }

  if (width < 100 && aspect >= T.minWidthMm) {
    return fail(`The first two numbers look swapped. Did you mean ${aspect}/${width} R${rim}?`);
  }
  if (width < T.minWidthMm || width > T.maxWidthMm) {
    return fail(`The first number is the tyre's width and should be between ${T.minWidthMm} and ${T.maxWidthMm}. You typed ${width}.`);
  }
  if (width % 5 !== 0 || width % 10 === 0) {
    return fail(`The first number on a car tyre always ends in 5, such as 195 or 205. You typed ${width}. Please check it.`);
  }
  if (aspect < T.minAspect || aspect > T.maxAspect || aspect % 5 !== 0) {
    return fail(`The second number should be between ${T.minAspect} and ${T.maxAspect} and end in 0 or 5, such as 55 or 60. You typed ${aspect}.`);
  }
  if (rim < T.minRimIn || rim > T.maxRimIn) {
    return fail(`The last number is the wheel size and should be between ${T.minRimIn} and ${T.maxRimIn}. You typed ${m[3]}.`);
  }
  const diameterMm = tyreDiameterMm(width, aspect, rim);
  if (diameterMm < T.minDiameterMm || diameterMm > T.maxDiameterMm) {
    return fail('Those three numbers do not make a car tyre when put together. Please check each one against the tyre.');
  }
  return {
    ok: true, width, aspect, rim, diameterMm,
    circumferenceM: rollingCircumferenceM(diameterMm),
    label: `${width}/${aspect} R${rim}`,
  };
}

export const tyreDiameterMm = (width, aspect, rim) => rim * 25.4 + (2 * width * aspect) / 100;
export const rollingCircumferenceM = (diameterMm) => (T.loadedFactor * Math.PI * diameterMm) / 1000;
