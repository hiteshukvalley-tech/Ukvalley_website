// Pure maths of the in-browser face check (port of GrowthValley's faceMath.js);
// no browser APIs, so it is unit-tested.

/**
 * Detects "reading" sweeps in a series of horizontal gaze values [{ t, h }]: a
 * steady drift of at least `drift` over 0.8–4 s, then a jump back of at least
 * `jump` within 0.6 s. Returns the count per direction ({ pos, neg }).
 */
export function countSweeps(samples: readonly { t: number; h: number }[], { drift = 0.22, jump = 0.28 } = {}): { pos: number; neg: number } {
  let pos = 0;
  let neg = 0;
  let i = 0;
  while (i < samples.length - 1) {
    let used = false;
    for (let j = i + 1; j < samples.length; j += 1) {
      const dt = samples[j].t - samples[i].t;
      if (dt > 4000) break;
      const d = samples[j].h - samples[i].h;
      if (dt >= 800 && Math.abs(d) >= drift) {
        for (let k = j + 1; k < samples.length && samples[k].t - samples[j].t <= 600; k += 1) {
          const back = samples[k].h - samples[j].h;
          if (Math.sign(back) === -Math.sign(d) && Math.abs(back) >= jump) {
            if (d > 0) pos += 1;
            else neg += 1;
            i = k;
            used = true;
            break;
          }
        }
        if (used) break;
      }
    }
    if (!used) i += 1;
  }
  return { pos, neg };
}
