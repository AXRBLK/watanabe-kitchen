const assert = require('assert');
const { calc, cents } = require('./calc.js');

const day = (id, prep, cook, groceries) => ({ id, label: id, prep, cook, dishes: groceries.map((g, i) => ({ id: id + i, groceries: g })) });

// 5 identical days, repeated for 2 weeks: $60 groceries and 3 hours a day.
const base = {
  people: 2, mealsPerDay: 3, weeks: 2,
  days: ['mon', 'tue', 'wed', 'thu', 'fri'].map((d) => day(d, 1.2, 1.8, [25, 35])),
  rate: 75, extras: [{ amount: 120 }], markupPct: 20,
  taxPct: 9.5, taxOn: { service: true, groceries: false, extras: false },
};
let c = calc(base);
assert.deepStrictEqual(
  [c.daysPerWeek, c.serviceDays, c.servings, c.hours, c.groceries, c.labor, c.markup, c.service, c.extras, c.subtotal, c.tax, c.total],
  [5, 10, 60, 30, 600, 2250, 450, 2700, 120, 3420, 256.5, 3676.5]
);
assert.deepStrictEqual(c.views, { total: 3420, week: 1710, day: 342, person: 1710, meal: 57 });
assert.strictEqual(c.effectiveHourly, 90);
// each day on its own: $60 groceries + 3h x $75 x 1.2 = $330
assert.ok(c.dayTotals.every((d) => d.groceries === 60 && d.hours === 3 && d.price === 330));
// day prices x weeks + extras = subtotal
assert.strictEqual(c.dayTotals.reduce((s, d) => s + d.price, 0) * c.weeks + c.extras, c.subtotal);

// markup example: $1,000 of labor at 20% => $1,200 service fee
c = calc({ people: 4, mealsPerDay: 1, weeks: 1, days: [day('a', 4, 6, [])], rate: 100, markupPct: 20 });
assert.strictEqual(c.service, 1200);
assert.strictEqual(c.total, 1200);

// days that differ; portions default to one per person, and can be overridden
c = calc({
  people: 4, mealsPerDay: 2, weeks: 1, rate: 50, markupPct: 0,
  days: [
    { id: 'd1', prep: 1, cook: 2, dishes: [{ id: 'x', groceries: 48 }, { id: 'y', groceries: 30, portions: 6 }] },
    { id: 'd2', prep: 0.5, cook: 1, dishes: [{ id: 'z', groceries: 20.5 }] },
  ],
});
assert.strictEqual(c.groceries, 98.5);
assert.strictEqual(c.hours, 4.5);
assert.strictEqual(c.total, 323.5);
assert.deepStrictEqual(c.dayTotals[0].dishes.map((d) => [d.portions, d.perPortion]), [[4, 12], [6, 5]]);
assert.deepStrictEqual(c.dayTotals.map((d) => d.price), [228, 95.5]);

// blank weeks counts as one week; empty or junk input never produces NaN
c = calc({ people: 2, mealsPerDay: 3, weeks: '', days: [day('a', 1, 1, [10])], rate: 10 });
assert.strictEqual(c.serviceDays, 1);
c = calc({ people: 0, mealsPerDay: '', weeks: null, days: null, extras: null });
assert.ok(Object.values(c.views).every((v) => v === 0));
assert.strictEqual(c.total, 0);

// tax on every line
c = calc({ ...base, taxOn: { service: true, groceries: true, extras: true }, taxPct: 10 });
assert.strictEqual(c.tax, 342);
assert.strictEqual(c.total, 3762);

// ---------- coverage ----------
const cov = (q) => calc(q).dayTotals[0].coverage;
const d = (meal, name, extra) => Object.assign({ id: name, meal, name, groceries: 10 }, extra);
const four = { people: 4, mealsPerDay: 2, weeks: 1, rate: 50 };

// two meals, default portions (one per person): covered
let v = cov({ ...four, days: [{ id: 'a', dishes: [d('Breakfast', 'Okayu'), d('Breakfast', 'Miso soup'), d('Dinner', 'Short rib')] }] });
assert.deepStrictEqual([v.ok, v.planned, v.needed, v.issues], [true, 2, 2, []]);

