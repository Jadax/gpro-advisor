// Regression tests for the race planner + data, run by `npm run verify` (node, no dependencies).
// Functions are taken from the userscript source and evaluated with the real gpro-data.js - and
// called with the SAME arguments the live page passes (the S113 R11 Las Vegas bugs slipped through
// because a harness gave the planner Medium's tyre life where the live page passed Rain's).
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const ROOT = path.join(__dirname, '..');
global.window = global;
eval(fs.readFileSync(path.join(ROOT, 'gpro-data.js'), 'utf8').replace(/^var GPRO_DATA/m, 'global.GPRO_DATA'));
const src = fs.readFileSync(path.join(ROOT, 'GPRO_Strategy_Tool.user.js'), 'utf8');
function grabFn(name) {
  const a = src.indexOf(' function ' + name + '(');
  if (a < 0) throw new Error('function not found: ' + name);
  let i = src.indexOf('{', a), d = 0;
  for (;; i++) { if (src[i] === '{') d++; else if (src[i] === '}') { d--; if (!d) break; } }
  return src.slice(a, i + 1);
}
const line = (re) => { const l = src.split('\n').find((x) => re.test(x)); if (!l) throw new Error('line not found: ' + re); return l; };
const region = (from, to) => { const a = src.indexOf(from); const b = src.indexOf(to, a); if (a < 0 || b < 0) throw new Error('region not found: ' + from); return src.slice(a, b); };
const env = [line(/const TANK_MAX = /), line(/const PART_NAMES = /), line(/const PART_LVL_KEYS\s*=/), line(/const PART_WEAR_KEYS\s*=/),
  line(/const LAPS_PER_PERIOD_FALLBACK = /), line(/const LAPS_PER_PERIOD_CALIBRATION = /), line(/const LAST_STINT_SAFETY = /), line(/const PIT_RESERVE_LAPS = /), line(/const medianOf = /), line(/const WEATHER_MARGIN_MIN = /), line(/const ZERO_RESULT_LIMIT = /),
  ...['lookupGappTrack', 'gappLookupByName', 'gappFuelPerKm', 'gappCarPartLvl', 'gappCarPartWear', 'calcCarSetupGappSession', 'calcDriverWearFactor', 'numOrDefault',
    'wetFuelRatio', 'tyreWearLimit', 'weatherChangeEvidence', 'weatherChangeMarginLaps', 'analyzeWeather', 'rainStartEvidence', 'applyRaceStartWeather', 'buildPhaseFuelPlan', 'computeRaceFuelPlan',
    'simulateSavedFuel', 'racePlanProblems', 'calcBoostLapSuggestion',
    // market ranking + page-vs-plan guard + home contract line (v6.46.0-4)
    'parseGproCash', 'parseMinFromTarget', 'parseMaxFromTarget', 'recruitmentScores', 'planPageDiff', 'parseHomeDriverContract', 'driverOutcomeLedger', 'leagueFromMarketRows', 'recommendOfferSalary', 'compareCandidateToCurrent', 'pickZeroResultRows',
    'rankTrainingSkills'].map(grabFn),
  line(/const RACE_POINTS_TABLE = /),
  region('const BASE_FILTER_FIELDS = [', 'function mkFilterBar')].join('\n');
