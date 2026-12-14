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
 *  - Menu style. "Detailed menu": groceries add up from the dishes, and
 *    coverage is checked meal by meal from the dishes. "Seasonal selection":
 *    each day has one grocery amount, a portions-per-meal count (blank = one
 *    per person) and a safe-portions count per dietary group (blank = the
 *    group's size); every meal is assumed to get that many portions. Each mode
 *    keeps its own entries; prep and cooking hours are shared.
 *  - Dietary groups are non-overlapping subsets of the headcount; everyone
 *    else has no restrictions and can eat any dish. A dish lists the groups
 *    it is safe for; people in a group can only be fed from those dishes.
 *  - The shopping list is a planning aid: its total is reported next to the
 *    dish estimates but never changes a price.
 *  - Actual grocery spend is entered as amounts, each covering the whole
 *    job, one week, or one cooking day. Each amount is compared with the
 *    estimate for what it covers, so a part-finished job is judged only on
 *    the part that has been bought. Actuals change the price only if she
 *    chooses to bill them (see reprice).
 *  - Schedule. "Repeat for X days": the job has X cooking days. "Repeat for
 *    N weeks" on chosen weekdays: N x weekdays cooking days. The built menu
 *    days rotate through the cooking days in order (Day 1, Day 2, Day 1...),
 *    and each is priced every time it is served. Quotes with no schedule
 *    repeat every built day once a week for q.weeks weeks.
 *  - One hourly rate covers prep and cooking hours.
 *  - Markup is "on cost": service fee = labor x (1 + markup%).
 *  - Markup applies to the lines she ticks (q.markupOn: labor, groceries,
 *    extras). Quotes saved before this existed mark up labor only. All markup
 *    is folded into the service fee, so groceries and materials & misc. are
 *    still shown to the client at cost.
 *  - Materials & misc. are whole-job amounts.
 *  - Rounding (q.round5: 'up' | 'down' | 'nearest'; older quotes: roundUp5):
 *    the price the quote leads with (q.headline) moves to a multiple of $5
 *    and the difference is added to (or, rounding down, taken off) the
 *    markup. Per-unit prices are before tax; "total" is the amount due,
 *    including tax.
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
    if (known) tally.sort((a, b) => known.indexOf(a.label.toLowerCase()) - known.indexOf(b.label.toLowerCase()));
    return { planned: meals.size, needed: mealsPerDay, unassigned, issues, meals: tally, empty: dishes.length === 0, ok: dishes.length > 0 && issues.length === 0 };
  }

  /* Seasonal days: the planned portions per meal, checked against people and dietary groups. */
  function seasonalCoverage(d, people, mealList, mealsPerDay, diet) {
    const s = d.seasonal || {};
    const empty = !(num(s.groceries) || String(s.note || '').trim() || num(d.prep) || num(d.cook));
    const portions = num(s.portions) || people;
    const issues = [];
    if (!empty) {
      if (portions < people) issues.push(`${plural(portions, 'portion')} a meal for ${plural(people, 'person').replace('persons', 'people')}`);
      diet.groups.forEach((g) => {
        const v = s.safe ? s.safe[g.id] : undefined;
        const safe = v === undefined || v === '' || v === null ? g.count : num(v);
        if (safe < g.count) issues.push(safe === 0 ? `nothing planned for ${g.name}` : `${plural(safe, 'safe portion')} a meal for ${g.count} ${g.name}`);
      });
      if (!num(s.groceries)) issues.push('no grocery amount yet');
    }
    const labels = mealList || Array.from({ length: mealsPerDay }, (_, i) => 'Meal ' + (i + 1));
    const ok = !empty && issues.length === 0;
    return { planned: labels.length, needed: mealsPerDay, unassigned: 0, issues, empty, ok,
      meals: empty ? [] : labels.map((label) => ({ label, dishes: 0, portions, people, ok: portions >= people })) };
  }

  function calc(q) {
    const seasonal = q.menuMode === 'seasonal';
    const people = num(q.people);
    const mealList = Array.isArray(q.meals) ? q.meals.map((m) => String(m || '').trim()).filter(Boolean) : null;
    const mealsPerDay = mealList ? mealList.length : num(q.mealsPerDay);
    const days = Array.isArray(q.days) ? q.days : [];
    const built = days.length;
    const s = q.schedule || { mode: 'weeks', weeks: q.weeks, weekdays: days.map((_, i) => i) };
    const mode = s.mode === 'weeks' ? 'weeks' : 'days';
    const weeks = mode === 'weeks' ? Math.floor(num(s.weeks)) || 1 : 0;
    const daysPerWeek = mode === 'weeks' ? (Array.isArray(s.weekdays) ? s.weekdays.length : 0) : 0;
    const serviceDays = mode === 'weeks' ? weeks * daysPerWeek : Math.floor(num(s.count));
    const servings = people * mealsPerDay * serviceDays;
    // How many times each built day is served when they rotate through the cooking days.
    const uses = days.map((_, i) => (built ? Math.floor(serviceDays / built) + (i < serviceDays % built ? 1 : 0) : 0));

    const rate = num(q.rate);
    const markupPct = num(q.markupPct);
    const mOn = q.markupOn || { labor: true };
    const kL = 1 + (mOn.labor ? markupPct / 100 : 0);
    const kG = 1 + (mOn.groceries ? markupPct / 100 : 0);
    const diet = dietGroups(q, people);

    // One entry per built day: a single occurrence, plus how often it is served.
    const dayTotals = days.map((d, di) => {
      const dishes = (Array.isArray(d.dishes) ? d.dishes : []).map((x) => {
        const g = num(x.groceries);
        const portions = num(x.portions) || people;
        return { id: x.id, groceries: cents(g), portions, perPortion: portions > 0 ? cents(g / portions) : 0 };
      });
      const groceries = seasonal ? cents(num((d.seasonal || {}).groceries)) : cents(dishes.reduce((s, x) => s + x.groceries, 0));
      const prep = num(d.prep);
      const cook = num(d.cook);
      const hours = prep + cook;
      const cover = seasonal ? seasonalCoverage(d, people, mealList, mealsPerDay, diet) : coverage(d, people, mealsPerDay, diet, mealList);
      return { id: d.id, label: d.label || '', uses: uses[di], dishes: seasonal ? [] : dishes, groceries, prep, cook, hours, price: cents(groceries * kG + hours * rate * kL), coverage: cover };
    });

    const prepHours = cents(dayTotals.reduce((t, d) => t + d.prep * d.uses, 0));
    const cookHours = cents(dayTotals.reduce((t, d) => t + d.cook * d.uses, 0));
    const hours = cents(prepHours + cookHours);
    const groceries = cents(dayTotals.reduce((t, d) => t + d.groceries * d.uses, 0));
    const labor = cents(hours * rate);
    // Containers: if the chef brings them, a per-meal charge joins the materials & misc. lines.
    const containerFee = num(q.containerFee);
    const containerLine = q.containers === 'chef' && containerFee > 0 && servings > 0
      ? { id: 'containers', label: `Glass containers (${servings} meals × $${containerFee.toFixed(2)})`, amount: cents(servings * containerFee) } : null;
    const extraItems = (Array.isArray(q.extras) ? q.extras : []).filter((x) => num(x.amount) > 0).map((x) => ({ id: x.id, label: x.label || '', amount: cents(num(x.amount)) }))
      .concat(containerLine ? [containerLine] : []);
    const extras = cents(extraItems.reduce((s, x) => s + x.amount, 0));
    const pct = markupPct / 100;
    const markupParts = {
      labor: mOn.labor ? cents(labor * pct) : 0,
      groceries: mOn.groceries ? cents(groceries * pct) : 0,
      extras: mOn.extras ? cents(extras * pct) : 0,
    };
    markupParts.rounding = 0;
    let markup = cents(markupParts.labor + markupParts.groceries + markupParts.extras);
    let service = cents(labor + markup);
    let subtotal = cents(service + groceries + extras);

    const taxPct = num(q.taxPct);
    const on = q.taxOn || {};
    const taxableOf = (sv) => (on.service ? sv : 0) + (on.groceries ? groceries : 0) + (on.extras ? extras : 0);
    let taxable = taxableOf(service);
    let tax = cents((taxable * taxPct) / 100);
    let total = cents(subtotal + tax);

    // Round the headline price up to the next $5; the extra goes into the markup.
    const units = { total: 1, week: weeks, day: serviceDays, person: people, meal: servings };
    const head = q.headline === 'week' && mode !== 'weeks' ? 'total' : (q.headline in units ? q.headline : 'total');
    const addToMarkup = (extra) => {
      markupParts.rounding = cents(markupParts.rounding + extra);
      markup = cents(markup + extra); service = cents(labor + markup); subtotal = cents(service + groceries + extras);
      taxable = taxableOf(service); tax = cents((taxable * taxPct) / 100); total = cents(subtotal + tax);
    };
    const roundMode = ['up', 'down', 'nearest'].indexOf(q.round5) >= 0 ? q.round5 : (q.roundUp5 ? 'up' : '');
    const up5 = (v) => (roundMode === 'down' ? Math.floor(v / 5 + 1e-9) : roundMode === 'nearest' ? Math.round(v / 5) : Math.ceil(v / 5 - 1e-9)) * 5;
    let roundedBeforeTax = false;
    if (roundMode && units[head] > 0 && total > 0 && up5(head === 'total' ? total : subtotal / units[head]) > 0) {
      if (head === 'total') {
        const target = up5(total);
        const r = on.service ? taxPct / 100 : 0;
        // Tax is rounded to the cent, so the amount due can skip over the target. Look for an exact fit near the estimate.
        const totalFor = (e) => { const sv = cents(service + e); return cents(cents(sv + groceries + extras) + cents((taxableOf(sv) * taxPct) / 100)); };
        const e0 = cents((target - total) / (1 + r));
        let fit = null;
        for (let k = 0; k <= 10 && fit === null; k++) for (const sgn of [1, -1]) { const e = cents(e0 + (sgn * k) / 100); if (fit === null && totalFor(e) === target) fit = e; }
        if (fit !== null) addToMarkup(fit);
        else { addToMarkup(cents(up5(subtotal) - subtotal)); roundedBeforeTax = true; } // no exact fit: round the price before tax instead
      } else {
        const target = up5(subtotal / units[head]);
        addToMarkup(cents(target * units[head] - subtotal));
      }
    }

    const div = (a, b) => (b > 0 ? cents(a / b) : 0);

    // Items filed under a menu day are bought every time that day is served.
    const usesOf = (id) => { const d = dayTotals.find((x) => x.id === id); return d ? d.uses : 1; };
    const shopEstimate = cents((Array.isArray(q.shop) ? q.shop : []).reduce((s, x) => s + num(x.est) * (x.dayId ? usesOf(x.dayId) : 1), 0));
    // Spending on a materials & misc. line is compared with that line, not with groceries.
    const allActuals = (Array.isArray(q.actuals) ? q.actuals : []).filter((a) => num(a.amount) > 0);
    const isExtra = (a) => String(a.covers || '').indexOf('extra:') === 0;
    /* Several entries can cover the same thing (two receipts for the whole job). Each covered thing's estimate counts once:
       the entries share it in proportion to what they cost, so every line shows the same % over or under as its group. */
    const shareOut = (rows) => {
      const groups = {};
      rows.forEach((r) => { (groups[r.covers] = groups[r.covers] || { spent: 0, estimate: r.scope, n: 0 }); groups[r.covers].spent += r.amount; groups[r.covers].n++; });
      const lines = rows.map((r) => { const g = groups[r.covers]; return { id: r.id, covers: r.covers, amount: r.amount, estimate: g.spent > 0 ? cents((g.estimate * r.amount) / g.spent) : 0, group: { spent: cents(g.spent), estimate: g.estimate, n: g.n } }; });
      const keys = Object.keys(groups);
      return { lines, total: cents(rows.reduce((s, r) => s + r.amount, 0)), estimate: cents(keys.reduce((s, k) => s + groups[k].estimate, 0)) };
    };
    const extrasActual = shareOut(allActuals.filter(isExtra).map((a) => {
      const covers = String(a.covers); const x = extraItems.find((e) => e.id === covers.slice(6));
      return { id: a.id, covers, amount: cents(num(a.amount)), scope: x ? cents(num(x.amount)) : 0 };
    }));
    const groc = shareOut(allActuals.filter((a) => !isExtra(a)).map((a) => {
      const covers = String(a.covers || 'job');
      let scope = groceries;
      if (covers.indexOf('week:') === 0) scope = weeks ? cents(groceries / weeks) : 0;
      else if (covers.indexOf('day:') === 0) scope = (dayTotals.find((d) => 'day:' + d.id === covers) || { groceries: 0 }).groceries;
      // With one menu for every day: "Day 3" is one cooking day; "Mondays" is every Monday in the job.
      else if (covers.indexOf('n:') === 0) scope = dayTotals[0] ? dayTotals[0].groceries : 0;
      else if (covers.indexOf('wd:') === 0) scope = dayTotals[0] ? cents(dayTotals[0].groceries * (mode === 'weeks' ? weeks : 1)) : 0;
      return { id: a.id, covers, amount: cents(num(a.amount)), scope };
    }));
    const actualLines = groc.lines, actualTotal = groc.total, actualEstimate = groc.estimate;

    return {
      people, mealsPerDay, seasonal, mode, built, daysPerWeek, weeks, serviceDays, servings,
      unserved: dayTotals.filter((d) => d.uses === 0).length,
      prepHours, cookHours, hours, rate, markupPct,
      roundMode, roundedBeforeTax, headline: head,
      extraItems, containerLine,
      groceries, labor, markup, markupParts, markupOn: { labor: !!mOn.labor, groceries: !!mOn.groceries, extras: !!mOn.extras }, service, extras, subtotal,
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
      shopEstimate,
      // ratio 1.15 = groceries ran 15% over the estimate for what was bought
      actual: { lines: actualLines, total: actualTotal, estimate: actualEstimate, ratio: actualEstimate > 0 && actualTotal > 0 ? actualTotal / actualEstimate : 0 },
      extrasActual,
      taxOn: { service: !!on.service, groceries: !!on.groceries, extras: !!on.extras },
    };
  }

  /* ---------- dates ----------
   * Start/end dates are a topline range. The end date can be suggested from the
   * start date and the repeat: in days mode, consecutive days; in weeks mode, the
   * chosen weekdays. All date math is in UTC so daylight saving never shifts a day. */
  const DAY = 86400000;
  const parseISO = (v) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || '')); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : null; };
  const toISO = (t) => new Date(t).toISOString().slice(0, 10);
  const weekdayOf = (t) => (new Date(t).getUTCDay() + 6) % 7; // 0 = Monday
  const WD = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  const shortDate = (t) => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  function servesOn(q, c) {
    const wds = (q.schedule && Array.isArray(q.schedule.weekdays)) ? q.schedule.weekdays : [];
    return c.mode === 'weeks' ? (t) => wds.indexOf(weekdayOf(t)) >= 0 : () => true;
  }
  /* The date of the last cooking day, counting from the start date. '' when it can't be worked out. */
  function suggestEnd(q, c) {
    const start = parseISO(q.start);
    if (start == null || c.serviceDays <= 1) return '';
    const ok = servesOn(q, c);
    let found = 0, last = null;
    for (let t = start, n = 0; found < c.serviceDays && n < 1500; t += DAY, n++) if (ok(t)) { found++; last = t; }
    return found === c.serviceDays ? toISO(last) : '';
  }
  /* Gentle notes when the dates and the repeat disagree. Never blocks anything. */
  function dateNotes(q, c) {
    const start = parseISO(q.start), end = parseISO(q.end);
    const notes = [];
    if (start == null) return notes;
    const wds = (q.schedule && Array.isArray(q.schedule.weekdays)) ? q.schedule.weekdays : [];
    const list = wds.slice().sort().map((w) => WD[w].slice(0, 3)).join(', ');
    if (c.mode === 'weeks' && wds.length && wds.indexOf(weekdayOf(start)) < 0) notes.push(`${shortDate(start)} is a ${WD[weekdayOf(start)]}, but you serve on ${list}.`);
    if (c.serviceDays <= 1 || end == null) return notes;
    if (end < start) return notes.concat('The end date is before the start date.');
    if (c.mode === 'weeks' && wds.length && wds.indexOf(weekdayOf(end)) < 0) notes.push(`${shortDate(end)} is a ${WD[weekdayOf(end)]}, which isn't one of your serving days.`);
    const ok = servesOn(q, c);
    let room = 0;
    for (let t = start, n = 0; t <= end && n < 1500; t += DAY, n++) if (ok(t)) room++;
    const span = `${shortDate(start)} – ${shortDate(end)}`;
    const unit = c.mode === 'weeks' ? `${list} serving day` : 'day';
    const pl = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
    if (room < c.serviceDays) notes.push(`${span} only has room for ${pl(room, unit)}, but the plan has ${pl(c.serviceDays, 'cooking day')}.`);
    else if (room > c.serviceDays) notes.push(`${span} covers ${pl(room, unit)} and the plan has ${pl(c.serviceDays, 'cooking day')}. Fine if some days are off.`);
    return notes;
  }

  /* The same quote with a different grocery amount billed (e.g. actual spend instead of the estimate). */
  /* Bill a different grocery figure. keepMarkup: the grocery markup stays at the quoted dollar amount instead of following the new figure. */
  // Re-prices a quote at other groceries and, if given, other hours (billing what was actually spent / worked).
  function reprice(c, groceries, keepMarkup, hours) {
    const g = cents(num(groceries));
    const mg = keepMarkup ? (c.markupParts.groceries || 0) : c.markupOn.groceries ? cents((g * c.markupPct) / 100) : 0;
    const H = hours == null ? c.hours : cents(num(hours));
    const labor = hours == null ? c.labor : cents(H * c.rate);
    const ml = hours == null ? c.markupParts.labor : c.markupOn.labor ? cents((labor * c.markupPct) / 100) : 0;
    // Billing actual hours: labor is exactly hours × rate, so the quote's $5 rounding is left out.
    const rounding = hours == null ? (c.markupParts.rounding || 0) : 0;
    const markup = cents(ml + mg + c.markupParts.extras + rounding);
    const service = cents(labor + markup);
    const subtotal = cents(service + g + c.extras);
    const taxable = (c.taxOn.service ? service : 0) + (c.taxOn.groceries ? g : 0) + (c.taxOn.extras ? c.extras : 0);
    const tax = cents((taxable * c.taxPct) / 100);
    return Object.assign({}, c, { groceries: g, hours: H, labor, markup, markupParts: Object.assign({}, c.markupParts, { groceries: mg, labor: ml, rounding }), service, subtotal, taxable: cents(taxable), tax, total: cents(subtotal + tax) });
  }

  const api = { calc, cents, reprice, suggestEnd, dateNotes };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.WKCalc = api;
})(typeof self !== 'undefined' ? self : this);
