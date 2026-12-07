/* Pricing logic for the quote builder. Pure functions, no DOM.
 *
 * Rules (agreed with Alex, Dec 2026):
 *  - The menu is built day by day. Each cooking day has its dishes and its
 *    own prep and cooking hours.
 *  - Each dish carries a grocery cost for the whole dish. Portion size is a
 *    label and the portion count defaults to one per person; neither changes
 *    the math, but the cost per portion is reported back as a sanity check.
 *  - A day's groceries are the sum of its dishes.
 *  - Coverage check (warnings only, never changes a price). Each dish is
 *    assigned to one of the meals chosen for the job (Breakfast, Dinner...);
 *    dishes sharing a meal on a day are eaten together. The number of meals
 *    chosen is "meals per person per day". A day is covered when every chosen
 *    meal has a dish and, at every meal, each person can get at least one
 *    portion of a dish they can eat.
 *  - Dietary groups are non-overlapping subsets of the headcount; everyone
 *    else has no restrictions and can eat any dish. A dish lists the groups
 *    it is safe for; people in a group can only be fed from those dishes.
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

  const plural = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');

  /* Named groups with at least one person, plus how many people have no restrictions. */
  function dietGroups(q, people) {
    const groups = (Array.isArray(q.groups) ? q.groups : [])
      .map((g) => ({ id: g.id, name: (g.name || '').trim() || 'Unnamed group', count: Math.floor(num(g.count)) }))
      .filter((g) => g.count > 0);
    const restricted = groups.reduce((s, g) => s + g.count, 0);
    return { groups, restricted, open: Math.max(0, people - restricted), over: restricted > people };
  }

  /* mealList: the meals chosen for the job, or null for quotes that only carry a count. */
  function coverage(day, people, mealsPerDay, diet, mealList) {
    const dishes = (Array.isArray(day.dishes) ? day.dishes : []).filter((x) => (x.name || '').trim());
    const meals = new Map();
    const known = mealList ? mealList.map((m) => m.toLowerCase()) : null;
    let unassigned = 0;
    dishes.forEach((x) => {
      const label = (x.meal || '').trim();
      if (!label || (known && known.indexOf(label.toLowerCase()) < 0)) { unassigned += 1; return; }
      const key = label.toLowerCase();
      if (!meals.has(key)) meals.set(key, { label, dishes: [] });
      meals.get(key).dishes.push({ portions: num(x.portions) || people, safe: Array.isArray(x.safe) ? x.safe : [] });
    });

    const issues = [];
    const tally = [];
    // Everyone to feed at a meal: each dietary group, then the people with no restrictions (id null).
    const eaters = diet.groups.concat(diet.open > 0 ? [{ id: null, count: diet.open }] : []);
    meals.forEach((m) => {
      const before = issues.length;
      const row = { label: m.label, dishes: m.dishes.length, portions: m.dishes.reduce((s, d) => s + d.portions, 0), people, ok: true };
      tally.push(row);
      const done = () => { row.ok = issues.length === before; };
      let flagged = false;
      diet.groups.forEach((g) => {
        const have = m.dishes.reduce((s, d) => s + (d.safe.indexOf(g.id) >= 0 ? d.portions : 0), 0);
        if (have >= g.count) return;
        flagged = true;
        issues.push(have === 0
          ? `${m.label}: nothing marked safe for ${g.name}`
          : `${m.label}: ${plural(have, 'safe portion')} for ${g.count} ${g.name}`);
      });
      if (flagged || eaters.length > 12) return done();
      // Can every person get a portion they can eat? True when no set of groups
      // needs more portions than the dishes open to that set can supply.
      for (let mask = 1; mask < 1 << eaters.length; mask++) {
        const set = eaters.filter((_, i) => mask & (1 << i));
        const need = set.reduce((s, g) => s + g.count, 0);
        const supply = m.dishes.reduce((s, d) => s + (set.some((g) => g.id === null || d.safe.indexOf(g.id) >= 0) ? d.portions : 0), 0);
        if (need > supply) {
          const total = m.dishes.reduce((s, d) => s + d.portions, 0);
          issues.push(total < people
            ? `${m.label}: ${plural(total, 'portion')} for ${plural(people, 'person').replace('persons', 'people')}`
            : `${m.label}: not enough portions to go round once dietary needs are met`);
          break;
        }
      }
      done();
    });
    if (dishes.length && mealList) mealList.forEach((m) => { if (!meals.has(m.toLowerCase())) issues.push(`No ${m} planned`); });
    else if (dishes.length && meals.size < mealsPerDay) issues.push(`${meals.size} of ${plural(mealsPerDay, 'meal')} planned`);
    if (unassigned) issues.push(`${plural(unassigned, 'dish').replace('dishs', 'dishes')} not assigned to a meal`);
    return { planned: meals.size, needed: mealsPerDay, unassigned, issues, meals: tally, empty: dishes.length === 0, ok: dishes.length > 0 && issues.length === 0 };
  }

  function calc(q) {
    const people = num(q.people);
    const mealList = Array.isArray(q.meals) ? q.meals.map((m) => String(m || '').trim()).filter(Boolean) : null;
    const mealsPerDay = mealList ? mealList.length : num(q.mealsPerDay);
    const weeks = num(q.weeks) || 1;
    const days = Array.isArray(q.days) ? q.days : [];
    const daysPerWeek = days.length;
    const serviceDays = daysPerWeek * weeks;
    const servings = people * mealsPerDay * serviceDays;

    const rate = num(q.rate);
    const markupPct = num(q.markupPct);
    const k = 1 + markupPct / 100;
    const diet = dietGroups(q, people);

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
      return { id: d.id, label: d.label || '', dishes, groceries, prep, cook, hours, price: cents(groceries + hours * rate * k), coverage: coverage(d, people, mealsPerDay, diet, mealList) };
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
      diet,
    };
  }

  const api = { calc, cents };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.WKCalc = api;
})(typeof self !== 'undefined' ? self : this);