// one meal planned of two; a dish with no meal label
v = cov({ ...four, days: [{ id: 'a', dishes: [d('Dinner', 'Short rib'), d('', 'Pickles')] }] });
assert.deepStrictEqual(v.issues, ['1 of 2 meals planned', '1 dish not assigned to a meal']);

// too few portions at a meal
v = cov({ ...four, mealsPerDay: 1, days: [{ id: 'a', dishes: [d('Dinner', 'Short rib', { portions: 3 })] }] });
assert.deepStrictEqual(v.issues, ['Dinner: 3 portions for 4 people']);

// dietary groups: 1 vegetarian of 4
const veg = { ...four, mealsPerDay: 1, groups: [{ id: 'v', name: 'Vegetarian', count: 1 }] };
v = cov({ ...veg, days: [{ id: 'a', dishes: [d('Dinner', 'Short rib')] }] });
assert.deepStrictEqual(v.issues, ['Dinner: nothing marked safe for Vegetarian']);
// a safe dish for everyone covers it
v = cov({ ...veg, days: [{ id: 'a', dishes: [d('Dinner', 'Tofu', { safe: ['v'] })] }] });
assert.strictEqual(v.ok, true);
// meat for 3 plus a vegetarian plate for 1 covers all 4
v = cov({ ...veg, days: [{ id: 'a', dishes: [d('Dinner', 'Short rib', { portions: 3 }), d('Dinner', 'Tofu', { portions: 1, safe: ['v'] })] }] });
assert.strictEqual(v.ok, true);
// 2 vegetarians but one safe portion
v = cov({ ...veg, groups: [{ id: 'v', name: 'Vegetarian', count: 2 }], days: [{ id: 'a', dishes: [d('Dinner', 'Short rib'), d('Dinner', 'Tofu', { portions: 1, safe: ['v'] })] }] });
assert.deepStrictEqual(v.issues, ['Dinner: 1 safe portion for 2 Vegetarian']);
// each group has enough safe portions on its own, but they share one dish that cannot feed both
v = cov({ people: 2, mealsPerDay: 1, weeks: 1, groups: [{ id: 'v', name: 'Vegan', count: 1 }, { id: 'g', name: 'Gluten-free', count: 1 }],
  days: [{ id: 'a', dishes: [d('Dinner', 'Rice bowl', { portions: 1, safe: ['v', 'g'] })] }] });
assert.deepStrictEqual(v.issues, ['Dinner: 1 portion for 2 people']);
// meals chosen for the job: the count comes from the list, and a missing meal is named
let cc = calc({ people: 4, meals: ['Breakfast', 'Lunch', 'Dinner'], weeks: 1, rate: 50,
  days: [{ id: 'a', dishes: [d('Breakfast', 'Okayu'), d('dinner', 'Short rib'), d('Brunch', 'Tamago')] }] });
assert.deepStrictEqual([cc.mealsPerDay, cc.servings], [3, 12]);
assert.deepStrictEqual(cc.dayTotals[0].coverage.issues, ['No Lunch planned', '1 dish not assigned to a meal']);
cc = calc({ people: 4, meals: ['Dinner'], weeks: 1, days: [{ id: 'a', dishes: [d('Dinner', 'Short rib')] }] });
assert.strictEqual(cc.dayTotals[0].coverage.ok, true);
// the per-meal tally the day card shows: portions on the menu against people to feed
cc = calc({ people: 7, meals: ['Breakfast', 'Snack'], weeks: 1,
  days: [{ id: 'a', dishes: [d('Breakfast', 'A', { portions: 4 }), d('Breakfast', 'B', { portions: 4 }), d('Snack', 'C', { portions: 5 })] }] });
assert.deepStrictEqual(cc.dayTotals[0].coverage.meals, [
  { label: 'Breakfast', dishes: 2, portions: 8, people: 7, ok: true },
  { label: 'Snack', dishes: 1, portions: 5, people: 7, ok: false },
]);
assert.deepStrictEqual(cc.dayTotals[0].coverage.issues, ['Snack: 5 portions for 7 people']);