const D = global.GPRO_DATA, GPRO_DATA = D; // eslint-disable-line no-unused-vars
let RACE_LOG_STUB = []; // eslint-disable-line prefer-const
const getRaceLog = () => RACE_LOG_STUB, logDebug = () => {}, logError = () => {}; // eslint-disable-line no-unused-vars
const FUEL_BASE = { 'Very Low': 2.0, Low: 2.2, Medium: 2.4, High: 2.6, 'Very High': 2.8 }; // eslint-disable-line no-unused-vars
const RISK_RAIN_WATCH = 20; // eslint-disable-line no-unused-vars
let failed = 0, passed = 0;
function test(name, fn) { try { fn(); passed++; console.log('  ok   ' + name); } catch (e) { failed++; console.log('  FAIL ' + name + '\n       ' + e.message); } }
eval(env + `
// ---- S113 R11 Las Vegas, as the live Race Setup page saw it (2026-11-18) ----
const LV = { laps: 50, dry: 4.65, locked: 41, rainLife: 57, mediumLife: 20 };
const lvWeather = { raceQ1RainPLow: 80, raceQ1RainPHigh: 85, raceQ2RainPLow: 10, raceQ2RainPHigh: 20, raceQ3RainPLow: 0, raceQ3RainPHigh: 0, raceQ4RainPLow: 0, raceQ4RainPHigh: 5 };
const lvProfile = () => { const an = analyzeWeather(lvWeather, LV.laps, 18); applyRaceStartWeather(an, LV.laps, true); return an.raceProfile; };
const lvTyre = { bestDry: { name: 'Medium', lifeLaps: LV.mediumLife }, results: [{ name: 'Rain', isRain: true, lifeLaps: LV.rainLife }, { name: 'Medium', lifeLaps: LV.mediumLife }] };
const fillsOf = (plan) => plan.stintFuels.slice(1).map((f, i) => ({ fill: f, lap: plan.stopLaps[i] }));
const problemsOf = (plan, boosts) => racePlanProblems({ laps: LV.laps, phases: lvProfile().phases, fuel: Object.assign({ lockedStart: LV.locked }, plan), fills: fillsOf(plan), boosts, tyre: lvTyre, dryRate: LV.dry, wetRatio: wetFuelRatio('Las Vegas') });

test('wet start: rain L1-18, dry from L19 (18 laps per forecast window)', () => {
  const ph = lvProfile().phases.map((p) => p.condition + p.startLap + '-' + p.endLap).join(' ');
  assert.strictEqual(ph, 'wet1-18 dry19-50');
});
test('live call (chosen compound = Rain) plans a fresh Medium set before 20 dry laps', () => {
  const plan = computeRaceFuelPlan(LV.laps, LV.dry, lvProfile(), 1, LV.locked, LV.locked, LV.rainLife, wetFuelRatio('Las Vegas'), LV.mediumLife);
  assert.deepStrictEqual(plan.stopLaps, [11, 19, 34]); // weather pit at the end of the first dry lap (L19)
  assert.deepStrictEqual(problemsOf(plan, [16, 32, 48]), []);
});
test('self-check catches the v6.44.1 bug (dry phase sized by Rain life: one Medium set for 32 laps)', () => {
  const plan = computeRaceFuelPlan(LV.laps, LV.dry, lvProfile(), 1, LV.locked, LV.locked, LV.rainLife, wetFuelRatio('Las Vegas'));
  assert.deepStrictEqual(plan.stopLaps, [11, 19]);
  assert.ok(problemsOf(plan, []).some((x) => /dry laps on one Medium set/.test(x)), 'expected a tyre-life problem');
});
test('no boost on the locked start fuel; self-check flags one', () => {
  const b = calcBoostLapSuggestion(LV.laps, 3, 'Easy', true, 50, null, 6.118, lvProfile(), LV.laps, [11, 18, 34], 11);
  assert.ok(b.laps.every((l) => l > 11), 'boost laps ' + b.laps);
  const plan = computeRaceFuelPlan(LV.laps, LV.dry, lvProfile(), 1, LV.locked, LV.locked, LV.rainLife, wetFuelRatio('Las Vegas'), LV.mediumLife);
  assert.ok(problemsOf(plan, [2, 9, 16]).some((x) => /locked start-fuel/.test(x)));
});
test('replaying GPRO-saved refuels 33/34 after 41 L: 6 stops (what the page held)', () => {
  const sim = simulateSavedFuel(LV.laps, lvProfile().phases, LV.dry, LV.dry * wetFuelRatio('Las Vegas'), 41, [33, 34, 0, 0, 0], LV.mediumLife);
  assert.strictEqual(sim.totalStops, 6);
});
// S113 R11 Las Vegas REAL result: rain to L19 (dry from L20, one lap past the plan). The 30 L fill
// before the forecast change ran dry on L19 -> fuel stop L19 + weather stop L20 (4 stops, P11).
const lvReal = [{ condition: 'wet', startLap: 1, endLap: 19, laps: 19 }, { condition: 'dry', startLap: 20, endLap: 50, laps: 31 }];
test('Las Vegas real weather: the old 30 L fill makes a fuel stop the lap before the weather stop', () => {
  const sim = simulateSavedFuel(LV.laps, lvReal, LV.dry, LV.dry * wetFuelRatio('Las Vegas'), 41, [30, 79, 81, 0, 0], LV.mediumLife);
  // reproduces the real report: Stop 1 L11 fuel, Stop 2 L19 fuel, Stop 3 L20 weather
  assert.deepStrictEqual(sim.stops.slice(0, 3), [11, 19, 20]);
});
test('fill before a forecast weather change carries a margin: rain one lap longer costs no extra stop', () => {
  const plan = computeRaceFuelPlan(LV.laps, LV.dry, lvProfile(), 1, LV.locked, LV.locked, LV.rainLife, wetFuelRatio('Las Vegas'), LV.mediumLife);
  const fills = plan.stintFuels.slice(1);
  const sim = simulateSavedFuel(LV.laps, lvReal, LV.dry, LV.dry * wetFuelRatio('Las Vegas'), 41, fills.concat([0, 0, 0]).slice(0, 5), LV.mediumLife);
  assert.ok(sim.totalStops <= 3 && !sim.ranOut, 'stops ' + sim.stops + ' fills ' + fills);
});
test('unlocked plan (what Q2 should set): start fuel reaches the weather change with the margin', () => {
  const plan = computeRaceFuelPlan(LV.laps, LV.dry, lvProfile(), 1, null, null, LV.rainLife, wetFuelRatio('Las Vegas'), LV.mediumLife);
  assert.strictEqual(plan.stopLaps[0], 19);
  const wet = LV.dry * wetFuelRatio('Las Vegas');
  assert.ok(plan.stintFuels[0] >= Math.round(21 * wet), 'start ' + plan.stintFuels[0] + ' < 21 wet laps');
});
// v6.48.0 (experienced manager via user, 2026-12-25): the forecast % is the chance of rain in that
// half-hour; plan the MOST LIKELY outcome. A window is wet only when the midpoint of GPRO's printed
// range is over 50% - the old 40%-on-the-max cut-off planned Rain for 40-50% windows.
test('rain likelihood: a window is planned wet only when rain is more likely than not', () => {
  const w = (a, b, c, d) => ({ raceQ1RainPLow: a[0], raceQ1RainPHigh: a[1], raceQ2RainPLow: b[0], raceQ2RainPHigh: b[1], raceQ3RainPLow: c[0], raceQ3RainPHigh: c[1], raceQ4RainPLow: d[0], raceQ4RainPHigh: d[1] });
  const a = analyzeWeather(w([35, 40], [40, 50], [60, 65], [0, 5]), 60, 15);
  assert.strictEqual(a.segs[0].rainLikely, false); // 37.5%
  assert.strictEqual(a.segs[1].rainLikely, false); // 45% - the old cut-off called this wet
  assert.strictEqual(a.segs[2].rainLikely, true);  // 62.5%
  assert.strictEqual(a.commitRain, false);
  assert.strictEqual(a.raceProfile.type, 'mixed');
  assert.strictEqual(a.raceProfile.phases.map((p) => p.condition + p.startLap + '-' + p.endLap).join(' '), 'dry1-30 wet31-45 dry46-60');
  assert.strictEqual(analyzeWeather(w([55, 60], [0, 5], [0, 5], [0, 5]), 60, 15).commitRain, true);
  assert.strictEqual(analyzeWeather(w([45, 55], [0, 5], [0, 5], [0, 5]), 60, 15).commitRain, false); // 50% tie: most likely dry
  assert.strictEqual(analyzeWeather(w([40, 50], [0, 5], [0, 5], [0, 5]), 60, 15).raceProfile.type, 'dry');
});
// 2026-12-25 (experienced player via user): Amateur = L5 car parts + testing CCPs; facilities =
// Pitstop + Commercial to the L40 cap, the other five (testing/conversion) ~L10.
test('Amateur targets: L5 part cap + Pitstop/Commercial L40, other facilities L10', () => {
  const ct = GPRO_DATA.carTargets.Amateur;
  assert.strictEqual(ct.maxLevel, 5);
  assert.ok(Object.values(ct.parts).every((v) => v === 5), JSON.stringify(ct.parts));
  const ft = GPRO_DATA.facilityTargets.Amateur;
  assert.strictEqual(ft['Pitstop Training Center'], 40);
  assert.strictEqual(ft['Commercial'], 40);
  ['Engineering', 'R&D Workshop', 'R&D Design', 'Lab', 'Windtunnel'].forEach((k) => assert.strictEqual(ft[k], 10));
});
test('wet laps burn less fuel than dry on every track with both factors', () => {
  const bad = Object.entries(D.gapp.trackData).filter(([, v]) => v[6] > 0 && v[7] > 0 && v[7] >= v[6]).map(([k]) => k);
  assert.deepStrictEqual(bad, []);
});
// v6.48.3: a skill of 0 is real (stamina can sit at 0) - the old (val > 0) filter dropped a
// 0-stamina driver's #1 training target; missing attributes are skipped, aggressiveness never
// auto-recommended.
test('training priority keeps a 0 skill and ranks league priority first', () => {
  const order = ['concentration', 'talent', 'aggressiveness', 'experience', 'techInsight', 'stamina', 'charisma', 'motivation'];
  const labels = { stamina: 'Stamina', concentration: 'Concentration', experience: 'Experience' };
  const r = rankTrainingSkills({ concentration: 200, talent: 120, aggressiveness: 0, experience: 100, techInsight: 150, stamina: 0, charisma: 80, motivation: 50 }, order, ['stamina', 'concentration', 'experience'], labels);
  assert.deepStrictEqual(r.slice(0, 3).map((s) => s.key), ['stamina', 'concentration', 'experience']);
  assert.strictEqual(r[0].val, 0);
  assert.ok(!r.some((s) => s.key === 'aggressiveness'));
  const r2 = rankTrainingSkills({ concentration: 200, stamina: 40 }, order, ['stamina', 'concentration', 'experience'], labels);
  assert.deepStrictEqual(r2.map((s) => s.key), ['stamina', 'concentration']);
});
// v6.48.4 (user 2026-12-26: "training aggressiveness ... I thought it wasn't needed"): the old
// 2026-08-10 reference's Aggression 100 / Ninja entry is gone from optimal training targets.
test('optimal driver training does not target aggressiveness', () => {
  const skills = GPRO_DATA.driverOptimalTraining.map((t) => t.skill);
  assert.ok(!skills.includes('aggressiveness'), 'aggressiveness still in ' + JSON.stringify(skills));
  assert.ok(skills.includes('stamina') && skills.includes('concentration'));
});
test('every track has setup, fuel, lap and wear data', () => {
  const miss = Object.entries(D.gapp.trackData).filter(([, v]) => v.length !== 14 || !(v[6] > 0) || !(v[12] > 0) || !(v[13] > 0)).map(([k]) => k);
  assert.deepStrictEqual(miss, []);
  const noWear = Object.keys(D.gapp.trackData).filter((k) => !D.gapp.wearData[k] || D.gapp.wearData[k].length !== 11);
  assert.deepStrictEqual(noWear, []);
});
// Setups = the user's calculator (rejca.cz setup_calc_basic, read 2026-11-18): Las Vegas with the
// real driver/car, Brands Hatch + Melbourne with its default driver - +-1 allowed (rounding).
const near = (a, b) => a.every((x, i) => Math.abs(x - b[i]) <= 1);
const setupOf = (track, T, wet, drv, lv, wr) => { const car = {}; PART_LVL_KEYS.forEach((k, i) => car[k] = lv[i]); PART_WEAR_KEYS.forEach((k, i) => car[k] = wr ? wr[i] : 0);
  const o = calcCarSetupGappSession(track, T, wet, drv, car); return [o['Front Wing'], o['Rear Wing'], o['Engine'], o['Brakes'], o['Gearbox'], o['Suspension']]; };
test('setups match the user\\'s calculator (Las Vegas real driver, Brands Hatch, Melbourne)', () => {
  const real = { concentration: 196, talent: 130, aggressiveness: 0, experience: 118, techInsight: 95, stamina: 3, weight: 83 };
  const def = { concentration: 100, talent: 80, aggressiveness: 0, experience: 50, techInsight: 50, stamina: 50, weight: 75 };
  // part wear feeds the setup formula too: the real car's wear at the time (UpdateCar, 2026-11-18)
  const rl = [2, 4, 2, 2, 3, 2, 2, 3, 4, 3, 2], rw = [73, 42, 83, 85, 23, 60, 38, 64, 32, 46, 32], l1 = Array(11).fill(1);
  [['Las Vegas', 30, false, real, rl, rw, [223, 370, 696, 676, 648, 643]], ['Las Vegas', 34, true, real, rl, rw, [362, 424, 605, 737, 491, 543]], ['Las Vegas', 20, false, real, rl, rw, [179, 315, 732, 616, 688, 703]],
   ['Brands Hatch', 30, false, def, l1, null, [600, 594, 630, 510, 607, 660]], ['Brands Hatch', 34, true, def, l1, null, [745, 658, 548, 571, 450, 555]],
   ['Melbourne', 30, false, def, l1, null, [435, 631, 599, 738, 655, 313]], ['Melbourne', 34, true, def, l1, null, [580, 695, 517, 799, 498, 208]]].forEach(([t, T, w, d, lv, wr, want]) => {
    const got = setupOf(t, T, w, d, lv, wr);
    assert.ok(near(got, want), t + ' ' + T + (w ? ' wet' : ' dry') + ': ' + got.join('/') + ' vs ' + want.join('/'));
  });
});
// 2026-12-25: lookupGappTrack matched substrings in key order, so 'Indianapolis Oval' resolved to the
// 'Indianapolis' ROAD course (first key containing it) for setup/fuel/tyre/wear. Exact key match wins.
test('track lookup: an exact track name wins over a substring (Indianapolis Oval vs Indianapolis)', () => {
  assert.strictEqual(lookupGappTrack('Indianapolis Oval', 'trackData').key, 'Indianapolis Oval');
  assert.strictEqual(lookupGappTrack('Indianapolis Oval', 'wearData').key, 'Indianapolis Oval');
  assert.strictEqual(lookupGappTrack('Indianapolis', 'trackData').key, 'Indianapolis');
  assert.strictEqual(lookupGappTrack('Kyalami GP', 'trackData').key, 'Kyalami');
  assert.strictEqual(lookupGappTrack('Paul Ricard Long', 'trackData').key, 'Paul Ricard Long');
  assert.strictEqual(lookupGappTrack('Paul Ricard Long GP', 'trackData').key, 'Paul Ricard Long');
  assert.strictEqual(lookupGappTrack('Paul Ricard GP', 'trackData').key, 'Paul Ricard');
  assert.strictEqual(lookupGappTrack('Indianapolis Oval GP', 'trackData').key, 'Indianapolis Oval');
  const lp = lookupGappTrack('Paul Ricard Long GP', 'trackData').values;
  assert.strictEqual(lp[12], 53); // laps: the LONG layout, not the 79-lap short Paul Ricard
  assert.strictEqual(lp[13], 5.842);
});
// Setups re-checked against the user's calculator (2026-12-25, Mario Gutierrez + his car at 20C dry):
// the rows whose GAPP bases disagreed with the calculator were re-solved (wing split: Yeongam, Brno,
// Rafaela Oval, Laguna Seca, Nurburgring, Zolder, Irungattukottai; engine+brakes: Mugello; all bases:
// Baku City, Singapore, Hanoi) and now reproduce it exactly (GPRO boxes clamp 0-999).
test('setups match the rejca calculator for the 2026-12-25 audit tracks', () => {
  const drv = { concentration: 204, talent: 128, aggressiveness: 1, experience: 145, techInsight: 209, stamina: 35, weight: 81 };
  const lv = [4, 5, 5, 5, 4, 3, 3, 5, 5, 4, 3], wr = [78, 0, 0, 0, 61, 52, 77, 0, 0, 64, 58];
  [['New Delhi', [501, 991, 719, 493, 556, 329]], ['Fuji', [462, 402, 761, 571, 525, 679]],
   ['Yeongam', [845, 864, 625, 656, 525, 599]], ['Brno', [528, 698, 668, 315, 391, 669]],
   ['Mugello', [439, 830, 982, 936, 735, 769]], ['Rafaela Oval', [317, 286, 739, 121, 555, 467]],
   ['Indianapolis Oval', [196, 135, 832, 0, 675, 417]], // calculator prints -3 brakes; GPRO box clamps at 0
   ['Singapore', [931, 883, 574, 516, 436, 981]], ['Hanoi', [222, 573, 889, 583, 605, 530]],
   ['Paul Ricard Long', [588, 428, 937, 239, 620, 754]]].forEach(([t, want]) => {
    const got = setupOf(t, 20, false, drv, lv, wr);
    assert.ok(near(got, want), t + ': ' + got.join('/') + ' vs ' + want.join('/'));
  });
});
// Real part wear (S113 R1-R9 dry races, read live from RaceAnalysis 2026-11-18): the raw model must
// stay within 1.5 %-points per part per race on average (it was 1.10).
test('part wear model vs real S113 dry races', () => {
  const R = [['Portimao', [1,1,1,1,1,1,1,1,1,1,1], [0,0,0,0,0,0,0,0,0,0,0], [16,14,16,17,28,14,14,15,21,31,12], [174,130,108]],
    ['Bremgarten', [1,1,1,1,1,1,1,1,1,1,1], [16,14,16,17,28,14,14,15,21,31,12], [39,27,28,29,52,33,23,36,39,56,20], [174,130,109]],
    ['Austin', [1,1,1,1,1,1,1,1,1,1,1], [39,27,28,29,52,33,23,36,39,56,20], [50,49,46,47,65,45,35,54,61,66,30], [174,130,110]],
    ['Bucharest Ring', [1,2,1,1,1,1,1,1,2,1,1], [50,0,46,47,65,45,35,54,0,66,30], [69,38,65,67,89,62,50,82,35,87,47], [174,130,111]],
    ['Mexico City', [1,2,1,1,2,1,1,2,2,2,1], [69,38,65,67,0,62,50,0,35,0,47], [78,54,76,77,14,72,63,20,45,23,59], [174,130,112]],
    ['Oesterreichring', [1,2,1,1,2,1,1,2,2,2,1], [78,54,76,77,14,72,63,20,45,23,59], [92,83,93,97,29,85,77,37,69,37,68], [180,130,113]],
    ['Interlagos', [2,3,2,2,2,2,1,2,3,2,1], [0,0,0,0,29,0,77,37,0,37,68], [25,35,20,16,57,15,91,58,35,63,81], [180,130,114]],
    ['Slovakiaring', [2,3,2,2,2,2,2,3,3,3,2], [34,56,34,32,75,26,0,0,59,0,0], [47,85,49,49,97,37,10,27,77,23,9], [191,130,115]]];
  const errs = [];
  R.forEach(([t, lv, st, fin, d]) => { const w = lookupGappTrack(t, 'wearData').values, df = calcDriverWearFactor({ concentration: d[0], talent: d[1], experience: d[2] });
    PART_NAMES.forEach((n, i) => { if (fin[i] < 100) errs.push(Math.abs(fin[i] - st[i] - w[i] * df)); }); });
  const mae = errs.reduce((a, b) => a + b, 0) / errs.length;
  assert.ok(mae < 1.5, 'mean abs error ' + mae.toFixed(2));
});

// v6.46.2: BoostLap1..3 are a SET of lap numbers (GPRO treats the boxes as interchangeable). The old
// positional compare raised a false "GPRO's SAVED values differ - this is not what will be raced".
test('race setup: boost laps compare as a set, not by box position', () => {
  const plan = { form: 'formQual', fields: { BoostLap1: 41, BoostLap2: 51, BoostLap3: 0 } };
  const mkDoc = (vals) => ({ forms: { formQual: { elements: Object.fromEntries(Object.entries(vals).map(([k, v]) => [k, { value: v, tagName: 'INPUT', type: 'text' }])) } } });
  assert.strictEqual(planPageDiff(plan, mkDoc({ BoostLap1: '0', BoostLap2: '41', BoostLap3: '51' })).diffs.length, 0);
  assert.strictEqual(planPageDiff(plan, mkDoc({ BoostLap1: '41', BoostLap2: '51', BoostLap3: '0' })).diffs.length, 0);
  assert.strictEqual(planPageDiff(plan, mkDoc({ BoostLap1: '0', BoostLap2: '41', BoostLap3: '50' })).diffs.length, 1);
});

// v6.47.0: the market score is two explicit axes (user: "either I don't care about age... or get a
// younger driver but better for future"). The old flat-penalty blend collapsed a real market to 0.
// Contract: Now tells "who is faster today" (Dave, 35, aged-out stamina but elite Con/Exp/Mot),
// Ceiling tells "who is the better long-term bet" (18yo, untrainable talent + runway), and Fit is
// exactly 0.5*Now + 0.3*Ceiling + 0.2*Cost.
test('market score: Now favours the ready driver, Ceiling favours the young talent', () => {
  const dave = { concentration: 196, talent: 130, aggressiveness: 0, experience: 123, techInsight: 96, stamina: 10, charisma: 85, motivation: 240, weight: 78, reputation: 0, age: 35, overall: 109 };
  const yan = { concentration: 164, talent: 112, aggressiveness: 0, experience: 22, techInsight: 25, stamina: 64, charisma: 37, motivation: 211, weight: 69, reputation: 0, age: 18, overall: 84 };
  const row = (st, oa, age) => ({ OA: String(oa), age: String(age), salary: '$500.000', fullStats: st });
  const pe = Object.entries(GPRO_DATA.driverSelection.Amateur.attributes);
  const sd = recruitmentScores(row(dave, 109, 35), pe, 'Amateur', 'driId');
  const sy = recruitmentScores(row(yan, 84, 18), pe, 'Amateur', 'driId');
  assert.ok(sd.now > sy.now, 'Dave should be stronger NOW (' + sd.now + ' vs ' + sy.now + ')');
  assert.ok(sy.ceiling > sd.ceiling, 'Yannick should have the higher CEILING (' + sy.ceiling + ' vs ' + sd.ceiling + ')');
  [sd, sy].forEach((c) => assert.strictEqual(c.fit, Math.round(0.5 * c.now + 0.3 * c.ceiling + 0.2 * c.cost)));
});

// v6.46.4: the home page's office block is the only DOM source of the contract expiry.
test('home page: driver contract line parses (name + races left + salary)', () => {
  const txt = 'Driver: Dave Cooper\\tRaces left: 2\\n 94%\\tTraining »\\nOverall: 109\\tContract »\\nSalary: $520.000';
  const c = parseHomeDriverContract({ innerText: txt });
  assert.strictEqual(c.name, 'Dave Cooper');
  assert.strictEqual(c.racesLeft, 2);
  assert.strictEqual(c.salary, 520000);
});

// v6.47.2: the driver outcome ledger is the evidence base for eventually re-fitting the market
// score's Now/Ceiling weights. Points/race and finish averages must be grouped per driver name.
test('driver outcome ledger groups results per driver', () => {
  RACE_LOG_STUB = [
    { driverName: 'A Driver', startPos: 5, finishPos: 3 }, { driverName: 'A Driver', startPos: 3, finishPos: 1 }, { driverName: 'A Driver', startPos: 4, finishPos: 2 },
    { driverName: 'B Driver', startPos: 10, finishPos: 9 },
    { driverName: 'A Driver', startPos: 1, finishPos: null }, // no result -> ignored
  ];
  const rows = driverOutcomeLedger();
  assert.strictEqual(rows.length, 2);
  assert.strictEqual(rows[0].name, 'A Driver');
  assert.strictEqual(rows[0].races, 3);
  assert.strictEqual(rows[0].points, 6 + 10 + 8);
  assert.strictEqual(rows[0].ptsPerRace, 8);
  assert.strictEqual(rows[0].avgFinish, 2);
  assert.strictEqual(rows[0].avgGrid, 4);
  assert.strictEqual(rows[0].best, 1);
  assert.strictEqual(rows[1].name, 'B Driver');
  assert.strictEqual(rows[1].ptsPerRace, 0);
});

// v6.47.4: GPRO's market lists only drivers whose OA fits the manager's league, so the page's max
// OA identifies the SIGNING league even when no group link is present (the promotion bug: stale
// Rookie detection clamped an Amateur market to the nonexistent 75-85 band).
test('market page identifies the signing league from its OA ceiling', () => {
  const rowsWith = (oa) => [{ OA: String(oa), age: '30', salary: '$500.000' }, { OA: String(oa - 1), age: '30', salary: '$500.000' }];
  assert.strictEqual(leagueFromMarketRows(rowsWith(85)), 'Rookie');
  assert.strictEqual(leagueFromMarketRows(rowsWith(110)), 'Amateur');
  assert.strictEqual(leagueFromMarketRows(rowsWith(135)), 'Pro');
  assert.strictEqual(leagueFromMarketRows(rowsWith(160)), 'Master');
  assert.strictEqual(leagueFromMarketRows([]), null);
});

// v6.47.8: with rivals already bidding, matching the ask exactly is only a tie. Balanced must beat
// the ask: +5% per rival offer, rounded UP to the next $5k, capped at 1.5x. (Live case 2026-12-21:
// ask $1,109,907, 2 offers -> $1,225,000, not the old $1,110,000.)
test('contested bid beats the ask; lone bidder keeps the $600K rule', () => {
  const c2 = recommendOfferSalary(1109907, 2, 'balanced');
  assert.strictEqual(c2.salary, 1225000);
  assert.ok(c2.salary > 1109907 && !c2.belowAsk);
  assert.strictEqual(recommendOfferSalary(1109907, 0, 'balanced').salary, 600000);
  assert.strictEqual(recommendOfferSalary(500000, 0, 'balanced').salary, 500000);
  assert.strictEqual(recommendOfferSalary(1109907, 2, 'value').belowAsk, true);
  assert.strictEqual(recommendOfferSalary(1109907, 2, 'aggressive').salary, 2220000);
  assert.strictEqual(recommendOfferSalary(1109907, 8, 'balanced').salary, 1555000);
  assert.strictEqual(recommendOfferSalary(1109907, 12, 'balanced').salary, 1665000); // 1.5x cap
});

// v6.47.8: a candidate must be judged against the driver already under contract.
test('candidate vs current driver comparison', () => {
  const cur = { fit: 46, now: 41, ceiling: 47, cost: 50 };
  const up = compareCandidateToCurrent({ fit: 52, now: 45, ceiling: 63, cost: 60 }, cur);
  assert.strictEqual(up.dFit, 6);
  assert.strictEqual(up.tone, 'good');
  assert.ok(/UPGRADE/.test(up.verdict));
  assert.ok(up.notes.indexOf('faster now') !== -1 && up.notes.indexOf('higher ceiling') !== -1 && up.notes.indexOf('cheaper') !== -1);
  const down = compareCandidateToCurrent({ fit: 40, now: 35, ceiling: 40, cost: 50 }, cur);
  assert.strictEqual(down.tone, 'bad');
  assert.ok(/DOWNGRADE/.test(down.verdict));
  const eq = compareCandidateToCurrent({ fit: 47, now: 42, ceiling: 47, cost: 50 }, cur);
  assert.ok(/about equal/.test(eq.verdict));
});

// v6.47.10 (user 2026-12-24): the zero-result fallback listed non-upgrades and its header named a
// "best" that was not in the visible list. With a current driver only upgrades (>= +2 Fit) are
// listed, ranked by Fit so the header's best IS the first row; without one, closest by filters
// passed then Fit.
test('zero-result row picker: upgrades only; filters passed first, then Fit', () => {
  const mk = (fit, passCount, oa) => ({ r: { OA: String(oa) }, sc: { fit }, fit, n: passCount });
  const rows = [mk(60, 6, 105), mk(51, 7, 109), mk(41, 7, 110), mk(40, 7, 108), mk(33, 7, 107), mk(43, 7, 110)];
  assert.deepStrictEqual(pickZeroResultRows(rows, 40, 12).map((x) => x.fit), [51, 43, 60]); // 7/8 first; the 6/8 high-Fit driver is NOT best
  assert.strictEqual(pickZeroResultRows(rows, 40, 12)[0].fit, 51); // header "best" = first row (most filters passed)
  assert.deepStrictEqual(pickZeroResultRows(rows, null, 12).map((x) => x.fit), [51, 43, 41, 40, 33, 60]);
  assert.strictEqual(pickZeroResultRows(rows, 40, 2).length, 2);
  assert.strictEqual(ZERO_RESULT_LIMIT, 5); // v6.48.5: the list shows 5 upgrades, not 12
});
`);
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
