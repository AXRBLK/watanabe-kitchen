/* Pricing logic for the quote builder. Pure functions, no DOM.
 *
 * Rules (agreed with Alex, Dec 2026):
 *  - The menu is built day by day. Each cooking day has its dishes and its
 *    own prep and cooking hours.
 *  - Each dish carries a grocery cost for the whole dish. Portion size is a
 *    label and the portion count defaults to one per person; neither changes
 *    the math, but the cost per portion is reported back as a sanity check.
 *  - A day's groceries are the sum of its dishes.
 *  - "weeks" repeats the built days: 5 days x 2 weeks = 10 service days.
 *  - One hourly rate covers prep and cooking hours.
 *  - Markup is "on cost": service fee = labor x (1 + markup%).
 *  - Markup applies to labor only. Groceries, materials and rentals pass
 *    through to the client at cost.
 *  - Materials and rentals are whole-job amounts.
 *  - Tax is optional (default 0%) and applies only to the lines ticked.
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
    const weeks = num(q.weeks) || 1;
    const days = Array.isArray(q.days) ? q.days : [];
    const daysPerWeek = days.length;
    const serviceDays = daysPerWeek * weeks;
    const servings = people * mealsPerDay * serviceDays;

    const rate = num(q.rate);
    const markupPct = num(q.markupPct);
    const k = 1 + markupPct / 100;

    // One entry per built day (a single occurrence, before repeating for weeks).
    const dayTotals = days.map((d) => {
      const dishes = (Array.isArray(d.dishes) ? d.dishes : []).map((x) => {
        const g = num(x.groceries);
        const portions = num(x.portions) || people;
        return { id: x.id, groceries: cents(g), portions, perPortion: portions > 0 ? cents(g / portions) : 0 };
      });
      const groceries = cents(dishes.reduce((s, x) => s + x.groceries, 0));
      const prep = num(d.prep);
      const cook = num(d.cook);
      const hours = prep + cook;
      return { id: d.id, label: d.label || '', dishes, groceries, prep, cook, hours, price: cents(groceries + hours * rate * k) };
    });

    const prepHours = cents(dayTotals.reduce((s, d) => s + d.prep, 0) * weeks);
    const cookHours = cents(dayTotals.reduce((s, d) => s + d.cook, 0) * weeks);
    const hours = cents(prepHours + cookHours);
    const groceries = cents(dayTotals.reduce((s, d) => s + d.groceries, 0) * weeks);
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

    return {
      people, mealsPerDay, daysPerWeek, weeks, serviceDays, servings,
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
      dayTotals,
    };
  }

  const api = { calc, cents };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.WKCalc = api;
})(typeof self !== 'undefined' ? self : this);