// groups larger than the headcount are reported; a day with no dishes is neither ok nor an issue
cc = calc({ ...veg, people: 1, groups: [{ id: 'v', name: 'Vegetarian', count: 3 }], days: [{ id: 'a', dishes: [] }] });
assert.strictEqual(cc.diet.over, true);
assert.deepStrictEqual([cc.dayTotals[0].coverage.empty, cc.dayTotals[0].coverage.issues], [true, []]);
// coverage never changes a price
assert.strictEqual(calc({ ...veg, days: [{ id: 'a', prep: 1, cook: 1, dishes: [d('Dinner', 'Short rib')] }] }).total, 110);

// ---------- schedule ----------
const twoDays = [day('a', 1, 1, [20]), day('b', 2, 2, [40])];
// X days: two built days rotate over 5 cooking days (a, b, a, b, a)
let sc = calc({ people: 2, meals: ['Dinner'], rate: 10, days: twoDays, schedule: { mode: 'days', count: 5 } });
assert.deepStrictEqual([sc.serviceDays, sc.servings, sc.dayTotals.map((x) => x.uses), sc.groceries, sc.hours, sc.weeks, sc.views.week], [5, 10, [3, 2], 140, 14, 0, 0]);
// fewer cooking days than built days: the extra day is never served
sc = calc({ people: 2, meals: ['Dinner'], days: twoDays, schedule: { mode: 'days', count: 1 } });
assert.deepStrictEqual([sc.dayTotals.map((x) => x.uses), sc.unserved, sc.groceries], [[1, 0], 1, 20]);
// N weeks on chosen weekdays: Mon + Thu for 3 weeks = 6 cooking days
sc = calc({ people: 2, meals: ['Dinner'], rate: 10, days: twoDays, schedule: { mode: 'weeks', weeks: 3, weekdays: [0, 3] } });
assert.deepStrictEqual([sc.serviceDays, sc.daysPerWeek, sc.dayTotals.map((x) => x.uses), sc.groceries, sc.views.week], [6, 2, [3, 3], 180, cents(sc.subtotal / 3)]);
// actual spend for one week in weeks mode compares with a third of the groceries
sc = calc({ people: 2, meals: ['Dinner'], days: twoDays, schedule: { mode: 'weeks', weeks: 3, weekdays: [0, 3] }, actuals: [{ id: 'x', amount: 66, covers: 'week:1' }] });
assert.deepStrictEqual([sc.actual.estimate, sc.actual.ratio], [60, 1.1]);

