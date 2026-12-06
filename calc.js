/* Pricing logic for the quote builder. Pure functions, no DOM.
 *
 * Rules (agreed with Alex, Dec 2026):
 *  - One hourly rate covers prep and cooking hours.
 *  - Markup is "on cost": service fee = labor x (1 + markup%).
 *  - Markup applies to labor only. Groceries, materials and rentals pass
 *    through to the client at cost.
 *  - Tax is optional (default 0%) and applies only to the lines ticked.
 *  - Grocery cost and hours are entered per quote, or per dish when
 *    "detail" is on. "costScope" says what the entered numbers cover:
 *    one service day, one week, or the whole engagement.
 *  - Materials and rentals are always whole-engagement amounts.
 *  - Per meal / per person / per day / per week views divide the pre-tax
 *    subtotal.
 */
(function (root) {
  const num = (v) => {
    const n = typeof v === 'number' ? v : parseFloat(v);
    return Number.isFinite(n) && n > 0 ? n : 0;
  };
  const cents = (v) => Math.round((v + Number.EPSILON) * 100) / 100;

  function calc(q) {
    const people = num(q.people);
    const mealsPerDay = num(q.mealsPerDay);
    const daysPerWeek = num(q.daysPerWeek);
    const weeks = num(q.weeks);
    const serviceDays = daysPerWeek * weeks;
    const servings = people * mealsPerDay * serviceDays;

    const mult =
      q.costScope === 'day' ? serviceDays : q.costScope === 'week' ? weeks : 1;

    const rate = num(q.rate);
    const markupPct = num(q.markupPct);
    const items = Array.isArray(q.items) ? q.items : [];

    let baseGroceries, basePrep, baseCook;
    if (q.detail) {
      baseGroceries = items.reduce((s, i) => s + num(i.groceries), 0);
      basePrep = items.reduce((s, i) => s + num(i.prep), 0);
      baseCook = items.reduce((s, i) => s + num(i.cook), 0);
    } else {
      baseGroceries = num(q.groceries);
      basePrep = num(q.prepHours);
      baseCook = num(q.cookHours);
    }

    const prepHours = basePrep * mult;
    const cookHours = baseCook * mult;
    const hours = prepHours + cookHours;
    const groceries = cents(baseGroceries * mult);
    const labor = cents(hours * rate);
    const markup = cents((labor * markupPct) / 100);
    const service = cents(labor + markup);
    const extras = cents(
      (Array.isArray(q.extras) ? q.extras : []).reduce((s, x) => s + num(x.amount), 0)
    );
    const subtotal = cents(service + groceries + extras);

    const taxPct = num(q.taxPct);
    const on = q.taxOn || {};
    const taxable =
      (on.service ? service : 0) + (on.groceries ? groceries : 0) + (on.extras ? extras : 0);
    const tax = cents((taxable * taxPct) / 100);
    const total = cents(subtotal + tax);

    const div = (a, b) => (b > 0 ? cents(a / b) : 0);

    // A la carte: each dish priced on its own (only meaningful with detail on).
    const itemPrices = items.map((i) => {
      const g = num(i.groceries) * mult;
      const h = (num(i.prep) + num(i.cook)) * mult;
      return {
        id: i.id,
        name: i.name || '',
        price: q.detail ? cents(g + h * rate * (1 + markupPct / 100)) : 0,
      };
    });

    return {
      people, mealsPerDay, daysPerWeek, weeks, serviceDays, servings, mult,
      prepHours, cookHours, hours, rate, markupPct,
      groceries, labor, markup, service, extras, subtotal,
      taxPct, taxable: cents(taxable), tax, total,
      views: {
        total: subtotal,
        week: div(subtotal, weeks),
        day: div(subtotal, serviceDays),
        person: div(subtotal, people),
        meal: div(subtotal, servings),
      },
      effectiveHourly: div(service, hours),
      itemPrices,
    };
  }

  const api = { calc, cents };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.WKCalc = api;
})(typeof self !== 'undefined' ? self : this);
