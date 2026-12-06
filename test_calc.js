const assert = require('assert');
const { calc } = require('./calc.js');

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

console.log('calc: all assertions passed');