// ---------- dates ----------
const { suggestEnd, dateNotes } = require('./calc.js');
const dq = (schedule, start, end) => { const q = { people: 2, meals: ['Dinner'], days: [day('a', 1, 1, [10]), day('b', 1, 1, [10])], schedule, start, end }; return [q, calc(q)]; };
// 10 consecutive days from Tue Dec 8 2026 end on Thu Dec 17
let [dq1, dc1] = dq({ mode: 'days', count: 10 }, '2026-12-08');
assert.strictEqual(suggestEnd(dq1, dc1), '2026-12-17');
// 3 weeks of Mon + Thu from Mon Dec 7: the sixth serving day is Thu Dec 24
[dq1, dc1] = dq({ mode: 'weeks', weeks: 3, weekdays: [0, 3] }, '2026-12-07');
assert.strictEqual(suggestEnd(dq1, dc1), '2026-12-24');
assert.deepStrictEqual(dateNotes({ ...dq1, end: '2026-12-24' }, dc1), []);
// starting on a Tuesday: suggestion still lands on the sixth serving day, and the start is flagged
[dq1, dc1] = dq({ mode: 'weeks', weeks: 3, weekdays: [0, 3] }, '2026-12-08');
assert.strictEqual(suggestEnd(dq1, dc1), '2026-12-28');
assert.deepStrictEqual(dateNotes(dq1, dc1), ['Dec 8 is a Tuesday, but you serve on Mon, Thu.']);
// a hand-typed end that is too short, too long, or before the start
[dq1, dc1] = dq({ mode: 'days', count: 10 }, '2026-12-08', '2026-12-13');
assert.deepStrictEqual(dateNotes(dq1, dc1), ['Dec 8 – Dec 13 only has room for 6 days, but the plan has 10 cooking days.']);
[dq1, dc1] = dq({ mode: 'days', count: 10 }, '2026-12-08', '2026-12-21');
assert.deepStrictEqual(dateNotes(dq1, dc1), ['Dec 8 – Dec 21 covers 14 days and the plan has 10 cooking days. Fine if some days are off.']);
[dq1, dc1] = dq({ mode: 'days', count: 10 }, '2026-12-08', '2026-12-01');
assert.deepStrictEqual(dateNotes(dq1, dc1), ['The end date is before the start date.']);
// weeks mode: an end date on a non-serving weekday
[dq1, dc1] = dq({ mode: 'weeks', weeks: 3, weekdays: [0, 3] }, '2026-12-07', '2026-12-26');
assert.deepStrictEqual(dateNotes(dq1, dc1), ['Dec 26 is a Saturday, which isn\'t one of your serving days.']);
// a one-day job needs no end date
[dq1, dc1] = dq({ mode: 'days', count: 1 }, '2026-12-08');
assert.strictEqual(suggestEnd(dq1, dc1), '');

// ---------- seasonal selection ----------
const sday = (id, seasonal, extra) => Object.assign({ id, prep: 2, cook: 4, dishes: [{ id: id + 'x', meal: 'Dinner', name: 'Ignored dish', groceries: 999 }], seasonal }, extra);
const sq = (days, extra) => calc(Object.assign({ menuMode: 'seasonal', people: 4, meals: ['Breakfast', 'Dinner'], rate: 50, markupPct: 0,
  groups: [{ id: 'v', name: 'Vegetarian', count: 1 }], days, schedule: { mode: 'days', count: 2 } }, extra));
// groceries come from the day's amount, never the dishes; hours are shared
let ss = sq([sday('a', { groceries: 120, note: 'Root veg', portions: '', safe: {} }), sday('b', { groceries: 80, portions: '', safe: {} })]);
assert.deepStrictEqual([ss.groceries, ss.hours, ss.total], [200, 12, 800]);
assert.deepStrictEqual(ss.dayTotals.map((d) => d.coverage.ok), [true, true]);
assert.deepStrictEqual(ss.dayTotals[0].coverage.meals.map((m) => [m.label, m.portions]), [['Breakfast', 4], ['Dinner', 4]]);
// typed portions below headcount, and too few vegetarian portions
ss = sq([sday('a', { groceries: 120, portions: 3, safe: { v: 0 } })], { schedule: { mode: 'days', count: 1 } });
assert.deepStrictEqual(ss.dayTotals[0].coverage.issues, ['3 portions a meal for 4 people', 'nothing planned for Vegetarian']);
// headcount rises after numbers were typed: the check catches it
ss = sq([sday('a', { groceries: 120, portions: 4, safe: { v: 1 } })], { people: 6, groups: [{ id: 'v', name: 'Vegetarian', count: 2 }], schedule: { mode: 'days', count: 1 } });
assert.deepStrictEqual(ss.dayTotals[0].coverage.issues, ['4 portions a meal for 6 people', '1 safe portion a meal for 2 Vegetarian']);
// a day with nothing entered is neither ok nor flagged; a day with hours but no groceries is flagged
ss = sq([sday('a', { groceries: 0, portions: '', safe: {} }, { prep: 0, cook: 0 }), sday('b', { groceries: 0, portions: '', safe: {} })]);
assert.deepStrictEqual([ss.dayTotals[0].coverage.empty, ss.dayTotals[0].coverage.issues, ss.dayTotals[1].coverage.issues], [true, [], ['no grocery amount yet']]);
// switching back to detailed uses the dishes again
assert.strictEqual(calc({ people: 4, meals: ['Dinner'], days: [sday('a', { groceries: 120 })], schedule: { mode: 'days', count: 1 } }).groceries, 999);

// ---------- markup on chosen lines ----------
const mk = (markupOn) => calc({ people: 2, meals: ['Dinner'], rate: 50, markupPct: 10, markupOn, extras: [{ amount: 100 }],
  days: [{ id: 'a', prep: 2, cook: 2, dishes: [{ id: 'x', meal: 'Dinner', name: 'A', groceries: 300 }] }], schedule: { mode: 'days', count: 1 } });
// labor $200, groceries $300, misc $100
let m = mk({ groceries: true });
assert.deepStrictEqual([m.markup, m.markupParts, m.service, m.groceries, m.total], [30, { labor: 0, groceries: 30, extras: 0, rounding: 0 }, 230, 300, 630]);
assert.strictEqual(m.dayTotals[0].price, 530); // 300 x 1.1 + 200
m = mk({ labor: true, groceries: true, extras: true });
assert.deepStrictEqual([m.markup, m.service, m.total], [60, 260, 660]);
m = mk({});
assert.deepStrictEqual([m.markup, m.total], [0, 600]);
// billing actual groceries re-applies the grocery markup to the actual amount
const { reprice } = require('./calc.js');
const r = reprice(mk({ groceries: true }), 400);
assert.deepStrictEqual([r.groceries, r.markup, r.service, r.total], [400, 40, 240, 740]);
// shopping items under a menu day count every time that day is served
assert.strictEqual(calc({ people: 1, days: [{ id: 'a', dishes: [] }], schedule: { mode: 'days', count: 3 },
  shop: [{ est: 10, dayId: 'a' }, { est: 5 }] }).shopEstimate, 35);

// ---------- round up to $5 ----------
const rq = (extra) => calc(Object.assign({ people: 3, meals: ['Lunch', 'Dinner'], rate: 47, markupPct: 10, markupOn: { groceries: true },
  days: [{ id: 'a', prep: 1, cook: 2, dishes: [{ id: 'x', meal: 'Dinner', name: 'A', groceries: 83 }] }], schedule: { mode: 'days', count: 4 } }, extra));
let base5 = rq({});
// labor 4 days x 3 h x $47 = 564; groceries 332, markup 33.2 -> subtotal 929.20, per meal 929.2/24 = 38.72
assert.deepStrictEqual([base5.subtotal, base5.views.meal], [929.2, 38.72]);
let r5 = rq({ roundUp5: true, headline: 'meal' });
assert.deepStrictEqual([r5.views.meal, r5.subtotal, r5.markupParts.rounding, r5.markup], [40, 960, 30.8, 64]);
r5 = rq({ roundUp5: true, headline: 'person' }); // 929.2 / 3 = 309.73 -> 310
assert.deepStrictEqual([r5.views.person, r5.subtotal], [310, 930]);
r5 = rq({ roundUp5: true, headline: 'day' }); // 232.30 -> 235
assert.strictEqual(r5.views.day, 235);
r5 = rq({ roundUp5: true, headline: 'total' }); // no tax: 929.20 -> 930
assert.deepStrictEqual([r5.total, r5.markupParts.rounding], [930, 0.8]);
// with tax on the service fee, the amount due lands on a multiple of $5
r5 = rq({ roundUp5: true, headline: 'total', taxPct: 9.5, taxOn: { service: true } });
assert.ok((r5.total % 5 === 0 && !r5.roundedBeforeTax) || (r5.roundedBeforeTax && r5.subtotal % 5 === 0), 'total ' + r5.total + ' subtotal ' + r5.subtotal);
// sweep many tax rates: always either an exact $5 amount due, or an exact $5 price before tax
for (let t = 0; t <= 12; t += 0.25) {
  const z = rq({ roundUp5: true, headline: 'total', taxPct: t, taxOn: { service: true, groceries: true } });
  assert.ok(Math.round(z.total * 100) % 500 === 0 || (z.roundedBeforeTax && Math.round(z.subtotal * 100) % 500 === 0), 'tax ' + t + ': ' + z.total);
}
// a job counted in days with "per week" chosen rounds the total instead
r5 = rq({ roundUp5: true, headline: 'week' });
assert.strictEqual(r5.total, 930);
// already a multiple of $5: nothing added
r5 = calc({ people: 1, meals: ['Dinner'], rate: 50, days: [{ id: 'a', prep: 1, cook: 1, dishes: [] }], schedule: { mode: 'days', count: 1 }, roundUp5: true });
assert.deepStrictEqual([r5.total, r5.markupParts.rounding], [100, 0]);

// ---------- round down / to nearest ----------
let rd = rq({ round5: 'down', headline: 'meal' }); // 38.72 -> 35 a meal, x24
assert.deepStrictEqual([rd.views.meal, rd.subtotal, rd.markupParts.rounding], [35, 840, -89.2]);
rd = rq({ round5: 'nearest', headline: 'meal' }); // 38.72 -> 40
assert.strictEqual(rd.views.meal, 40);
rd = rq({ round5: 'nearest', headline: 'person' }); // 309.73 -> 310
assert.strictEqual(rd.views.person, 310);
rd = rq({ round5: 'down', headline: 'total' }); // 929.20 -> 925
assert.deepStrictEqual([rd.total, rd.markupParts.rounding], [925, -4.2]);
rd = rq({ round5: 'nearest', headline: 'day' }); // 232.30 -> 230
assert.strictEqual(rd.views.day, 230);
for (const mode of ['down', 'nearest']) for (let t = 0; t <= 12; t += 0.5) {
  const z = rq({ round5: mode, headline: 'total', taxPct: t, taxOn: { service: true } });
  assert.ok(Math.round(z.total * 100) % 500 === 0 || (z.roundedBeforeTax && Math.round(z.subtotal * 100) % 500 === 0), mode + ' tax ' + t + ': ' + z.total);
}
// older quotes that saved roundUp5 still round up
assert.strictEqual(rq({ roundUp5: true, headline: 'meal' }).views.meal, 40);
// rounding a price under $5 down to $0 is skipped
assert.strictEqual(calc({ people: 10, meals: ['Dinner'], rate: 10, days: [{ id: 'a', prep: 1, cook: 1, dishes: [] }], schedule: { mode: 'days', count: 1 }, round5: 'down', headline: 'meal' }).views.meal, 2);

console.log('calc: all assertions passed');

{ // keep the quoted grocery markup when billing actual spend
  const W = require('./calc.js');
  const c = { markupOn: { groceries: true }, markupPct: 20, markupParts: { labor: 0, groceries: 800, extras: 0, rounding: 0 }, labor: 5300, extras: 0, taxOn: {}, taxPct: 0 };
  const keep = W.reprice(c, 2750, true), on = W.reprice(c, 2750);
  console.assert(keep.total === 8850 && on.total === 8600, 'keep/actual', keep.total, on.total);
  console.log('keep markup:', keep.total, 'markup on actual:', on.total);
}

{ // two receipts for the whole job share one estimate
  const W = require('./calc.js');
  const q = { people: 2, meals: ['Dinner'], schedule: { mode: 'days', count: 1, weekdays: [] }, days: [{ id: 'd', label: 'Day 1', prep: 1, cook: 1, dishes: [{ id: 'x', meal: 'Dinner', name: 'A', groceries: 700, safe: [] }] }], rate: 100, markupPct: 0, extras: [], taxOn: {}, groups: [],
    actuals: [{ id: 'a', amount: 200, covers: 'job' }, { id: 'b', amount: 750, covers: 'job' }] };
  const c = W.calc(q);
  console.assert(c.actual.estimate === 700 && c.actual.total === 950, 'shared estimate', c.actual.estimate, c.actual.total);
  console.assert(Math.abs(c.actual.lines[0].estimate + c.actual.lines[1].estimate - 700) < 0.02, 'shares add up');
  console.log('two receipts:', c.actual.total, 'of', c.actual.estimate, 'ratio', c.actual.ratio.toFixed(3));
}
