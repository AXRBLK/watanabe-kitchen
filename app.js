/* Quote builder UI. Pricing math lives in calc.js; the Google Sheet side lives in apps-script/Code.gs. */
(function () {
  'use strict';
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const money = (n) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(n || 0);
  const moneyShort = (n) => (Math.abs((n || 0) % 1) < 0.005 ? money(n).replace(/\.00$/, '') : money(n));
  const today = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
  const niceDate = (iso) => { if (!iso) return ''; const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }); };
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many || one + 's'}`;

  const LS_SETTINGS = 'wk.settings.v1';
  const LS_DRAFT = 'wk.draft.v1';
  const LS_LIBRARY = 'wk.library.v1';
  const MAX_PHOTOS = 7;
  // Bundled logo (white line art on transparent). A file uploaded in Settings overrides it.
  const DEFAULT_LOGO = 'logo.png';
  const logoSrc = () => settings.logo || DEFAULT_LOGO;

  const splitList = (v) => String(v || '').split(',').map((x) => x.trim()).filter(Boolean);
  const mealPresets = () => { const l = splitList(settings.mealPresets); return l.length ? l : ['Breakfast', 'Lunch', 'Dinner', 'Snack']; };
  const dietPresets = () => splitList(settings.dietPresets);
  /* Standard portion sizes from Settings, offered on every Portion size field: typing "8" or "bowl" narrows the list, and anything else can still be typed. */
  function fillPortionList() {
    let dl = $('#portionList');
    if (!dl) { dl = document.createElement('datalist'); dl.id = 'portionList'; document.body.appendChild(dl); }
    dl.innerHTML = splitList(settings.portionSizes).map((x) => `<option value="${esc(x)}"></option>`).join('');
  }
  const SEASONAL_NOTE = "Menus are planned week to week around what's freshest and in season, so the dishes for each day are chosen closer to the time. Every meal is cooked for the people and dietary needs listed above.";
  const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  const WEEKDAY_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const ALL_DAYS = 'All Service Days';
  const isDefaultLabel = (l) => !String(l || '').trim() || /^Day \d+$/.test(String(l).trim()) || WEEKDAYS.indexOf(String(l).trim()) >= 0 || String(l).trim() === ALL_DAYS;
  /* One menu, cost and portions for every service day: always so with one menu day in days mode; a switch in weeks mode. */
  const sameEveryDay = () => (q.schedule.mode === 'weeks' ? !!q.schedule.same : q.days.length === 1);

  const defaultSettings = {
    business: 'Watanabe Kitchen',
    tagline: 'home cooked japanese meals for those you call family.',
    email: 'hellowatanabekitchen@gmail.com',
    instagram: '@watanabe_kitchen',
    logo: '',
    rate: 75,
    markupPct: 20,
    fx: 'shimmer-spin',
    taxPct: 0,
    seasonalNote: SEASONAL_NOTE,
    mealPresets: 'Breakfast, Lunch, Dinner, Snack',
    dietPresets: 'Gluten-free, Dairy-free, Vegetarian, Vegan, Anti-inflammatory, Postpartum',
    portionSizes: '4 oz, 6 oz, 8 oz, 12 oz, 16 oz, 1 cup, 2 cups, 1 bowl, 1 plate, 1 piece, 2 pieces, 1 slice, 1 pint, 1 quart',
    containerFee: 2,
    depositPct: 50,
    subTypes: '',
    changeNote: 'This quote is based on the dates, number of people, meals, menu and dietary needs listed above. If any part of the arrangement changes, the price and terms will need to be renegotiated.',
    recurringNote: 'Every plan includes:\n• Meals packed for your fridge (how many depends on your plan)\n• Grocery sourcing for premium, local and seasonal ingredients\n• Specialized diet support (iron-rich meals, lactation-friendly broths and more) on request\n• A custom weekly menu, labeled meals, and a PDF of each ingredient\'s benefits\n• Kitchen cleanup',
    payment: '',
    url: '',
    key: '',
  };

  let settings = Object.assign({}, defaultSettings, readJSON(LS_SETTINGS) || {});
  const hadDraft = !!readJSON(LS_DRAFT);
  let q = migrate(readJSON(LS_DRAFT));
  // Dishes and days from quotes already saved to the sheet, for reuse.
  let lib = { dishes: [], days: [], clients: [] };

  function readJSON(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }
  function writeJSON(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } }

  function blankDish() { return { id: uid(), meal: '', name: '', desc: '', size: '', portions: '', groceries: 0, safe: [] }; }
  /* A new day is a template: one empty dish row for each meal the job includes. */
  function blankDay(n, meals) {
    const list = meals || q.meals || []; // q always exists by the time a day is added without meals given
    const dishes = list.length ? list.map((m) => Object.assign(blankDish(), { meal: m })) : [blankDish()];
    return { id: uid(), label: 'Day ' + n, prep: 0, cook: 0, dishes, seasonal: blankSeasonal() };
  }
  const isBlankDish = (x) => !String(x.name || '').trim() && !String(x.desc || '').trim() && !String(x.size || '').trim() && !Number(x.groceries) && !x.portions && !(x.safe || []).length;
  function blankSeasonal() { return { groceries: 0, note: '', portions: '', safe: {} }; }
  function seas(d) { return d.seasonal || (d.seasonal = blankSeasonal()); }
  function blankQuote() {
    return {
      id: uid(), number: '', date: today(), start: '', end: '', endAuto: true,
      client: { name: '', email: '', phone: '', address: '' }, title: '', intro: '',
      people: 2, meals: ['Breakfast', 'Lunch', 'Dinner'],
      schedule: { mode: 'days', count: 1, weeks: 2, weekdays: [] },
      groups: [],
      days: [blankDay(1, ['Breakfast', 'Lunch', 'Dinner'])],
      rate: settings ? settings.rate : 75,
      extras: [],
      markupPct: settings ? settings.markupPct : 20,
      markupOn: { labor: false, groceries: true, extras: false },
      taxPct: Number(settings.taxPct) || 0, taxOn: { service: true, groceries: false, extras: false },
      headline: 'total', theme: 'dark', showBreakdown: true, showPerMeal: true, containers: 'client', containerFee: Number(settings.containerFee) || 2, depositPct: Number(settings.depositPct ?? 50),
      menuMode: 'detailed', seasonalNote: settings.seasonalNote || SEASONAL_NOTE,
      shop: [], shopText: '', actuals: [],
      photos: [], notes: '', invoices: [],
    };
  }
  /* Fill in anything missing, and convert quotes saved before the menu was day-by-day. */
  function migrate(saved) {
    const out = Object.assign(blankQuote(), saved || {});
    if (saved && !Array.isArray(saved.days)) {
      out.days = [{
        id: uid(), label: 'Day 1', prep: saved.prepHours || 0, cook: saved.cookHours || 0,
        dishes: (saved.items || []).map((i) => ({ id: i.id || uid(), name: i.name || '', desc: i.desc || '', size: '', portions: '', groceries: i.groceries || 0 })),
      }];
    }
    if (!out.days.length) out.days = [blankDay(1, out.meals)];
    if (saved && !saved.schedule) {
      // Older quotes repeated every built day once a week for "weeks" weeks.
      const weeks = Math.floor(Number(saved.weeks)) || 1;
      if (weeks > 1) {
        out.days.forEach((d, i) => { if (i < 7) { d.weekday = i; if (isDefaultLabel(d.label)) d.label = WEEKDAYS[i]; } });
        out.schedule = { mode: 'weeks', count: out.days.length * weeks, weeks, weekdays: out.days.slice(0, 7).map((_, i) => i) };
      } else out.schedule = { mode: 'days', count: out.days.length, weeks: 2, weekdays: [] };
    }
    delete out.weeks;
    // Fill in any schedule fields an older or hand-edited quote is missing.
    out.schedule = Object.assign({ mode: 'days', count: out.days.length || 1, weeks: 2, weekdays: [] }, out.schedule || {});
    if (!Array.isArray(out.schedule.weekdays)) out.schedule.weekdays = [];
    out.meals = Array.isArray(out.meals) ? out.meals : ['Breakfast', 'Lunch', 'Dinner'];
    out.extras = Array.isArray(out.extras) ? out.extras : [];
    if (out.depositPct === undefined) out.depositPct = Number(settings.depositPct ?? 50);
    if (out.containerFee === undefined) out.containerFee = Number(settings.containerFee) || 2;
    if (out.showPerMeal === undefined) out.showPerMeal = true; // price per meal on the PDF unless she hides it
    out.client = Object.assign({ name: '', email: '', phone: '', address: '' }, out.client || {});
    out.groups = Array.isArray(out.groups) ? out.groups : [];
    if (saved && saved.roundUp5 && !saved.round5) out.round5 = 'up';
    delete out.roundUp5;
    if (saved && !saved.markupOn) out.markupOn = { labor: true, groceries: false, extras: false }; // older quotes marked up labor only
    if (saved && saved.endAuto === undefined) out.endAuto = !saved.end; // an end date typed before this existed counts as her own
    if (saved && !Array.isArray(saved.meals)) {
      // Older quotes had a number of meals and free-typed labels: keep the labels, then top up to the number.
      const used = [];
      (out.days || []).forEach((d) => (d.dishes || []).forEach((x) => { const m = (x.meal || '').trim(); if (m && !used.some((u) => u.toLowerCase() === m.toLowerCase())) used.push(m); }));
      mealPresets().forEach((m) => { if (used.length < (Number(saved.mealsPerDay) || 0) && !used.some((u) => u.toLowerCase() === m.toLowerCase())) used.push(m); });
      out.meals = used;
    }
    out.days.forEach((d) => {
      seas(d); if (!d.seasonal.safe) d.seasonal.safe = {};
      if (!Array.isArray(d.dishes)) d.dishes = [];
      d.dishes.forEach((x) => { x.meal = x.meal || ''; x.safe = Array.isArray(x.safe) ? x.safe : []; });
    });
    out.photos = (out.photos || []).map((p) => Object.assign({ dataUrl: '' }, p));
    out.invoices = out.invoices || [];
    out.shop = Array.isArray(out.shop) ? out.shop : [];
    if (!out.shopText && out.shop.length) { out.shopText = out.shop.map((x) => [x.qty, x.item].filter(Boolean).join(' ')).filter(Boolean).join('\n'); } // lists built before it became plain text
    out.shop = [];
    out.actuals = Array.isArray(out.actuals) ? out.actuals : [];
    return out;
  }

  /* ---------- state binding ---------- */
  function getPath(o, path) { return path.split('.').reduce((a, k) => (a == null ? a : a[k]), o); }
  function setPath(o, path, v) { const ks = path.split('.'); const last = ks.pop(); ks.reduce((a, k) => (a[k] = a[k] || {}), o)[last] = v; }
  function readInput(el) {
    if (el.type === 'checkbox') return el.checked;
    if (el.type === 'number') return el.value === '' ? 0 : parseFloat(el.value);
    return el.value;
  }
  function fillInput(el, v) {
    if (el.type === 'checkbox') el.checked = !!v;
    else if (el.type === 'number') el.value = v === 0 || v == null ? '' : v;
    else el.value = v == null ? '' : v;
  }
  function fillForm() {
    $$('#form [data-k]').forEach((el) => fillInput(el, getPath(q, el.dataset.k)));
    renderSchedule(); renderMeals(); renderGroups(); renderDays(); renderActuals();
    $('#groceriesFold').open = !!((q.shopText || '').trim() || q.actuals.length); // open it when there's something in it
    renderExtras(); renderThumbs(); refresh();
    $('#spendBanner').hidden = true; shopMode = 'write'; renderShopCheck(); closeFormOpen = false; payOpen = '';
  }

  /* ---------- shopping list and actual spend ---------- */
  // Groceries can cover the whole job, a week or one menu day; materials & misc. spending goes against one of the quoted lines.
  function groceryScopes() {
    const weeks = q.schedule.mode === 'weeks' ? Math.max(1, Math.floor(Number(q.schedule.weeks) || 1)) : 0;
    const opts = [{ v: 'job', label: 'Whole job' }];
    if (weeks > 1) for (let w = 1; w <= weeks; w++) opts.push({ v: 'week:' + w, label: 'Week ' + w });
    if (q.days.length > 1) q.days.forEach((d, i) => opts.push({ v: 'day:' + d.id, label: dayName(d, i) }));
    else {
      // One menu for every cooking day: still offer the days she serves, so receipts can be grouped by day.
      const c = lastCalc || WKCalc.calc(q);
      if (c.serviceDays > 1) {
        if (q.schedule.mode === 'weeks') q.schedule.weekdays.slice().sort((x, y) => x - y).forEach((w) => opts.push({ v: 'wd:' + w, label: WEEKDAYS[w] + (weeks > 1 ? 's' : '') }));
        else for (let n = 1; n <= Math.min(c.serviceDays, 31); n++) opts.push({ v: 'n:' + n, label: 'Day ' + n });
      }
    }
    return opts;
  }
  function categoryOptions() {
    return [{ v: 'groceries', label: 'Groceries' }]
      .concat(q.extras.filter((x) => (x.label || '').trim() || x.amount > 0).map((x) => ({ v: 'extra:' + x.id, label: 'Materials: ' + ((x.label || '').trim() || 'unnamed line') })))
      .concat(q.containers === 'chef' ? [{ v: 'extra:containers', label: 'Materials: Glass containers' }] : [])
      .concat([{ v: 'extra:other', label: 'Other materials & misc.' }]);
  }
  const kindOf = (a) => (String(a.covers || 'job').indexOf('extra:') === 0 ? a.covers : 'groceries');
  // Every covers value with a readable label (Spending tab, row notes).
  function coverOptions() {
    const g = groceryScopes(); const many = g.length > 1;
    return g.map((o) => ({ v: o.v, label: many ? 'Groceries: ' + o.label : 'Groceries' })).concat(categoryOptions().slice(1));
  }
  function renderActuals() {
    const cats = categoryOptions(); const scopes = groceryScopes();
    const opt = (list, cur) => list.map((o) => `<option value="${esc(o.v)}"${o.v === cur ? ' selected' : ''}>${esc(o.label)}</option>`).join('');
    $('#actuals').innerHTML = q.actuals.map((a) => {
      const kind = kindOf(a);
      return `
      <div class="actual" data-actual="${esc(a.id)}">
        <span class="unit"><b>$</b><input type="number" min="0" step="0.01" data-f="amount" value="${a.amount || ''}" aria-label="Amount spent"></span>
        <select data-f="kind" aria-label="What this was for">${opt(cats, kind)}</select>
        ${kind === 'groceries' && scopes.length > 1 ? `<select data-f="covers" aria-label="Which part of the job">${opt(scopes, a.covers || 'job')}</select>` : '<span></span>'}
        <input type="text" data-f="note" value="${esc(a.note)}" placeholder="Note: store, date, receipt" aria-label="Note">
        <button type="button" class="x" data-del title="Remove" aria-label="Remove">&times;</button>
        <small></small>
      </div>`;
    }).join('');
  }
  // Switching between groceries and a materials line changes what the entry is compared with.
  $('#actuals').addEventListener('change', (e) => {
    if (e.target.dataset.f !== 'kind') return;
    const row = e.target.closest('[data-actual]'); const a = q.actuals.find((o) => o.id === row.dataset.actual); if (!a) return;
    delete a.kind;
    a.covers = e.target.value === 'groceries' ? 'job' : e.target.value;
    renderActuals(); refresh();
  });
  /* "12% over" / "5% under" / "on estimate" for an actual-to-estimate ratio. */
  function ranText(ratio) {
    if (!ratio) return '';
    const pct = Math.round((ratio - 1) * 100);
    return pct === 0 ? 'on estimate' : `${Math.abs(pct)}% ${pct > 0 ? 'over' : 'under'}`;
  }
  function renderGroceryFigures(c) {
    const lines = shopLines().length;
    const ha = hoursActual(c);
    $('#groceriesNote').textContent = [lines ? plural(lines, 'item') + ' on the list' : '', c.actual.total > 0 ? money(c.actual.total) + ' spent' : '', ha ? hrs(ha.act) + ' worked' : ''].filter(Boolean).join(' · ') || 'Optional: a quick shopping list, what you actually spent, and the hours you actually worked';
    // Rows follow the menu days; rebuild them only when the days or estimates change (not while she's typing in one).
    const ahSig = JSON.stringify([q.days.map((d, i) => [d.id, d.label, d.prep, d.cook, (c.dayTotals[i] || {}).uses]), byCookDay(), c.serviceDays, q.start, q.schedule]);
    $('#hoursByDayWrap').hidden = c.serviceDays < 2; $('#hoursByDay').checked = byCookDay();
    if (ahSig !== renderActualHours.sig && !$('#actualHours').contains(document.activeElement)) { renderActualHours.sig = ahSig; renderActualHours(); }
    $('#hoursSum').textContent = ha ? `Worked ${hrs(ha.act)} against ${hrs(ha.est)} estimated (${ha.act > ha.est ? hrs(ha.act - ha.est) + ' over' : ha.act < ha.est ? hrs(ha.est - ha.act) + ' under' : 'right on'}).` : '';
    $$('#actuals .actual').forEach((row) => {
      const a = c.actual.lines.find((l) => l.id === row.dataset.actual) || c.extrasActual.lines.find((l) => l.id === row.dataset.actual);
      const label = a ? ((coverOptions().find((o) => o.v === a.covers) || {}).label || 'This') : '';
      $('small', row).textContent = !a ? '' : !a.group.estimate ? 'No estimate to compare with yet'
        : a.group.n > 1 ? `${label}: ${money(a.group.spent)} spent across ${a.group.n} entries, against ${money(a.group.estimate)} estimated: ${ranText(a.group.spent / a.group.estimate)}`
        : `Estimated ${money(a.group.estimate)} for this: ${ranText(a.amount / a.group.estimate)}`;
    });
    const xa = c.extrasActual;
    $('#actualSum').textContent = [
      c.actual.total > 0 ? `Groceries: spent ${money(c.actual.total)} against ${money(c.actual.estimate)} estimated for the same shopping` + (c.actual.ratio ? `: ${ranText(c.actual.ratio)}.` : '.') : '',
      xa.total > 0 ? `Materials & misc.: spent ${money(xa.total)} against ${money(xa.estimate)} quoted.` : '',
    ].filter(Boolean).join(' ');
  }
  /* The options in these rows depend on dishes, days and weeks; rebuild them when those change, but never while she is typing in them. */
  let listSig = '';
  function syncGroceryRows() {
    const sig = JSON.stringify([q.schedule, q.meals, q.menuMode, q.shopView, (lastCalc || { dayTotals: [] }).dayTotals.map((t) => t.uses), q.days.map((d) => [d.id, d.label, d.dishes.map((x) => [x.id, x.name, x.meal])]), q.extras.map((x) => [x.id, x.label, !!x.amount])]);
    if (sig === listSig) return; listSig = sig;
    const active = document.activeElement;
    if (!$('#actuals').contains(active)) renderActuals();
    if (!$('#thumbs').contains(active)) renderThumbs(); else fillPhotoDishList();
  }

  /* ---------- schedule: X days, or N weeks on chosen weekdays ---------- */
  function renderSchedule() {
    const s = q.schedule; const weeks = s.mode === 'weeks';
    $$('.seg [data-mode]').forEach((b) => { b.classList.toggle('on', b.dataset.mode === s.mode); b.setAttribute('aria-pressed', b.dataset.mode === s.mode); });
    const n = $('#repeatN'); if (document.activeElement !== n) n.value = (weeks ? s.weeks : s.count) || '';
    $('#weekdayWrap').hidden = !weeks;
    $('#weekdays').innerHTML = WEEKDAY_SHORT.map((w, i) => { const on = s.weekdays.indexOf(i) >= 0; return `<button type="button" class="chip${on ? ' on' : ''}" data-wd="${i}" aria-pressed="${on}" title="${WEEKDAYS[i]}">${w}</button>`; }).join('');
    $('#addDay').textContent = weeks ? '+ Add serving day' : '+ Add custom menu day';
    $('#addDay').hidden = weeks && !!s.same; // with one template for every weekday, days are chosen with the chips above
  }
  /* In weeks mode each built day belongs to a weekday; keep the list, the order and the default names in step. */
  function syncWeekdays() {
    if (q.schedule.mode !== 'weeks' || q.schedule.same) return; // with one template, the chips own the weekday list
    q.days.sort((a, b) => (a.weekday == null ? 9 : a.weekday) - (b.weekday == null ? 9 : b.weekday));
    q.schedule.weekdays = q.days.map((d) => d.weekday).filter((w) => w != null);
    q.days.forEach((d) => { if (d.weekday != null && isDefaultLabel(d.label)) d.label = WEEKDAYS[d.weekday]; });
  }
  /* The next weekday not yet served, after a given one; -1 when all seven are taken. */
  function freeWeekday(after) {
    const taken = q.days.map((d) => d.weekday);
    for (let k = 1; k <= 7; k++) { const w = ((after == null ? -1 : after) + k) % 7; if (taken.indexOf(w) < 0) return w; }
    return -1;
  }
  /* Add a built day. In weeks mode it takes the next free weekday; returns false if none is left. */
  function placeDay(day, after) {
    if (q.schedule.mode === 'weeks') {
      const w = freeWeekday(after == null ? (q.days.length ? q.days[q.days.length - 1].weekday : -1) : after);
      if (w < 0) { say('All seven days of the week are already served.', true); return false; }
      day.weekday = w; if (isDefaultLabel(day.label)) day.label = WEEKDAYS[w];
    } else {
      delete day.weekday;
      if (!String(day.label || '').trim() || /^Day \d+$/.test(String(day.label).trim())) day.label = 'Day ' + (q.days.length + 1);
    }
    q.days.push(day); activeDay = day.id; syncWeekdays();
    if (q.schedule.mode === 'days' && (Number(q.schedule.count) || 0) < q.days.length) q.schedule.count = q.days.length;
    return true;
  }
  function setMode(mode) {
    const s = q.schedule; if (s.mode === mode) return;
    if (mode === 'weeks') {
      // Give the built days weekdays, Monday onwards, keeping any they already had.
      const used = [];
      q.days.forEach((d) => { if (d.weekday != null && d.weekday < 7 && used.indexOf(d.weekday) < 0) used.push(d.weekday); else d.weekday = null; });
      s.weeks = s.weeks || 2; s.mode = 'weeks';
      if (q.days.length === 1 && q.days[0].label === ALL_DAYS) {
        // One template already: keep it for every weekday served.
        s.same = true; if (!s.weekdays.length) s.weekdays = [0, 1, 2, 3, 4];
      } else {
        q.days.forEach((d) => { if (d.weekday == null) for (let w = 0; w < 7; w++) if (used.indexOf(w) < 0) { d.weekday = w; used.push(w); break; } });
        s.same = false; syncWeekdays();
      }
    } else {
      s.count = (lastCalc && lastCalc.serviceDays) || q.days.length;
      s.mode = 'days'; s.same = false;
      q.days.forEach((d, i) => { if (isDefaultLabel(d.label)) d.label = q.days.length === 1 && s.count > 1 ? ALL_DAYS : 'Day ' + (i + 1); });
    }
    renderSchedule(); renderDays(); refresh();
  }
  function toggleWeekday(w) {
    if (q.schedule.same) {
      const s = q.schedule; const on = s.weekdays.indexOf(w) >= 0;
      if (on && s.weekdays.length === 1) return say('A job needs at least one serving day.', true);
      s.weekdays = on ? s.weekdays.filter((x) => x !== w) : s.weekdays.concat(w).sort();
      renderSchedule(); return refresh();
    }
    const day = q.days.find((d) => d.weekday === w);
    if (!day) placeDay(blankDay(q.days.length + 1), w - 1);
    else {
      if (q.days.length === 1) return say('A job needs at least one serving day.', true);
      const filled = day.dishes.some((x) => x.name || x.groceries) || day.prep || day.cook;
      if (filled && !confirm(`Stop serving on ${WEEKDAYS[w]}? Its dishes will be removed.`)) return;
      q.days = q.days.filter((d) => d !== day); syncWeekdays();
    }
    renderSchedule(); renderDays(); refresh();
  }
  function rotationText(c) {
    if (!q.days.length) return '';
    if (c.mode === 'weeks' && q.schedule.same) return c.daysPerWeek ? `One menu, cost and portions for every ${q.schedule.weekdays.map((w) => WEEKDAYS[w]).join(', ')}.` : 'Pick at least one day of the week to serve on.';
    if (c.mode === 'weeks') return c.daysPerWeek ? `Each week: ${q.days.map((d, i) => dayName(d, i)).join(', ')}.` : 'Pick at least one day of the week to serve on.';
    if (!c.serviceDays) return 'Enter how many cooking days the job has.';
    if (c.built === 1) return c.serviceDays > 1 ? `One menu, cost and portions for all ${c.serviceDays} cooking days. Switch off "Apply to all days" to give each day its own.` : '';
    if (c.built === c.serviceDays) return `Each of the ${c.serviceDays} cooking days has its own menu.`;
    const order = []; for (let i = 0; i < Math.min(c.serviceDays, 8); i++) order.push(dayName(q.days[i % c.built], i % c.built));
    return `${plural(c.built, 'menu day')} rotate over ${plural(c.serviceDays, 'cooking day')}: ${order.join(', ')}${c.serviceDays > 8 ? ', …' : ''}.`;
  }

  /* ---------- meals for the job ---------- */
  const sameText = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
  const mealInList = (m) => q.meals.find((x) => sameText(x, m)) || '';
  function renderMeals() {
    const custom = q.meals.filter((m) => !mealPresets().some((p) => sameText(p, m)));
    $('#meals').innerHTML = mealPresets().concat(custom).map((m) => {
      const on = !!mealInList(m);
      return `<button type="button" class="chip${on ? ' on' : ''}" data-meal="${esc(m)}" aria-pressed="${on}">${esc(m)}</button>`;
    }).join('');
  }
  /* Every day gets an empty row for any ticked meal it has no dish for; stray empty rows with no meal are dropped. */
  function syncMealRows() {
    q.days.forEach((d) => {
      q.meals.forEach((m) => { if (!d.dishes.some((x) => sameText(x.meal, m))) d.dishes.push(Object.assign(blankDish(), { meal: m })); });
      if (q.meals.length) d.dishes = d.dishes.filter((x) => mealInList(x.meal) || !isBlankDish(x));
      if (!d.dishes.length) d.dishes.push(blankDish());
    });
  }
  /* Turn the template into one menu day per cooking day by copying the last day forward. */
  function copyForward() {
    const target = Math.min(lastCalc ? lastCalc.serviceDays : 0, 60);
    while (q.days.length < target) {
      const src = q.days[q.days.length - 1];
      const copy = JSON.parse(JSON.stringify(src));
      copy.id = uid(); copy.label = 'Day ' + (q.days.length + 1); delete copy.weekday;
      copy.dishes.forEach((x) => (x.id = uid()));
      q.days.push(copy);
    }
    renderDays(); refresh();
  }
  function setMeal(name, on) {
    name = String(name || '').trim(); if (!name) return;
    if (on && !mealInList(name)) {
      // Keep the usual order: presets first, then her own in the order added.
      const order = mealPresets().concat(q.meals.filter((m) => !mealPresets().some((p) => sameText(p, m))), [name]);
      q.meals = order.filter((m, i) => order.findIndex((o) => sameText(o, m)) === i && (mealInList(m) || sameText(m, name)));
      // Dishes that were under this meal before it was unticked go back to it.
      q.days.forEach((d) => d.dishes.forEach((x) => { if (!mealInList(x.meal) && sameText(x.lastMeal, name)) { x.meal = mealInList(name); delete x.lastMeal; } }));
    } else if (!on) {
      q.meals = q.meals.filter((m) => !sameText(m, name));
      // Empty rows for that meal go; dishes she's started keep their content and move to "No meal chosen".
      q.days.forEach((d) => {
        d.dishes = d.dishes.filter((x) => !(sameText(x.meal, name) && isBlankDish(x)));
        d.dishes.forEach((x) => { if (sameText(x.meal, name)) { x.lastMeal = x.meal; x.meal = ''; } });
      });
    }
    syncMealRows();
    renderMeals(); renderDays(); refresh();
  }

  /* ---------- dietary groups ---------- */
  const namedGroups = () => q.groups.filter((g) => (g.name || '').trim());
  function renderGroups() {
    const taken = q.groups.map((g) => (g.name || '').trim().toLowerCase());
    const free = dietPresets().filter((p) => taken.indexOf(p.toLowerCase()) < 0);
    $('#presets').innerHTML = free.map((p) => `<button type="button" class="chip" data-preset="${esc(p)}">+ ${esc(p)}</button>`).join('');
    $('#dietLib').innerHTML = free.map((p) => `<option value="${esc(p)}">`).join('');
    $('#groups').innerHTML = q.groups.map((g) => `
      <div class="group" data-group="${esc(g.id)}">
        <input type="text" data-g="name" list="dietLib" value="${esc(g.name)}" placeholder="Name this group" aria-label="Dietary group">
        <span class="unit"><input type="number" min="0" step="1" data-g="count" value="${g.count || ''}" aria-label="How many people"><i>people</i></span>
        <button type="button" class="x" data-del-group title="Remove group" aria-label="Remove group">&times;</button>
      </div>`).join('');
  }
  const chipsHtml = (x) => namedGroups().map((g) => `<button type="button" class="chip${x.safe.indexOf(g.id) >= 0 ? ' on' : ''}" data-safe="${esc(g.id)}" aria-pressed="${x.safe.indexOf(g.id) >= 0}" title="Safe for ${esc(g.name)}">${esc(g.name)}</button>`).join('');

  /* ---------- the menu ---------- */
  /* Dishes shown grouped by meal, in the order the meals are ticked; within a meal, in her order. */
  function mealIndex(m) { const i = q.meals.findIndex((x) => sameText(x, m)); return i < 0 ? 999 : i; }
  function orderedDishes(d) { return d.dishes.map((x, i) => [x, i]).sort((a, b) => mealIndex(a[0].meal) - mealIndex(b[0].meal) || a[1] - b[1]).map((p) => p[0]); }
  function dishGroups(d) {
    const groups = q.meals.map((m) => ({ meal: m, dishes: d.dishes.filter((x) => sameText(x.meal, m)) }));
    const loose = d.dishes.filter((x) => !mealInList(x.meal));
    if (loose.length || !q.meals.length) groups.push({ meal: '', dishes: loose });
    return groups;
  }
  function dishRow(x) {
    return `
      <div class="dish" data-dish="${esc(x.id)}">
        <span class="grip" data-grip title="Drag to move this dish" aria-hidden="true">⋮⋮</span>
        <select data-f="meal" class="${mealInList(x.meal) ? '' : 'unset'}" aria-label="Meal this dish belongs to">
          <option value="">Choose…</option>
          ${q.meals.map((m) => `<option value="${esc(m)}"${sameText(m, x.meal) ? ' selected' : ''}>${esc(m)}</option>`).join('')}
        </select>
        <input type="text" data-f="name" list="dishLib" value="${esc(x.name)}" placeholder="Dish" aria-label="Dish name">
        <textarea rows="1" data-f="desc" class="grow" placeholder="Menu description" title="What the client reads on the menu" aria-label="Menu description">${esc(x.desc)}</textarea>
        <input type="text" data-f="size" list="portionList" autocomplete="off" value="${esc(x.size)}" placeholder="6 oz, 1 bowl" aria-label="Portion size">
        <input type="number" min="0" step="1" data-f="portions" value="${x.portions || ''}" aria-label="Number of portions" title="Leave blank for one portion per person">
        <span class="unit"><b>$</b><input type="number" min="0" step="0.01" data-f="groceries" value="${x.groceries || ''}" aria-label="Grocery cost for this dish"></span>
        <button type="button" class="x" data-del-dish title="Remove dish" aria-label="Remove dish">&times;</button>
        <div class="dish-sub">${namedGroups().length ? '<span>Safe for</span>' : ''}${chipsHtml(x)}<small class="pp"></small></div>
      </div>`;
  }
  function renderMenuMode() {
    const seasonal = q.menuMode === 'seasonal';
    $$('#menuMode [data-menu]').forEach((b) => { const on = b.dataset.menu === q.menuMode; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
    $('#seasonalNoteWrap').hidden = !seasonal;
    $('#addPastDay').hidden = seasonal;
  }
  function seasonalBody(d) {
    const s = seas(d);
    return `
        <div class="seasonal">
          <label class="note">What's on the menu (optional) <input type="text" data-sf="note" value="${esc(s.note)}" placeholder="Root vegetables, miso soups, slow-braised meats"></label>
          <label>Groceries for the day <span class="unit"><b>$</b><input type="number" min="0" step="0.01" data-sf="groceries" value="${s.groceries || ''}"></span></label>
          <label>Portions per meal <input type="number" min="0" step="1" data-sf="portions" value="${s.portions || s.portions === 0 ? s.portions : ''}"></label>
          <span></span>
          ${namedGroups().length ? `<div class="safe"><span>Of those, safe for</span>${namedGroups().map((g) => `<label>${esc(g.name)} <input type="number" min="0" step="1" data-sf-safe="${esc(g.id)}" value="${s.safe[g.id] === undefined ? '' : esc(s.safe[g.id])}"></label>`).join('')}</div>` : ''}
        </div>`;
  }
  /* With several menu days, one day's table shows at a time; tabs pick which. */
  let activeDay = '';
  const shownDays = () => {
    if (q.days.length <= 1) return q.days;
    if (!q.days.some((d) => d.id === activeDay)) activeDay = q.days[0].id;
    return q.days.filter((d) => d.id === activeDay);
  };
  const tabLabel = (d, i) => (q.schedule.mode === 'weeks' && d.weekday != null && isDefaultLabel(d.label) ? WEEKDAY_SHORT[d.weekday] : dayName(d, i));
  function renderDayTabs() {
    const tabs = $('#dayTabs');
    if (q.days.length <= 1) { tabs.innerHTML = ''; return; }
    tabs.innerHTML = q.days.map((d, i) => `<button type="button" class="day-tab blank${d.id === activeDay ? ' on' : ''}" role="tab" aria-selected="${d.id === activeDay}" data-tab="${esc(d.id)}">${esc(tabLabel(d, i))}</button>`).join('');
  }
  function showDay(id) { activeDay = id; renderDays(); refresh(); }
  function renderDays() {
    renderMenuMode();
    const seasonal = q.menuMode === 'seasonal';
    const visible = shownDays();
    renderDayTabs();
    $('#days').innerHTML = visible.map((d) => `
      <div class="day" data-day="${esc(d.id)}">
        <div class="day-head">
          <input type="text" class="day-label" data-df="label" value="${esc(d.label)}" placeholder="Monday" aria-label="Day name">
          <span class="day-sum"></span>
          ${q.schedule.mode === 'weeks' && q.schedule.same ? '' : `<button type="button" class="mini" data-dup${(lastCalc || WKCalc.calc(q)).serviceDays > 1 ? '' : ' hidden'}>Duplicate day</button>`}
          <button type="button" class="x" data-del-day title="Remove day" aria-label="Remove day">&times;</button>
        </div>
        <div class="cover"></div>
        ${seasonal ? seasonalBody(d) : `
        <div class="dish dish-cols" aria-hidden="true"><span></span><span>Meal</span><span>Dish</span><span>Description</span><span>Portion size</span><span>Portions <i class="info" data-tip="Defaults to the number of people">i</i></span><span class="col-groc">Target grocery<br>budget</span><span></span></div>
        ${dishGroups(d).map((g) => `
        <div class="meal-head" data-drop-meal="${esc(g.meal)}"><span>${esc(g.meal || 'No meal chosen')}</span>${g.dishes.length ? '' : '<span class="empty">Nothing yet. Drag a dish here or add one.</span>'}</div>
        ${g.dishes.map(dishRow).join('')}
        <div class="meal-add"><button type="button" class="add-dish" data-add-dish data-meal="${esc(g.meal)}">+ Dish${g.meal ? ' for ' + esc(g.meal) : ''}</button></div>`).join('')}`}
        <div class="day-foot">
          <span class="labor-label">Labor estimate <small>for this cooking day</small></span>
          <label>Prep <span class="unit"><input type="number" min="0" step="0.25" data-df="prep" value="${d.prep || ''}"><i>hrs</i></span></label>
          <label>Cooking <span class="unit"><input type="number" min="0" step="0.25" data-df="cook" value="${d.cook || ''}"><i>hrs</i></span></label>
        </div>
      </div>`).join('');
    requestAnimationFrame(() => growBoxes($('#days')));
  }
  function growBoxes(root) { $$('textarea.grow', root).forEach((t) => { t.style.height = 'auto'; t.style.height = t.scrollHeight + 2 + 'px'; }); }
  function findDay(el) { const n = el.closest('[data-day]'); return n && q.days.find((d) => d.id === n.dataset.day); }
  function addDish(day, afterId, meal) {
    const dish = blankDish();
    if (meal !== undefined) dish.meal = meal;
    const i = afterId ? day.dishes.findIndex((x) => x.id === afterId) : -1;
    if (i >= 0) dish.meal = day.dishes[i].meal || ''; // the next dish usually belongs to the same meal
    if (i >= 0) day.dishes.splice(i + 1, 0, dish); else day.dishes.push(dish);
    renderDays(); refresh();
    const el = $(`[data-dish="${dish.id}"] [data-f="name"]`); if (el) el.focus();
  }

  /* ---------- reuse from past quotes ---------- */
  /* Past quotes arrive newest first. A dish that appears more than once keeps its most recent version. */
  function buildLibrary(saved) {
    const dishes = new Map(); const days = []; const clients = new Map(); const addrById = {};
    (saved || []).forEach((entry) => {
      const pq = migrate(entry.quote); const people = Number(pq.people) || 0;
      if (pq.client && pq.client.address) addrById[pq.id] = pq.client.address;
      // Past clients, newest details first (the list arrives newest first).
      const cl = pq.client || {}; const ck = String(cl.name || '').trim().toLowerCase();
      if (ck && !clients.has(ck)) clients.set(ck, { name: cl.name.trim(), email: cl.email || '', phone: cl.phone || '', address: cl.address || '', from: pq.number || '', count: 0 });
      if (ck) clients.get(ck).count++; // every saved quote for this client
      const ran = ranText(WKCalc.calc(pq).actual.ratio);
      const from = [pq.number, pq.client && pq.client.name, ran && 'groceries ran ' + ran].filter(Boolean).join(' · ');
      pq.days.forEach((d, i) => {
        const named = d.dishes.filter((x) => (x.name || '').trim());
        if (!named.length) return;
        const items = named.map((x) => {
          const portions = Number(x.portions) || people;
          const safeNames = (x.safe || []).map((id) => (pq.groups.find((g) => g.id === id) || {}).name).filter(Boolean);
          return { name: x.name.trim(), meal: x.meal || '', desc: x.desc || '', size: x.size || '', safeNames, perPortion: portions > 0 ? (Number(x.groceries) || 0) / portions : 0 };
        });
        items.forEach((it) => { it.ran = ran; it.fromQuote = pq.number || ''; });
        if (pq.id !== q.id) days.push({ key: pq.id + ':' + d.id, from, label: dayName(d, i), prep: d.prep || 0, cook: d.cook || 0, items });
        items.forEach((it) => { const k = it.name.toLowerCase(); if (!dishes.has(k)) dishes.set(k, Object.assign({ from }, it)); });
      });
    });
    lib = { dishes: Array.from(dishes.values()).sort((a, b) => a.name.localeCompare(b.name)), days, clients: Array.from(clients.values()).sort((a, b) => a.name.localeCompare(b.name)), addrById };
    renderLibrary(); fillPhotoDishList(); renderClientPick();
  }
  /* Past clients: pick one to fill in name, email, phone and address. */
  function renderClientPick() {
    const list = lib.clients || [];
    const sel = $('#clientPick'); sel.hidden = !list.length;
    sel.innerHTML = `<option value="">Past client…</option>${list.map((c, i) => `<option value="${i}">${esc(c.name)} · ${plural(c.count || 1, 'quote')}</option>`).join('')}`;
  }
  $('#clientPick').addEventListener('change', (e) => {
    const c = (lib.clients || [])[Number(e.target.value)]; e.target.value = '';
    if (!c) return;
    q.client = Object.assign({}, q.client, { name: c.name, email: c.email, phone: c.phone, address: c.address });
    ['name', 'email', 'phone', 'address'].forEach((k) => fillInput($(`[data-k="client.${k}"]`), q.client[k]));
    refresh();
  });
  function renderLibrary() {
    $('#dishLib').innerHTML = lib.dishes.map((d) => `<option value="${esc(d.name)}" label="${esc([d.perPortion > 0 ? money(d.perPortion) + ' a portion' : '', d.from].filter(Boolean).join(' · '))}"></option>`).join('');
    const h = $('#libHint');
    h.className = 'hint' + (libError ? ' soft' : '');
    h.textContent = libError ? libErrorText()
      : lib.dishes.length ? `${plural(lib.dishes.length, 'dish', 'dishes')} from saved quotes: start typing a dish name to reuse one.`
      : (settings.url ? 'Once quotes are saved, their dishes are offered here as you type.' : 'Connect the Google Sheet in Settings to reuse dishes and days from saved quotes.');
  }
  let libError = '';
  /* The sheet's script predates reuse if it doesn't know the "library" request. */
  const libErrorText = () => /Unknown action/i.test(libError)
    ? "Past quotes can't be loaded yet: the Google Sheet is running an older version of the app's script. Paste the latest Code.gs into the sheet's Apps Script and deploy a new version (see README)."
    : `Past quotes couldn't be loaded: ${libError}`;
  async function loadLibrary() {
    buildLibrary(readJSON(LS_LIBRARY));
    if (!settings.url) return;
    try { const r = await api('library'); libError = ''; writeJSON(LS_LIBRARY, r.quotes); buildLibrary(r.quotes); }
    catch (e) { libError = e.message || 'unknown error'; renderLibrary(); } // keep whatever was cached, and say why
  }
  /* Grocery cost is carried per portion and multiplied by the portions on this quote. */
  /* Dietary groups are matched to this quote's groups by name. */
  const safeIds = (names) => q.groups.filter((g) => (names || []).some((n) => n.trim().toLowerCase() === (g.name || '').trim().toLowerCase())).map((g) => g.id);
  const scaled = (perPortion, portions) => WKCalc.cents(perPortion * (Number(portions) || Number(q.people) || 0));
  /* Fill a dish row from the library when its name matches a past dish and the row is otherwise empty. */
  function fillFromLibrary(dish, row) {
    const hit = lib.dishes.find((d) => d.name.toLowerCase() === (dish.name || '').trim().toLowerCase());
    if (!hit || dish.desc || dish.size || dish.groceries) return false;
    dish.name = hit.name; dish.desc = hit.desc; dish.size = hit.size; dish.groceries = scaled(hit.perPortion, dish.portions);
    if (!dish.meal) dish.meal = mealInList(hit.meal);
    dish.hist = hit.ran ? `Estimate from ${hit.fromQuote || 'a past quote'}, where groceries ran ${hit.ran}` : '';
    if (!dish.safe.length) dish.safe = safeIds(hit.safeNames);
    ['meal', 'name', 'desc', 'size', 'groceries'].forEach((f) => fillInput($(`[data-f="${f}"]`, row), dish[f]));
    $$('.chip', row).forEach((c) => c.classList.toggle('on', dish.safe.indexOf(c.dataset.safe) >= 0));
    return true;
  }
  function addPastDay(key) {
    const src = lib.days.find((d) => d.key === key); if (!src) return;
    const fill = (lastCalc || WKCalc.calc(q)).serviceDays <= 1 && q.days.length === 1;
    const day = {
      id: uid(), label: src.label, prep: src.prep, cook: src.cook,
      dishes: src.items.map((it) => ({ id: uid(), meal: mealInList(it.meal), name: it.name, desc: it.desc, size: it.size, portions: '', groceries: scaled(it.perPortion, ''), safe: safeIds(it.safeNames), hist: it.ran ? `Estimate from ${it.fromQuote || 'a past quote'}, where groceries ran ${it.ran}` : '' })),
    };
    if (fill) {
      // A one-day job: the past day replaces this day's dishes and hours (her own day name stays).
      const cur = q.days[0];
      if (cur.dishes.some((x) => (x.name || '').trim()) && !confirm(`Replace ${dayName(cur, 0)}'s dishes with ${src.label} from ${src.from || 'that quote'}?`)) return;
      Object.assign(cur, { prep: day.prep, cook: day.cook, dishes: day.dishes });
    } else placeDay(day);
    renderSchedule(); renderDays(); refresh();
  }

  function renderExtras() {
    $('#extras').innerHTML = q.extras.map((x) => `
      <div class="extra" data-id="${esc(x.id)}">
        <label>What it is <input type="text" data-f="label" value="${esc(x.label)}" placeholder="Table linens rental"></label>
        <label>Cost <span class="unit"><b>$</b><input type="number" min="0" step="0.01" data-f="amount" value="${x.amount || ''}"></span></label>
        <button type="button" class="x" data-del title="Remove line" aria-label="Remove line">&times;</button>
      </div>`).join('');
  }

  /* ---------- photos ---------- */
  async function addFiles(files) {
    for (const f of Array.from(files)) {
      if (q.photos.length >= MAX_PHOTOS) { say(`Up to ${MAX_PHOTOS} photos per quote.`, true); break; }
      if (!/^image\//.test(f.type)) continue;
      try {
        const dataUrl = await shrink(f, 1600);
        q.photos.push({ id: uid(), dataUrl, driveId: '', caption: '' });
      } catch (err) {
        say(`Couldn't read ${f.name}. iPhone HEIC photos need converting to JPG first.`, true);
      }
    }
    renderThumbs(); refresh();
  }
  function shrink(file, max, png) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file); const img = new Image();
      img.onload = () => {
        const s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
        const c = document.createElement('canvas');
        c.width = Math.round(img.naturalWidth * s); c.height = Math.round(img.naturalHeight * s);
        const g = c.getContext('2d'); g.drawImage(img, 0, 0, c.width, c.height);
        if (png === 'auto') { // keep PNG only if the picture actually has see-through parts
          const a = g.getImageData(0, 0, c.width, c.height).data; png = false;
          for (let i = 3; i < a.length; i += 16) if (a[i] < 250) { png = true; break; }
        }
        URL.revokeObjectURL(url); resolve(png ? c.toDataURL('image/png') : c.toDataURL('image/jpeg', 0.85));
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('unreadable')); };
      img.src = url;
    });
  }
  /* Suggestions for "what's in this photo": this menu's dishes first (in either menu mode), then dishes from saved quotes. She can also type anything. */
  function photoDishes() {
    const seen = new Map();
    q.days.forEach((d) => orderedDishes(d).forEach((x) => {
      const name = (x.name || '').trim(); if (!name || seen.has(name.toLowerCase())) return;
      const meal = mealInList(x.meal);
      seen.set(name.toLowerCase(), { name, label: meal ? `On this menu · ${meal}` : 'On this menu' });
    }));
    lib.dishes.forEach((d) => { const k = d.name.toLowerCase(); if (!seen.has(k)) seen.set(k, { name: d.name, label: d.fromQuote ? `From ${d.fromQuote}` : 'From a saved quote' }); });
    return Array.from(seen.values());
  }
  function fillPhotoDishList() {
    let dl = $('#photoDishList');
    if (!dl) { dl = document.createElement('datalist'); dl.id = 'photoDishList'; document.body.appendChild(dl); }
    dl.innerHTML = photoDishes().map((d) => `<option value="${esc(d.name)}" label="${esc(d.label)}"></option>`).join('');
  }
  /* The default cover (from Settings) is the cover unless she makes one of this quote's photos the cover. */
  const defaultCoverOn = () => !!settings.coverImg && (q.useDefaultCover !== false || !q.photos.some((p) => p.dataUrl || p.driveId));
  function renderThumbs() {
    const dflt = settings.coverImg ? `
      <div class="thumb default${defaultCoverOn() ? '' : ' off'}">
        <img src="${settings.coverImg}" alt="Default cover">
        <p class="from">Default cover, from Settings</p>
        <div class="bar">
          ${defaultCoverOn() ? '<span class="tag">Cover</span>' : '<button type="button" data-default-cover>Make cover</button>'}
        </div>
      </div>` : '';
    fillPhotoDishList();
    $('#thumbs').innerHTML = dflt + q.photos.map((p, i) => `
      <div class="thumb" data-id="${esc(p.id)}">
        ${p.dataUrl ? `<img src="${p.dataUrl}" alt="">` : '<div class="ph"></div>'}
        <input type="text" data-f="dish" list="photoDishList" value="${esc(p.dish || '')}" placeholder="What's cooking? Pick a dish or type" aria-label="What's in this photo?">
        <input type="text" data-f="caption" value="${esc(p.caption)}" placeholder="${esc(p.dish ? p.dish + ' (caption)' : 'Caption (optional)')}">
        <div class="bar">
          ${i === 0 && !defaultCoverOn() ? '<span class="tag">Cover</span>' : '<button type="button" data-cover>Make cover</button>'}
          <button type="button" data-del>Remove</button>
        </div>
      </div>`).join('');
  }

  /* ---------- summary + document ---------- */
  const VIEW_LABEL = { total: 'Total', week: 'Per week', day: 'Per cooking day', person: 'Per person', meal: 'Per meal' };
  const PER = { total: '', week: 'per week', day: 'per day', person: 'per person', meal: 'per meal' };
  const dayName = (d, i) => (d.label || '').trim() || 'Day ' + (i + 1);

  function basisText(c) {
    const bits = [plural(c.people, 'person', 'people'), `${plural(c.mealsPerDay, 'meal')} a day`];
    if (c.mode === 'weeks') bits.push(`${plural(c.daysPerWeek, 'day')} a week`, plural(c.weeks, 'week'));
    else if (c.serviceDays > 1) bits.push(plural(c.serviceDays, 'cooking day'));
    return bits.join(' · ');
  }

  function coverageHtml(c) {
    const planned = c.dayTotals.filter((d) => !d.coverage.empty);
    if (!planned.length) return '';
    const bad = c.dayTotals.map((d, i) => ({ name: dayName(d, i), issues: d.coverage.issues })).filter((d) => d.issues.length);
    if (c.diet.over) bad.unshift({ name: 'Dietary groups', issues: [`add up to ${c.diet.restricted}, more than ${plural(c.people, 'person', 'people')}`] });
    return `<h3>Coverage</h3>` + (bad.length
      ? `<div class="cover warn"><ul class="warn-list">${bad.map((d) => d.issues.map((s) => `<li>${esc(d.name)}: ${esc(s)}</li>`).join('')).join('')}</ul></div>`
      : `<div class="cover"><p class="ok-line">Every day has all ${plural(c.mealsPerDay, 'meal')} and a portion for everyone.</p></div>`);
  }

  /* Which price the PDF leads with. A job counted in days has no per-week price. */
  const headlineKey = (c) => (q.headline === 'week' && c.mode !== 'weeks' ? 'total' : q.headline || 'total');
  const headlineText = (c) => { const k = headlineKey(c); return k === 'total' ? `${money(c.total)} in total` : `${money(c.views[k])} ${PER[k]}`; };
  const markupWhat = (c) => ['groceries', 'labor', 'extras'].filter((k) => c.markupOn[k]).map((k) => ({ groceries: 'groceries', labor: 'labor', extras: 'materials & misc.' }[k])).join(', ');
  /* Markup with the $5 rounding folded in: the rounding becomes part of the markup, shown as the effective %. */
  function effMarkup(c) {
    const r = c.markupParts.rounding || 0; const own = cents2(c.markup - r);
    const base = c.markupPct ? own / (c.markupPct / 100) : ['groceries', 'labor', 'extras'].filter((k) => c.markupOn[k]).reduce((t, k) => t + (c[k] || 0), 0);
    const pct = base > 0 ? (c.markup / base) * 100 : null;
    const pctTxt = pct == null ? '' : `${+pct.toFixed(1)}%`;
    const on = markupWhat(c) ? ' on ' + markupWhat(c) : '';
    const label = !r ? `Markup ${c.markupPct}%${on}` : pct == null ? `Rounding to $5` : `Effective markup ${pctTxt}${on} <small class="eff-note">(${c.markupPct}% with rounding to $5 applied)</small>`;
    return { amt: c.markup, label, rounded: !!r };
  }
  /* The markup, worked out line by line: what each ticked line costs and what the markup adds to it. */
  function renderMarkupHint(c) {
    const el = $('#markupHint');
    const own = cents2(c.markup - c.markupParts.rounding);
    const r = c.markupParts.rounding;
    const roundLine = r ? `<li><span>Rounding</span><span class="amt">${r > 0 ? '+' : '−'}${money(Math.abs(r))}</span></li>` : '';
    const roundWarn = r && r < 0 && Math.abs(r) > own ? '<p class="mk-note">Rounding down takes off more than the markup, so the rest comes out of your labor.</p>' : '';
    const taxNote = r && c.roundedBeforeTax ? '<p class="mk-note">The price before tax lands on $5; with tax on top, the amount due won\'t be a round number.</p>' : '';
    if (!c.markupPct || !own) {
      const msg = c.markupPct && !markupWhat(c) ? 'Tick at least one line for the markup to apply to.' : 'No markup on this quote.';
      el.innerHTML = `<p>${msg}</p>${r ? `<ul class="mk-list">${roundLine}</ul>` : ''}${roundWarn}${taxNote}`;
      return;
    }
    const parts = [['Groceries', c.groceries, c.markupParts.groceries], ['Your labor', c.labor, c.markupParts.labor], ['Materials & misc.', c.extras, c.markupParts.extras]].filter((p) => p[2] > 0);
    el.innerHTML = `<p class="mk-title">${c.markupPct}% markup <span class="info" tabindex="0" role="img" aria-label="On the client's PDF the markup is part of the chef service line, so groceries and materials show without it." data-tip="On the client's PDF the markup is part of the chef service line, so groceries and materials show without it.">i</span></p>
      <ul class="mk-list">
        ${parts.map(([k, base, add]) => `<li><span>${esc(k)} <small>${money(base)} × ${c.markupPct}%</small></span><span class="amt">+${money(add)}</span></li>`).join('')}
        ${roundLine}
        <li class="mk-total"><span>Markup (built into each invoice line, not shown to the client)</span><span class="amt">${money(c.markup)}</span></li>
      </ul>${roundWarn}${taxNote}`;
  }
  const cents2 = (v) => WKCalc.cents(v);

  const hrs = (n) => `${+Number(n).toFixed(2)} hr${Number(n) === 1 ? '' : 's'}`;
  /* "2 hrs prep × 3 days = 6 hrs", per menu day: for her eyes only. */
  /* Grocery estimate split by meal, across every cooking day: for her eyes only. */
  function groceriesByMeal(c) {
    if (c.seasonal || !c.groceries) return '';
    const by = new Map();
    q.days.forEach((d, i) => {
      const uses = (c.dayTotals[i] || {}).uses || 0; if (!uses) return;
      d.dishes.forEach((x) => { const g = Number(x.groceries) || 0; if (!g) return; const m = mealInList(x.meal) || 'No meal'; by.set(m, (by.get(m) || 0) + g * uses); });
    });
    if (by.size < 2) return ''; // one meal: nothing to split
    const order = q.meals.concat(['No meal']);
    const rows = Array.from(by.entries()).sort((x, y) => order.indexOf(x[0]) - order.indexOf(y[0]));
    return `<div class="sub2 by-meal">${rows.map(([m, v]) => `<div class="gm-row"><span>${esc(m)}</span><span>${money(v)} <small>${Math.round((v / c.groceries) * 100)}%</small></span></div>`).join('')}</div>`;
  }
  function hoursBreakdown(c) {
    const many = c.dayTotals.filter((d) => d.uses > 0).length > 1;
    const groups = [];
    c.dayTotals.forEach((d, i) => {
      if (!d.uses) return;
      const days = `${d.uses} day${d.uses === 1 ? '' : 's'}`;
      const lines = [];
      if (d.prep) lines.push(`${hrs(d.prep)} prep × ${days} = ${hrs(d.prep * d.uses)}`);
      if (d.cook) lines.push(`${hrs(d.cook)} cooking × ${days} = ${hrs(d.cook * d.uses)}`);
      if (lines.length) groups.push({ name: many ? dayName(q.days[i] || {}, i) : '', lines });
    });
    if (!groups.length) return '';
    // Grouped by day: the day's name once, its prep and cooking lines beside it.
    // Weekly jobs: say how many weeks, so "× 4 days" reads as one day a week for 4 weeks.
    const head = c.mode === 'weeks' ? `<span class="hb-head">${plural(c.weeks, 'week')} of service</span>` : '';
    return `<div class="sub2${many ? ' by-day' : ''}">${head}${groups.map((g) => (g.name ? `<div class="hb-day"><b>${esc(g.name)}</b><div>${g.lines.map((l) => `<span>${esc(l)}</span>`).join('')}</div></div>` : g.lines.map((l) => `<span>${esc(l)}</span>`).join(''))).join('')}</div>`;
  }


  /* What she keeps: labor plus markup, plus (or minus) the difference between grocery estimate and actual spend. */
  /* Hours she actually worked: whole-job totals per menu day (prep and cooking). Blank fields fall back to the estimate. */
  // Or, with "Break out by cooking day" on: one prep/cooking pair per cooking day (its own data, separate from the menu days).
  const byCookDay = () => !!(q.hoursByDay && q.hoursByDay.on) && (lastCalc || WKCalc.calc(q)).serviceDays > 1;
  const blankNum = (v) => (v === '' || v == null ? null : Number(v));
  // The cooking days of this job: real dates when it repeats weekly from a start date, otherwise Day 1, Day 2, …
  function cookDays(c) {
    const n = Math.min(c.serviceDays || 0, 200); const out = [];
    const s = q.schedule;
    if (s.mode === 'weeks' && /^\d{4}-\d{2}-\d{2}$/.test(q.start || '') && (s.weekdays || []).length) {
      const [y, m, d] = q.start.split('-').map(Number); const t = new Date(y, m - 1, d); let wk = 0, lastMon = null;
      for (let i = 0; out.length < n && i < 800; i++, t.setDate(t.getDate() + 1)) {
        const wd = (t.getDay() + 6) % 7; const mon = new Date(t); mon.setDate(t.getDate() - wd); const mk = mon.toDateString();
        if (s.weekdays.indexOf(wd) < 0) continue;
        if (mk !== lastMon) { wk++; lastMon = mk; }
        out.push({ key: String(out.length + 1), label: t.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }), week: wk });
      }
    }
    for (let i = out.length; i < n; i++) out.push({ key: String(i + 1), label: 'Day ' + (i + 1), week: 0 });
    return out;
  }
  function hoursActual(c) {
    if (byCookDay()) {
      const rows = (q.hoursByDay && q.hoursByDay.days) || {}; const days = cookDays(c); const N = days.length || 1;
      const ep = (c.prepHours || 0) / N, ec = (c.cookHours || 0) / N; let any = false, act = 0;
      days.forEach((x) => { const e = rows[x.key] || {}; const p = blankNum(e.prep), k = blankNum(e.cook); if (p != null || k != null) any = true; act += (p != null ? p : ep) + (k != null ? k : ec); });
      return any ? { est: (c.prepHours || 0) + (c.cookHours || 0), act } : null;
    }
    const ah = q.actualHours || {}; let any = false, est = 0, act = 0;
    q.days.forEach((d, i) => {
      const t = c.dayTotals[i] || {}; const uses = t.uses || 0; if (!uses) return;
      const e = ah[d.id] || {}; const ep = (Number(d.prep) || 0) * uses, ec = (Number(d.cook) || 0) * uses;
      const p = e.prep === '' || e.prep == null ? null : Number(e.prep), k = e.cook === '' || e.cook == null ? null : Number(e.cook);
      if (p != null || k != null) any = true;
      est += ep + ec; act += (p != null ? p : ep) + (k != null ? k : ec);
    });
    return any ? { est, act } : null;
  }
  function renderActualHours() {
    const c = lastCalc || WKCalc.calc(q); const ah = q.actualHours || {};
    if (byCookDay()) {
      const rows = q.hoursByDay.days || {}; const days = cookDays(c); const N = days.length || 1;
      const ep = (c.prepHours || 0) / N, ec = (c.cookHours || 0) / N; const multiWeek = days.some((x) => x.week > 1);
      $('#actualHours').innerHTML = days.map((x, i) => {
        const e = rows[x.key] || {};
        return `${multiWeek && (i === 0 || days[i - 1].week !== x.week) ? `<p class="ah-week">Week ${x.week}</p>` : ''}<div class="ah-row bd${i === 0 ? ' first' : ''}" data-ahd="${x.key}">
        <span class="ah-name">${esc(x.label)}${i === 0 ? `<small>estimated ${hrs(ep)} prep, ${hrs(ec)} cooking a day</small>` : ''}</span>
        <label><span class="ah-l">Prep</span> <span class="unit"><input type="number" min="0" step="0.25" data-ah-f="prep" value="${e.prep ?? ''}" placeholder="${+ep.toFixed(2)}"><i>hrs</i></span></label>
        <label><span class="ah-l">Cooking</span> <span class="unit"><input type="number" min="0" step="0.25" data-ah-f="cook" value="${e.cook ?? ''}" placeholder="${+ec.toFixed(2)}"><i>hrs</i></span></label>
      </div>`;
      }).join('');
      return;
    }
    const days = q.days.map((d, i) => ({ d, i, uses: (c.dayTotals[i] || {}).uses || 0 })).filter((x) => x.uses);
    const one = days.length === 1;
    $('#actualHours').innerHTML = days.map(({ d, i, uses }) => {
      const e = ah[d.id] || {}; const ep = (Number(d.prep) || 0) * uses, ec = (Number(d.cook) || 0) * uses;
      return `<div class="ah-row" data-ah="${esc(d.id)}">
        <span class="ah-name">${one ? 'All cooking days' : esc(dayName(d, i))}<small>${plural(uses, 'day')} · estimated ${hrs(ep)} prep, ${hrs(ec)} cooking</small></span>
        <label>Prep <span class="unit"><input type="number" min="0" step="0.25" data-ah-f="prep" value="${e.prep ?? ''}" placeholder="${+ep.toFixed(2)}"><i>hrs</i></span></label>
        <label>Cooking <span class="unit"><input type="number" min="0" step="0.25" data-ah-f="cook" value="${e.cook ?? ''}" placeholder="${+ec.toFixed(2)}"><i>hrs</i></span></label>
      </div>`;
    }).join('') || '<p class="hint">Add hours to your menu days first.</p>';
  }
  $('#actualHours').addEventListener('input', (e) => {
    const f = e.target.dataset.ahF; if (!f) return;
    const val = e.target.value === '' ? '' : Number(e.target.value);
    const dayRow = e.target.closest('[data-ahd]');
    if (dayRow) { const k = dayRow.dataset.ahd; q.hoursByDay.days = q.hoursByDay.days || {}; q.hoursByDay.days[k] = Object.assign({}, q.hoursByDay.days[k], { [f]: val }); refresh(); return; }
    const id = e.target.closest('[data-ah]').dataset.ah;
    q.actualHours = q.actualHours || {}; q.actualHours[id] = Object.assign({}, q.actualHours[id], { [f]: e.target.value === '' ? '' : Number(e.target.value) });
    refresh();
  });
  // The switch keeps both sets of numbers; it only picks which one counts.
  $('#hoursByDay').addEventListener('change', (e) => { q.hoursByDay = Object.assign({ days: {} }, q.hoursByDay, { on: e.target.checked }); renderActualHours.sig = null; refresh(); });
  /* ---------- Billing: quoted or actual, for groceries and for labor ----------
     q.bill = { groceries: 'quoted' | 'actual', labor: 'quoted' | 'actual' }. "Actual" only counts once it's recorded
     (spending for groceries, hours worked for labor); until then the quoted figure is used. */
  const billOf = () => Object.assign({ groceries: 'quoted', labor: 'quoted' }, q.bill);
  function billed(c) {
    const b = billOf(); const ha = hoursActual(c);
    const gAct = b.groceries === 'actual' && c.actual.total > 0; const lAct = b.labor === 'actual' && !!ha;
    if (!gAct && !lAct) return c;
    return WKCalc.reprice(c, gAct ? c.actual.total : c.groceries, !gAct, lAct ? ha.act : null);
  }
  function billTable(c, where) {
    const b = billOf(); const ha = hoursActual(c); const bc = billed(c);
    const cell = (row, side, main, sub, ok) => `<button type="button" class="bt-cell${b[row] === side && (side === 'quoted' || ok) ? ' on' : ''}" data-bill="${row}" data-side="${side}" ${ok ? '' : 'disabled title="Not recorded yet"'} aria-pressed="${b[row] === side}"><b>${main}</b>${sub ? `<small>${sub}</small>` : ''}</button>`;
    const gOk = c.actual.total > 0;
    return `<div class="bill-table" data-where="${where}">
      <div class="bt-head"><span>Bill at</span><span>Quoted</span><span>Actual</span></div>
      <div class="bt-row"><span class="bt-label">Groceries</span>${cell('groceries', 'quoted', money(c.groceries), 'estimate', true)}${cell('groceries', 'actual', gOk ? money(c.actual.total) : '—', gOk ? 'spent' : 'not recorded', gOk)}</div>
      <div class="bt-row"><span class="bt-label">Labor</span>${cell('labor', 'quoted', money(c.labor), hrs(c.hours) + ' × ' + money(c.rate), true)}${cell('labor', 'actual', ha ? money(WKCalc.cents(ha.act * c.rate)) : '—', ha ? hrs(ha.act) + ' worked' : 'not recorded', !!ha)}</div>
      <div class="bt-foot"><span>Client pays</span><b>${money(bc.total)}</b>${bc.total !== c.total ? `<small>quoted ${money(c.total)}</small>` : ''}</div>
    </div>`;
  }
  document.addEventListener('click', (e) => {
    const t = e.target.closest('[data-bill]'); if (!t || t.disabled) return;
    q.bill = Object.assign(billOf(), { [t.dataset.bill]: t.dataset.side }); refresh(); saveDraft();
    if ($('#dlgInvoice').open) $('#invBill').innerHTML = billTable(lastCalc, 'invoice');
  });
  function takeHome(c0) {
    const C = WKCalc.cents;
    const c = billed(c0); const b = billOf();
    // What she keeps = the service fee as billed, plus any gap between groceries/materials billed and what they really cost.
    const gBilledAtActual = b.groceries === 'actual' && c0.actual.total > 0;
    const savings = c0.actual.total > 0 && !gBilledAtActual ? C(c0.actual.estimate - c0.actual.total) : 0;
    const xSave = c0.extrasActual.total > 0 ? C(c0.extrasActual.estimate - c0.extrasActual.total) : 0;
    const keep = C(c.service + savings + xSave);
    const ha = hoursActual(c0); const H = ha ? ha.act : c0.hours; // what she really worked, once entered
    const per = (v) => (H > 0 ? `${v < 0 ? '−' : '+'}${money(Math.abs(v / H))}/hr` : '');
    const em = effMarkup(c);
    const rows = [];
    rows.push(`<div class="row"><span>Labor${b.labor === 'actual' && ha ? ' (billed as worked)' : ''}: ${hrs(c.hours)} × ${money(c.rate)}</span><span>${money(c.labor)}${c.hours ? ` · ${money(c.rate)}/hr` : ''}</span></div>`);
    if (em.amt) rows.push(`<div class="row ${em.amt > 0 ? 'plus' : 'minus'}"><span>${em.label}</span><span>${em.amt > 0 ? '+' : '−'}${money(Math.abs(em.amt))} · ${per(em.amt)}</span></div>`);
    if (savings) rows.push(`<div class="row ${savings > 0 ? 'plus' : 'minus'}"><span>Groceries ${savings > 0 ? 'under' : 'over'} estimate (spent ${money(c.actual.total)} of ${money(c.actual.estimate)})</span><span>${savings > 0 ? '+' : '−'}${money(Math.abs(savings))} · ${per(savings)}</span></div>`);
    if (xSave) rows.push(`<div class="row ${xSave > 0 ? 'plus' : 'minus'}"><span>Materials & misc. ${xSave > 0 ? 'under' : 'over'} quote (spent ${money(c.extrasActual.total)} of ${money(c.extrasActual.estimate)})</span><span>${xSave > 0 ? '+' : '−'}${money(Math.abs(xSave))} · ${per(xSave)}</span></div>`);
    const note = '';
    if (ha && !(b.labor === 'actual')) rows.push(`<div class="row ${ha.act <= ha.est ? 'plus' : 'minus'}"><span>Hours actually worked: ${hrs(ha.act)} (estimated ${hrs(ha.est)})</span><span>${money(H ? keep / H : 0)}/hr vs ${money(ha.est ? keep / ha.est : 0)}/hr</span></div>`);
    const table = c0.actual.total > 0 || ha ? billTable(c0, 'summary') : '';
    return `${table}<p class="take">You keep <b>${money(keep)}</b> for ${hrs(H)}${ha ? ' actually worked' : ''}, which is <b>${money(H ? keep / H : 0)}</b> an hour.</p>
      ${rows.length > 1 || savings || xSave || ha ? `<div class="take-sub">${rows.join('')}${note}</div>` : ''}`;
  }

  function renderSummary(c) {
    const taxNote = c.tax > 0 ? ' before tax' : '';
    const head = headlineKey(c);
    const views = ['total', 'meal', 'person', 'day'].concat(c.mode === 'weeks' ? ['week'] : []).map((k) => `<button type="button" class="${head === k ? 'on' : ''}${k === 'total' ? ' wide' : ''}" data-headline="${k}" aria-pressed="${head === k}" title="${head === k ? 'This is the price on the quote' : 'Use this price on the quote'}"><span>${VIEW_LABEL[k]}</span><b>${money(k === 'total' ? c.total : c.views[k])}</b></button>`).join('');
    const byDay = c.dayTotals.length > 1
      ? `<h3>Each menu day, once</h3><div class="alacarte">${c.dayTotals.map((d, i) => `<div><span>${esc(dayName(d, i))}${d.uses !== 1 ? ` <small>served ${d.uses}×</small>` : ''}</span><b>${money(d.price)}</b></div>`).join('')}</div>` : '';
    const connected = !!settings.url;
    $('#summary').innerHTML = `
      <h2>the quote</h2>
      <div class="big">${moneyShort(c.total)}</div>
      <p class="hint">${esc(basisText(c))} · ${plural(c.servings, 'meal')} in all</p>
      <div class="lines">
        <div><span>Service fee</span><b>${money(c.service)}</b></div>
        <div class="sub"><span>${hrs(c.hours)} × ${money(c.rate)}</span><span>${money(c.labor)}</span></div>
        ${hoursBreakdown(c)}
        ${c.markup || c.markupParts.rounding ? `<div class="sub"><span>${effMarkup(c).label}</span><span>${c.markup < 0 ? '−' : ''}${money(Math.abs(c.markup))}</span></div>` : ''}
        <div><span>Groceries (estimate)</span><b>${money(c.groceries)}</b></div>
        ${groceriesByMeal(c)}
        ${c.shopEstimate > 0 ? `<div class="sub"><span>Shopping list so far</span><span>${money(c.shopEstimate)}</span></div>` : ''}
        ${c.actual.total > 0 ? `<div class="sub"><span>Actually spent${c.actual.ratio ? ' (' + ranText(c.actual.ratio) + ')' : ''}</span><span>${money(c.actual.total)}</span></div>` : ''}
        <div><span>Materials &amp; misc.</span><b>${money(c.extras)}</b></div>
        ${c.tax > 0 ? `<div><span>Subtotal</span><b>${money(c.subtotal)}</b></div><div><span>Tax ${c.taxPct}%</span><b>${money(c.tax)}</b></div>` : ''}
        <div><span>Client pays</span><b>${money(c.total)}</b></div>
      </div>
      <p class="onquote">On the quote: <b>${esc(headlineText(c))}</b></p>
      <h3>Price the client sees: <span class="tap-one">choose one</span>${taxNote ? ' (per-unit prices are' + taxNote + ')' : ''}</h3>
      <div class="views">${views}</div>
      ${coverageHtml(c)}
      ${byDay}
      ${takeHome(c)}
      <div class="actions">
        <button type="button" class="pill" id="btnPdf">Export PDF</button>
        <span class="split-btn"><button type="button" class="ghost" id="btnReceiptPng" title="A receipt-style image to text or post">Quick quote (image)</button><button type="button" class="ghost sm" id="btnReceipt" title="The same quick quote as a PDF">PDF</button></span>
        <button type="button" class="ghost" id="btnPrep">Chef prep sheet</button>
        <button type="button" class="ghost" id="btnInvoice" ${connected ? '' : 'disabled'}>Create invoice</button>
      </div>
      ${connected && q.number ? depositHtml(c) : ''}
      ${connected && q.number ? closeQuoteHtml() : ''}
      ${connected ? '' : '<p class="hint">Connect the Google Sheet in Settings to save quotes and create invoices.</p>'}
      ${q.number ? `<p class="hint">Saved as ${esc(q.number)}${q.invoices.length ? '' : ' · not invoiced yet'}</p>` : ''}
      ${q.invoices.length ? invoicesHtml(connected) : ''}
      <p class="status" id="status"></p>`;
  }

  /* This quote's invoices: status, Mark paid (amount received + date) / Mark unpaid, and the PDF. Changes go to the Invoices log and the invoice doc. */
  let payOpen = '';
  function invoicesHtml(connected) {
    const info = q.invoiceInfo && q.invoiceInfo.length ? q.invoiceInfo : q.invoices.map((n) => ({ number: n, status: '', total: 0 }));
    return `<div class="inv-box"><h3>Invoices</h3>${info.map((i) => {
      const paid = isPaidInv(i), partly = isPartly(i); const doc = (q.invoiceDocs || {})[i.number];
      const total = i.total || (doc && doc.total) || 0;
      const dep = Number(i.deposit) || 0; const due = Math.max(0, total - dep);
      const got = i.amountPaid != null ? i.amountPaid : due;
      return `<div class="inv-item">
        <div class="inv-line"><b>${esc(i.number)}</b><span class="inv-amt">${total ? money(total) : ''}${dep ? `<small>${money(dep)} deposit · ${money(due)} due</small>` : ''}</span><span class="pill-status ${paid ? 'paid' : partly ? 'partly' : 'unpaid'}">${paid ? 'Paid' : partly ? 'Partly paid' : esc(i.status || 'Unpaid')}</span></div>
        ${paid || partly ? `<p class="inv-paid">Received ${money(got)}${i.paidOn ? ' on ' + esc(niceDate(i.paidOn)) : ''}${partly ? ` · <b>${money(due - got)} still due</b>` : due && got - due >= 0.01 ? ` · <span class="tip">includes ${money(got - due)} tip</span>` : ''}</p>` : ''}
        <div class="inv-acts">
          ${doc ? `<button type="button" class="mini" data-invoice-pdf="${esc(i.number)}">PDF</button>` : ''}
          ${connected ? `${paid ? '' : `<button type="button" class="mini" data-pay="${esc(i.number)}">${partly ? 'Update payment' : 'Mark paid'}</button>`}${paid || partly ? `<button type="button" class="mini" data-unpay="${esc(i.number)}">Mark unpaid</button>` : ''}` : ''}
        </div>
        ${payOpen === i.number && !paid ? `<div class="pay-form">
          <label>${partly ? 'Total received so far' : 'Amount received'} <span class="unit"><b>$</b><input type="number" min="0" step="0.01" id="payAmount" value="${due || ''}"></span></label>
          <p class="pay-hint">${dep ? `After the ${money(dep)} deposit, ${money(due)} is due. ` : ''}Less than ${money(due)} marks it Partly paid (it stays in Unpaid until the rest comes in). More than that counts as a tip.</p>
          <label>Paid on <input type="date" id="payDate" value="${today()}"></label>
          <div class="pay-btns"><button type="button" class="pill sm" data-pay-go="${esc(i.number)}">Save</button><button type="button" class="mini" data-pay-cancel>Cancel</button></div>
        </div>` : ''}
      </div>`;
    }).join('')}</div>`;
  }
  async function setPaid(number, paid, amount, paidOn) {
    busy(paid ? 'Marking it paid…' : 'Marking it unpaid…');
    try {
      const r = await api('setInvoicePaid', { number, paid, amount, paidOn });
      const i = (q.invoiceInfo || []).find((x) => x.number === number);
      if (i) Object.assign(i, { status: r.status, paidOn: r.paidOn, amountPaid: r.amountPaid, total: r.total || i.total, deposit: r.deposit != null ? r.deposit : i.deposit });
      const sq = (savedQuotes || []).find((x) => x.id === q.id); const si = sq && (sq.invoices || []).find((x) => x.number === number);
      if (si) Object.assign(si, { status: r.status, paidOn: r.paidOn, amountPaid: r.amountPaid });
      payOpen = ''; done(); refresh(); saveDraft();
      say(!paid ? `${esc(number)} marked unpaid.` : /partly/i.test(r.status) ? `${esc(number)} marked partly paid: ${money((r.due != null ? r.due : r.total) - r.amountPaid)} still due.` : `${esc(number)} marked paid${r.tip ? `, with a ${money(r.tip)} tip` : ''}.`, false, true);
    } catch (err) { done(); say(err.message, true); }
  }
  $('#summary').addEventListener('click', (e) => {
    const b = e.target.closest('[data-pay],[data-unpay],[data-pay-go],[data-pay-cancel]'); if (!b) return;
    if (b.dataset.pay) { payOpen = b.dataset.pay; refresh(); const a = $('#payAmount'); if (a) { a.focus(); a.select(); } }
    else if (b.dataset.unpay) setPaid(b.dataset.unpay, false);
    else if (b.dataset.payGo) setPaid(b.dataset.payGo, true, $('#payAmount').value, $('#payDate').value);
    else if (b.hasAttribute('data-pay-cancel')) { payOpen = ''; refresh(); }
  });
  // Statuses can be changed in the sheet too: check again when she comes back to the app.
  let lastSync = 0;
  window.addEventListener('focus', () => { if (Date.now() - lastSync > 30000) { lastSync = Date.now(); syncStatus(); } });

  /* ---------- Deposit received ----------
     Recorded on the saved quote (Deposit paid / Deposit paid on in the sheet's Quotes tab). Create invoice can then
     apply it: the invoice shows the deposit received and the amount still due, and payments count against that. */
  let depOpen = false;
  function depositHtml(c) {
    const d = q.deposit; const ask = depositOf(c); const applied = (q.invoiceInfo || []).find((i) => Number(i.deposit) > 0);
    const form = depOpen ? `<div class="pay-form">
        <label>Deposit received <span class="unit"><b>$</b><input type="number" min="0" step="0.01" id="depAmount" value="${d ? d.amount : ask ? ask.amount : ''}"></span></label>
        <label>Received on <input type="date" id="depDate" value="${d && d.on ? d.on : today()}"></label>
        <div class="pay-btns"><button type="button" class="pill sm" data-dep-go>Save</button><button type="button" class="mini" data-dep-cancel>Cancel</button></div>
      </div>` : '';
    return `<div class="inv-box dep-box"><h3>Deposit</h3>${d
      ? `<div class="inv-line"><b>Received ${money(d.amount)}</b>${d.on ? `<span class="dim">${esc(niceDate(d.on))}</span>` : ''}<span class="pill-status ${applied ? 'paid' : 'partly'}">${applied ? 'On ' + esc(applied.number) : 'Not invoiced yet'}</span></div>
         <div class="inv-acts">${applied ? '' : '<button type="button" class="mini" data-dep-edit>Edit</button><button type="button" class="mini" data-dep-clear>Remove</button>'}</div>
         ${applied ? '' : '<p class="pay-hint">Create invoice will offer to take it off the total.</p>'}`
      : `<div class="inv-line"><span>${ask ? `Asking ${money(ask.amount)} (${ask.pct}%)` : 'No deposit on this quote'}</span></div><div class="inv-acts"><button type="button" class="mini" data-dep-edit>Record deposit received</button></div>`}${form}</div>`;
  }
  async function saveDeposit(clear) {
    busy(clear ? 'Removing the deposit…' : 'Recording the deposit…');
    try {
      const r = await api('recordDeposit', { id: q.id, amount: clear ? 0 : $('#depAmount').value, on: clear ? '' : $('#depDate').value, clear: !!clear });
      q.deposit = r.deposit; depOpen = false;
      const sq = (savedQuotes || []).find((x) => x.id === q.id); if (sq) sq.deposit = r.deposit;
      done(); refresh(); saveDraft();
      say(clear ? 'Deposit removed.' : `Deposit of ${money(r.deposit.amount)} recorded in the sheet.`, false, true);
    } catch (err) { done(); say(err.message, true); }
  }
  $('#summary').addEventListener('click', (e) => {
    const b = e.target.closest('[data-dep-edit],[data-dep-go],[data-dep-cancel],[data-dep-clear]'); if (!b) return;
    if (b.hasAttribute('data-dep-edit')) { depOpen = true; refresh(); const x = $('#depAmount'); if (x) { x.focus(); x.select(); } }
    else if (b.hasAttribute('data-dep-cancel')) { depOpen = false; refresh(); }
    else if (b.hasAttribute('data-dep-go')) { if (!(Number($('#depAmount').value) > 0)) { say('Enter the amount received.', true); return; } saveDeposit(false); }
    else if (b.hasAttribute('data-dep-clear') && confirm('Remove the recorded deposit?')) saveDeposit(true);
  });
  /* Close a saved quote (lost, cancelled…) with an optional reason; closed quotes are hidden in Saved quotes. */
  let closeFormOpen = false;
  function closeQuoteHtml() {
    const cl = q.closed;
    return `<div class="close-quote">
      <label class="switch sm"><input type="checkbox" role="switch" id="closeSwitch"${cl || closeFormOpen ? ' checked' : ''}><span class="track" aria-hidden="true"><span class="knob"></span></span><span class="switch-text">Closed</span></label>
      ${cl ? `<span class="close-note">Closed ${esc(cl.on)}${cl.reason ? ': ' + esc(cl.reason) : ''}</span>` : ''}
      ${!cl && closeFormOpen ? `<div class="close-form"><input type="text" id="closeReason" placeholder="Reason (optional)" aria-label="Why this quote is closed" maxlength="200"><button type="button" class="pill sm" id="closeGo">Close quote</button><button type="button" class="mini" id="closeCancel">Cancel</button></div>` : ''}
    </div>`;
  }
  $('#summary').addEventListener('change', (e) => {
    if (e.target.id !== 'closeSwitch') return;
    if (e.target.checked) { closeFormOpen = true; refresh(); const r = $('#closeReason'); if (r) r.focus(); }
    else if (q.closed) setClosed(q.id, false, '');
    else { closeFormOpen = false; refresh(); }
  });
  $('#summary').addEventListener('click', (e) => {
    if (e.target.id === 'closeGo') setClosed(q.id, true, ($('#closeReason').value || '').trim());
    if (e.target.id === 'closeCancel') { closeFormOpen = false; refresh(); }
  });
  $('#summary').addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.id === 'closeReason') { e.preventDefault(); $('#closeGo').click(); } });

  /* Numbers shown inside the day cards; updated in place so typing never loses focus. */
  function renderDayFigures(c) {
    // Tab markers: green check when the day is covered, red !! when something's short.
    $$('#dayTabs [data-tab]').forEach((b) => {
      const t = c.dayTotals.find((d) => d.id === b.dataset.tab); const cv = t && t.coverage;
      b.classList.toggle('blank', !cv || cv.empty); b.classList.toggle('ok', !!(cv && cv.ok)); b.classList.toggle('bad', !!(cv && !cv.empty && !cv.ok));
      b.title = cv && cv.issues.length ? cv.issues.join('\n') : '';
    });
    $$('#days .day').forEach((node) => {
      const t = c.dayTotals.find((d) => d.id === node.dataset.day); if (!t) return;
      $('.day-sum', node).textContent = `${money(t.groceries)} groceries · ${t.hours} hrs · ${money(t.price)} for the day` + (t.uses !== 1 ? ` · served ${t.uses}×` : '');
      const cv = t.coverage; const cover = $('.cover', node);
      cover.className = 'cover' + (cv.ok ? '' : ' warn');
      // Portions on the menu against people to feed, meal by meal, then anything that falls short.
      const tally = cv.meals.map((m) => `<span class="${m.ok ? 'ok' : 'short'}">${esc(m.label)}: ${plural(m.portions, 'portion')} for ${c.people}</span>`).join('');
      cover.innerHTML = cv.empty ? '' : `<div class="tally">${tally}</div>` + (cv.ok
        ? `<p class="ok-line">Covered: every meal has a portion for everyone.</p>`
        : `<ul class="warn-list">${cv.issues.map((s) => `<li>${esc(s)}</li>`).join('')}</ul>`);
      const pIn = $('[data-sf="portions"]', node); if (pIn) pIn.placeholder = c.people || '';
      $$('[data-sf-safe]', node).forEach((el) => { const g = c.diet.groups.find((x) => x.id === el.dataset.sfSafe); el.placeholder = g ? g.count : 0; });
      $$('.dish[data-dish]', node).forEach((row) => {
        const x = t.dishes.find((d) => d.id === row.dataset.dish); if (!x) return;
        $('[data-f="portions"]', row).placeholder = c.people || '';
        $('[data-f="portions"]', row).title = `Leave blank for one portion per person (${c.people || 0})`;
        const src = (q.days.find((d) => d.id === node.dataset.day).dishes.find((d) => d.id === row.dataset.dish) || {}).hist;
        $('.pp', row).textContent = [x.groceries > 0 && x.portions > 0 ? `${money(x.perPortion)} a portion` : '', src].filter(Boolean).join(' · ');
      });
    });
  }

  /* "the details": everything known about the client, then her notes and the renegotiation note. */
  /* One-off or recurring: picked at the top of the quote, or worked out from the schedule (more than one cooking day = recurring). */
  const jobType = (c) => q.jobType || ((c || lastCalc || WKCalc.calc(q)).serviceDays > 1 ? 'recurring' : 'one-off');
  // "What this job includes": a one-off quote's own text, or the recurring note from Settings unless she's typed over it for this quote.
  const includesText = () => (jobType() === 'recurring' ? (typeof q.recurringNote === 'string' ? q.recurringNote : settings.recurringNote) : q.oneOffNote || '');
  // What prints in "the details": the note for this kind of job, the quote's own terms, then the note on every quote.
  const quoteNotes = () => [includesText(), q.notes, settings.changeNote].filter((x) => String(x || '').trim()).join('\n\n');
  // The same notes as HTML: what's included, then this quote's "Terms & reminders" under a label, then the note on every quote.
  const has = (x) => String(x || '').trim();
  const quoteNotesHtml = () => [
    has(includesText()) ? notesHtml(includesText()) : '',
    has(q.notes) ? `<p class="n-label">Terms &amp; reminders</p>${notesHtml(q.notes)}` : '',
    has(settings.changeNote) ? notesHtml(settings.changeNote) : '',
  ].join('');
  // Notes: lines starting with • or - become a list; everything else stays as paragraphs.
  function notesHtml(text) {
    const out = []; let list = [];
    const flush = () => { if (list.length) { out.push(`<ul class="d-list">${list.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>`); list = []; } };
    String(text).split('\n').forEach((line) => {
      const m = line.match(/^\s*[•\-*]\s*(.+)$/);
      if (m) list.push(m[1].trim());
      else { flush(); if (line.trim()) out.push(`<p class="d-notes">${esc(line.trim())}</p>`); }
    });
    flush();
    return out.join('');
  }
  function detailsSection() {
    const cl = q.client || {};
    const containers = q.containers === 'chef' ? 'Glass containers provided by the chef' + (q.showBreakdown !== false && (lastCalc || {}).containerLine ? ' (listed in the price)' : '') : q.containers === 'client' ? 'Please have your own glass containers ready for us to fill' : '';
    const rows = [['Client', cl.name], ['Email', cl.email], ['Phone', cl.phone], ['Address', cl.address]].filter(([, v]) => String(v || '').trim());
    const notes = quoteNotes();
    if (!rows.length && !notes && !containers) return '';
    return `<section class="d-sec"><h2>the details</h2>${rows.length ? `<dl class="d-client">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${esc(String(v).trim())}</dd>`).join('')}</dl>` : ''}${containers ? `<p class="d-cont">${esc(containers)}</p>` : ''}${notes ? quoteNotesHtml() : ''}</section>`;
  }
  // Deposit to book: a share of the whole job, shown on both quotes when it's above 0%.
  const depositOf = (c) => { const p = Math.min(100, Math.max(0, Number(q.depositPct) || 0)); return p ? { pct: p, amount: WKCalc.cents((c.total * p) / 100) } : null; };
  /* ---------- quick quote: a short receipt-style page for the client, same visibility choices as the full PDF ---------- */
  function renderReceipt(c) {
    const k = q.headline; const kk = k === 'week' && c.mode !== 'weeks' ? 'total' : k;
    const range = dateRange(c);
    const cl = q.client || {};
    const line = (l, v, cls) => `<div class="${cls || ''}"><span>${l}</span><b>${v}</b></div>`;
    const sub = (l, v) => `<div class="sub"><span>${l}</span><span>${v}</span></div>`;
    const sched = c.mode === 'weeks' ? `${plural(c.daysPerWeek, 'day')} a week for ${plural(c.weeks, 'week')}` : plural(c.serviceDays, 'cooking day');
    const plain = (x) => esc(String(x.label || 'Materials & misc.').replace(/\s*\([^)]*×[^)]*\)\s*$/, '')); // "Glass containers", without the meals × price
    const costs = q.showBreakdown !== false
      ? [line('Chef service', money(c.service))].concat(c.groceries > 0 ? [line('Groceries (estimate)', money(c.groceries))] : [], c.extraItems.map((x) => line(plain(x), money(x.amount))))
      : [line('Chef service, groceries &amp; materials', money(c.subtotal))];
    // The headline line reads the way the quote is shown: Total, Total per week, Total per person…
    const headLabel = kk === 'total' ? 'Total' : 'Total ' + PER[kk];
    const headAmt = kk === 'total' ? c.total : c.views[kk];
    const containers = q.containers === 'chef' ? 'Glass containers provided' : q.containers === 'client' ? 'Please have your own glass containers ready' : '';
    const diet = c.diet.groups.map((g) => `${g.count} ${g.name.toLowerCase()}`).join(', ');
    $('#receipt').innerHTML = `<div class="r-paper">
      <div class="r-brand"><img src="${esc(settings.logo || 'receipt-logo.png')}" alt="${esc(settings.business || '')}" class="${settings.logo ? 'custom' : 'badge'}"></div>
      <div class="r-who">
        ${cl.name ? `<p class="r-name">${esc(cl.name)}</p>` : ''}
        ${cl.email || cl.phone ? `<p>${esc([cl.email, cl.phone].filter(Boolean).join(' · '))}</p>` : ''}
        <p>${esc([q.title, range].filter(Boolean).join(' · '))}</p>
        <p>${esc([plural(c.people, 'person', 'people') + (diet ? ` (${diet})` : ''), sched, `${plural(c.servings, 'serving')}${q.meals.length ? ' (' + q.meals.join(', ') + ')' : ''}`].join(' · '))}</p>
        <p class="r-qno">${esc(['Quote', q.number, niceDate(q.date)].filter(Boolean).join(' · '))}</p>
        ${String(q.intro || '').trim() ? `<p class="r-intro">${esc(q.intro.trim())}</p>` : ''}
      </div>
      <div class="r-lines">
        ${costs.join('')}
        ${c.tax > 0 ? line('Subtotal', money(c.subtotal)) + sub(`Sales tax ${c.taxPct}%`, money(c.tax)) : ''}
        ${line(headLabel, money(headAmt) + (c.tax > 0 && kk !== 'total' ? ' <small>before tax</small>' : ''), 'tot')}
        ${kk !== 'total' ? sub('Whole job', money(c.total)) : ''}
        ${q.showPerMeal !== false && kk !== 'meal' && c.servings > 0 ? sub('Per meal' + (c.tax > 0 ? ', before tax' : ''), money(c.views.meal)) : ''}
        ${depositOf(c) ? line(`Deposit (${depositOf(c).pct}%)`, money(depositOf(c).amount), 'dep') : ''}
      </div>
      ${(() => { const n = quoteNotes(); return containers || n ? `<div class="r-notes">${containers ? `<p class="r-cont">${esc(containers)}</p>` : ''}${n ? quoteNotesHtml() : ''}</div>` : ''; })()}
      <div class="r-foot">
        <p class="jp">いただきます!</p>
        ${settings.tagline ? `<p class="tag">${esc(settings.tagline)}</p>` : ''}
        <p class="sm">${[settings.email, settings.instagram].filter(Boolean).map(esc).join(' &nbsp;·&nbsp; ')}</p>
      </div>
    </div>`;
  }
  // Fetch the receipt logo early, so it's ready the first time she prints.
  const whenIdle = (fn, ms = 1500) => ('requestIdleCallback' in window ? requestIdleCallback(fn, { timeout: ms }) : setTimeout(fn, ms));
  // Logos used only in printouts: fetch them right away and keep them decoded, so the first PDF isn't missing them.
  const printLogos = ['receipt-logo.png', 'invoice-logo.png'].map((src) => { const img = new Image(); img.src = src; img.decode().catch(() => {}); return img; });
  /* Wait for every image in a printout (a fresh innerHTML has not loaded its logo yet; it would print blank). */
  async function imagesReady(root) {
    const imgs = root ? Array.from(root.querySelectorAll('img')) : [];
    await Promise.all(imgs.map(async (img) => {
      if (!(img.complete && img.naturalWidth)) await new Promise((res) => { img.addEventListener('load', res, { once: true }); img.addEventListener('error', res, { once: true }); setTimeout(res, 4000); });
      try { await img.decode(); } catch (e) { /* print anyway */ }
    }));
  }
  async function readyReceipt() {
    renderReceipt(lastCalc);
    // Wait for the logo too: an image that hasn't arrived yet prints as a blank space.
    const logo = $('#receipt .r-brand img');
    if (logo && !(logo.complete && logo.naturalWidth)) {
      await new Promise((res) => { logo.onload = logo.onerror = res; setTimeout(res, 4000); });
    }
    try { if (logo) await logo.decode(); } catch (e) { /* print anyway */ }
    // The receipt is built while hidden, so ask for its fonts by name (with the text they'll draw: the Japanese font arrives in pieces) before printing.
    try {
      const text = $('#receipt').textContent;
      await Promise.all([
        document.fonts.load("17pt 'Shrikhand'", text), document.fonts.load("21pt 'Potta One'", 'いただきます!'),
        document.fonts.load("italic 11pt 'Instrument Serif'", text), document.fonts.load("11pt 'Instrument Serif'", text),
        document.fonts.load("500 10pt 'Poppins'", text), document.fonts.load("600 10pt 'Poppins'", text),
      ]);
      await document.fonts.ready;
    } catch (e) { /* print anyway */ }
  }
  async function printReceipt() {
    await readyReceipt();
    const el = $('#receipt');
    document.documentElement.classList.add('print-receipt'); document.body.classList.add('print-receipt');
    // A receipt-sized page: 3.4 in wide, as tall as the receipt.
    el.style.cssText = 'display:block;position:absolute;left:-9999px;top:0'; // measure it off screen
    const h = Math.ceil((el.querySelector('.r-paper').getBoundingClientRect().height / 96) * 100 + 10) / 100;
    el.style.cssText = '';
    const st = document.createElement('style'); st.id = 'receiptPage'; st.textContent = `@page { size: 3.4in ${Math.max(4, h)}in; margin: 0; }`; document.head.appendChild(st);
    const old = document.title;
    document.title = ['Quote', q.client.name || q.title, q.number].filter(Boolean).join(' - ');
    const restore = () => { document.documentElement.classList.remove('print-receipt'); document.body.classList.remove('print-receipt'); st.remove(); document.title = old; window.removeEventListener('afterprint', restore); };
    window.addEventListener('afterprint', restore);
    window.print();
    setTimeout(restore, 1000);
  }
  /* Quick quote as a PNG: the same receipt, drawn at 4× (3.4 in wide → 1306 px) so it stays crisp on phones and when zoomed.
     Uses html-to-image (vendor/, MIT), loaded only when she asks for an image. On phones it opens the share sheet
     (Messages, Photos, AirDrop…); elsewhere it downloads. */
  let h2iP = null;
  const loadH2I = () => (window.htmlToImage ? Promise.resolve(window.htmlToImage) : (h2iP = h2iP || new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'vendor/html-to-image.js?v=1.11.13'; s.onload = () => res(window.htmlToImage); s.onerror = () => { h2iP = null; rej(new Error('image tool')); }; document.head.appendChild(s); })));
  async function receiptPng() {
    busy('Making the image…');
    try {
      const [h2i] = await Promise.all([loadH2I(), readyReceipt()]);
      const el = $('#receipt'); const paper = el.querySelector('.r-paper');
      el.style.cssText = 'display:block;position:fixed;left:-10000px;top:0;'; // laid out (so fonts and sizes are real) but off screen
      document.documentElement.classList.add('receipt-shot');
      let blob;
      try {
        const opts = { pixelRatio: 4, backgroundColor: '#ece8df', cacheBust: false };
        await h2i.toBlob(paper, opts); // first pass loads the fonts and images into the copy; the second one is the keeper
        blob = await h2i.toBlob(paper, opts);
      } finally { el.style.cssText = ''; document.documentElement.classList.remove('receipt-shot'); }
      if (!blob) throw new Error('empty image');
      const name = ['Quote', q.client.name || q.title, q.number].filter(Boolean).join(' - ').replace(/[\\/:*?"<>|]+/g, ' ').trim() + '.png';
      const file = new File([blob], name, { type: 'image/png' });
      done();
      if (navigator.canShare && matchMedia('(pointer: coarse)').matches && navigator.canShare({ files: [file] })) {
        try { await navigator.share({ files: [file], title: name.replace(/\.png$/, '') }); return; } catch (e) { if (e.name === 'AbortError') return; }
      }
      const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = name; document.body.appendChild(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      say(`Saved ${name}`);
    } catch (e) { done(); say("Couldn't make the image. Try the PDF instead.", true); console.warn(e); }
  }
  function renderDoc(c) {
    const doc = $('#doc');
    // Paper: olive (dark), pale lime like the badge (pale), or cream (light). Pale uses the cream paper's dark ink.
    doc.className = 'doc' + (q.theme === 'light' ? ' light' : q.theme === 'pale' ? ' light pale' : '');
    $$('.paper-dots [data-paper]').forEach((b) => { const on = (q.theme === 'light' || q.theme === 'pale' ? q.theme : 'dark') === b.dataset.paper; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
    document.documentElement.classList.toggle('paper-light', q.theme === 'light');
    document.body.classList.toggle('paper-light', q.theme === 'light');
    document.documentElement.classList.toggle('paper-pale', q.theme === 'pale');
    document.body.classList.toggle('paper-pale', q.theme === 'pale');
    const shown = q.photos.filter((p) => p.dataUrl);
    const useDefault = defaultCoverOn();
    const hero = useDefault ? { dataUrl: settings.coverImg } : shown[0]; const rest = useDefault ? shown : shown.slice(1);
    const named = (x) => (x.name || '').trim() || (x.desc || '').trim();
    const menuDays = q.days.map((d, i) => ({ name: dayName(d, i), dishes: orderedDishes(d).filter(named) })).filter((d) => d.dishes.length);
    const k = q.headline;
    const kk = k === 'week' && c.mode !== 'weeks' ? 'total' : k; // a job counted in days has no per-week price
    const meta = [q.client.name && 'Prepared for ' + q.client.name, niceDate(q.date), q.number && 'Quote ' + q.number].filter(Boolean).map(esc).join(' &nbsp;·&nbsp; ');
    const range = dateRange(c);
    const extrasLines = c.extraItems.map((x) => `<div><span>${esc(x.label || 'Materials & misc.')}</span><span>${money(x.amount)}</span></div>`).join('');
    const breakdown = q.showBreakdown ? `
        <div><span>Chef service: menu planning, shopping, prep and cooking</span><span>${money(c.service)}</span></div>
        ${c.groceries > 0 ? `<div><span>Groceries (estimate)</span><span>${money(c.groceries)}</span></div>` : ''}
        ${extrasLines}` : '';
    const dep = depositOf(c);
    const lines = (breakdown || c.tax > 0 || k !== 'total' || dep) ? `
      <div class="d-lines">
        ${breakdown}
        ${c.tax > 0 ? `<div><span>Subtotal</span><span>${money(c.subtotal)}</span></div><div><span>Sales tax ${c.taxPct}%</span><span>${money(c.tax)}</span></div>` : ''}
        <div class="tot"><span>Total</span><span>${money(c.total)}</span></div>
        ${dep ? `<div class="dep"><span>Deposit (${dep.pct}%)</span><span>${money(dep.amount)}</span></div>${dep.pct < 100 ? `<div class="bal"><span>Balance before service</span><span>${money(c.total - dep.amount)}</span></div>` : ''}` : ''}
      </div>` : '';
    const tagsOf = (x) => namedGroups().filter((g) => x.safe.indexOf(g.id) >= 0).map((g) => g.name.trim());
    // "Cooking for 5" with each dietary group on its own line underneath: "+ 1 vegetarian".
    const dietLine = c.diet.groups.length ? [`Cooking for ${c.people}`].concat(c.diet.groups.map((g) => `+ ${g.count} ${g.name.toLowerCase()}`)) : null;
    // Within a day, a meal label is printed once above the dishes that share it.
    const dayDishes = (dishes) => dishes.map((x, i) => {
      const meal = (x.meal || '').trim();
      const first = meal && (i === 0 || (dishes[i - 1].meal || '').trim().toLowerCase() !== meal.toLowerCase());
      return (first ? `<p class="d-meal">${esc(meal)}</p>` : '') + dishHtml(x);
    }).join('');
    const dishHtml = (x) => `
          <div class="d-item"><div><h3>${esc(x.name)}</h3>${x.desc ? `<p>${esc(x.desc)}</p>` : ''}${tagsOf(x).length ? `<p class="d-tags">${tagsOf(x).map(esc).join(' &nbsp;·&nbsp; ')}</p>` : ''}</div>${(x.size || '').trim() ? `<div class="p">${esc(x.size)}</div>` : ''}</div>`;
    const seasonalDays = q.days.map((d, i) => ({ name: dayName(d, i), note: String(seas(d).note || '').trim() })).filter((d) => d.note);
    const menuInner = c.seasonal
      ? `${q.seasonalNote ? `<p class="d-intro">${esc(q.seasonalNote)}</p>` : ''}${q.meals.length ? `<p class="d-meal">Each day: ${esc(q.meals.join(', '))}</p>` : ''}${seasonalDays.map((d) => `
        <div class="d-day">${q.days.length > 1 ? `<h4>${esc(d.name)}</h4>` : ''}<p class="d-note">${esc(d.note)}</p></div>`).join('')}`
      : menuDays.map((d) => `
        <div class="d-day">${q.days.length > 1 ? `<h4>${esc(d.name)}</h4>` : ''}${d.dishes.some((x) => (x.size || '').trim()) ? '<div class="d-cols"><span>Portion size</span></div>' : ''}${dayDishes(d.dishes)}</div>`).join('');
    const menu = (c.seasonal ? (q.seasonalNote || seasonalDays.length || q.meals.length) : menuDays.length) ? `<section class="d-sec"><h2>the menu</h2>${menuInner}
        ${c.mode === 'weeks' && c.weeks > 1 ? `<p class="d-repeat">Served every ${esc(q.schedule.weekdays.map((w) => WEEKDAYS[w]).filter(Boolean).join(', '))} for ${plural(c.weeks, 'week')}.</p>` : ''}
        ${c.mode === 'days' && c.built > 1 && c.serviceDays > c.built ? `<p class="d-repeat">These menus rotate over ${plural(c.serviceDays, 'cooking day')}.</p>` : ''}
        ${c.mode === 'days' && c.built === 1 && c.serviceDays > 1 ? `<p class="d-repeat">Served on ${plural(c.serviceDays, 'cooking day')}.</p>` : ''}</section>` : '';

    doc.innerHTML = `
    <table class="doc-frame">
      <thead><tr><td><div class="pad"></div></td></tr></thead>
      <tfoot><tr><td><div class="pad"></div></td></tr></tfoot>
      <tbody><tr><td>
        <div class="d-first">
        <div class="d-head"><img class="${settings.logo ? 'custom' : 'mono'}" src="${esc(logoSrc())}" alt="${esc(settings.business)}" onerror="this.replaceWith(Object.assign(document.createElement('div'),{className:'wordmark',textContent:this.alt}))"></div>
        <h1 class="d-title">${esc(q.title || 'Your menu')}</h1>
        ${range ? `<p class="d-dates">${esc(range)}</p>` : ''}
        ${meta ? `<p class="d-meta">${meta}</p>` : ''}
        ${dietLine ? `<p class="d-diet">${dietLine.map(esc).join('<br>')}</p>` : ''}
        ${q.intro ? `<p class="d-intro">${esc(q.intro)}</p>` : ''}
        ${hero ? `<div class="d-hero"><img src="${hero.dataUrl}" alt=""></div>` : ''}
        <div class="d-foot d-foot-first">
          <div>
            <p class="jp">いただきます!</p>
            ${settings.tagline ? `<p>${esc(settings.tagline)}</p>` : ''}
            <p class="sm">${[settings.email, settings.instagram].filter(Boolean).map(esc).join(' &nbsp;·&nbsp; ')}</p>
          </div>
        </div>
        </div>
        ${menu}
        ${rest.length ? `<div class="d-gallery">${rest.map((p) => { const cap = (p.caption || '').trim() || (p.dish || '').trim(); return `<figure><img src="${p.dataUrl}" alt="${esc(cap)}">${cap ? `<figcaption>${esc(cap)}</figcaption>` : ''}</figure>`; }).join('')}</div>` : ''}
        <section class="d-sec">
          <h2>the price</h2>
          <div class="d-price">
            <span class="amt">${moneyShort(kk === 'total' ? c.total : c.views[kk])}</span>${PER[kk] ? `<span class="per">${PER[kk]}</span>` : ''}
            <p class="basis">${esc(basisText(c))}${c.tax > 0 && kk !== 'total' ? ' · before tax' : ''}</p>
            ${q.showPerMeal !== false && kk !== 'meal' && c.servings > 0 ? `<p class="per-meal">${money(c.views.meal)} per meal${c.tax > 0 ? ' before tax' : ''} · ${plural(c.servings, 'meal')}</p>` : ''}
          </div>
          ${lines}
        </section>
        ${detailsSection()}
        <div class="d-foot${settings.footerImg ? ' with-img' : ''}">
          ${settings.footerImg ? `<img class="d-foot-img" src="${settings.footerImg}" alt="">` : ''}
          <div>
            <p class="jp">いただきます!</p>
            ${settings.tagline ? `<p>${esc(settings.tagline)}</p>` : ''}
            <p class="sm">${[settings.email, settings.instagram].filter(Boolean).map(esc).join(' &nbsp;·&nbsp; ')}</p>
          </div>
        </div>
      </td></tr></tbody>
    </table>`;
  }

  /* Topline dates. One cooking day: just the start date. More than one: start to end. */
  const longDate = (iso, weekday) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString('en-US', Object.assign({ month: 'long', day: 'numeric', year: 'numeric' }, weekday ? { weekday: 'long' } : {})); };
  const multiDay = (c) => c.serviceDays > 1;
  function dateRange(c) {
    const s = q.start, e = multiDay(c) ? q.end : '';
    if (!s) return '';
    if (!e || e === s || e < s) return longDate(s, !multiDay(c));
    const [sy, sm] = s.split('-'); const [ey, em] = e.split('-');
    const start = longDate(s).replace(/, \d{4}$/, '');
    if (sy === ey && sm === em) return `${start} – ${Number(e.split('-')[2])}, ${ey}`;
    if (sy === ey) return `${start} – ${longDate(e)}`;
    return `${longDate(s)} – ${longDate(e)}`;
  }

  /* ---------- invoices as PDFs ---------- */
  const SERVICE_LINE = 'Chef service: menu planning, shopping, prep and cooking';
  /* Same lines as the invoice doc (see createInvoice in Code.gs). */
  function invoiceLines(s, breakdown) {
    if (!breakdown) return [[SERVICE_LINE, s.subtotal, 1, s.subtotal]];
    // Same as the invoice doc (Code.gs invoiceLines_): markup folded into each line, never its own line.
    const c2 = (x) => Math.round(x * 100) / 100;
    const labor = +s.labor || 0, hours = +s.hours || 0, groceries = +s.groceries || 0;
    const xs = (s.extrasLines || []).map((x) => [x.label, +x.amount || 0]); const xTot = xs.reduce((a, x) => a + x[1], 0);
    const mg = groceries > 0 ? (+s.markupGroceries || 0) : 0, me = xTot > 0 ? (+s.markupExtras || 0) : 0;
    let rest = c2((+s.service || 0) - labor - mg - me), g = c2(groceries + mg), left = me;
    const ex = xs.map((x, i) => { const m = i === xs.length - 1 ? c2(left) : c2(me * x[1] / xTot); left -= m; return [x[0], c2(x[1] + m)]; });
    const out = [];
    if (labor > 0) {
      const T = c2(labor + rest), r = hours > 0 ? c2(T / hours) : 0;
      out.push(hours > 0 && Math.abs(c2(r * hours) - T) < 0.005 ? [SERVICE_LINE, r, hours, T] : [SERVICE_LINE + (hours > 0 ? ` (${hours} hrs)` : ''), T, 1, T]);
      rest = 0;
    }
    if (Math.abs(rest) >= 0.005 && groceries > 0) { g = c2(g + rest); rest = 0; }
    if (Math.abs(rest) >= 0.005 && ex.length) { ex[0][1] = c2(ex[0][1] + rest); rest = 0; }
    if (Math.abs(rest) >= 0.005) out.push([SERVICE_LINE, rest, 1, rest]);
    if (groceries > 0) out.push(['Groceries', g, 1, g]);
    ex.forEach((x) => out.push([x[0], x[1], 1, x[1]]));
    return out;
  }
  const shortDate = (iso) => { if (!iso) return ''; const [y, m, d] = iso.split('-'); return `${m}.${d}.${y}`; };
  const addDays = (iso, n) => { const [y, m, d] = iso.split('-').map(Number); const t = new Date(y, m - 1, d + n); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`; };
  function renderInvoice(doc) {
    const lines = doc.lines.map((l) => `<tr><td>${esc(l[0])}</td><td>${money(l[1])}</td><td>${+Number(l[2]).toFixed(2)}</td><td>${money(l[3])}</td></tr>`).join('');
    const client = doc.client || {};
    $('#invoiceDoc').innerHTML = `
      <div class="inv-top"><h1>INVOICE</h1><div class="inv-biz"><img class="inv-logo" src="invoice-logo.png" alt=""><b>${esc(settings.business)}</b>${settings.address ? `<span class="inv-addr">${esc(settings.address)}</span>` : ''}<span>${esc(settings.email || '')}</span></div></div>
      <div class="inv-meta">
        <div><h3>Issued to:</h3><p>${esc([client.name, client.address, client.email, client.phone].filter(Boolean).join('\n') || '—')}</p></div>
        <dl>
          <dt>Invoice no:</dt><dd>${esc(doc.number)}</dd>
          <dt>Date:</dt><dd>${esc(shortDate(doc.date))}</dd>
          <dt>Due date:</dt><dd>${esc(shortDate(doc.due))}</dd>
          ${doc.quote ? `<dt>Quote:</dt><dd>${esc(doc.quote)}</dd>` : ''}
          ${doc.dates ? `<dt>Service dates:</dt><dd>${esc(doc.dates)}</dd>` : ''}
        </dl>
      </div>
      <table>
        <thead><tr><th>Description</th><th>Rate</th><th>Qty</th><th>Total</th></tr></thead>
        <tbody>${lines}
          <tr class="tot sub"><td>Subtotal</td><td></td><td></td><td>${money(doc.subtotal)}</td></tr>
          <tr class="tot"><td></td><td></td><td class="lbl">Tax${doc.taxPct ? ' ' + doc.taxPct + '%' : ''}</td><td>${money(doc.tax)}</td></tr>
          <tr class="tot grand"><td></td><td></td><td>Total</td><td>${money(doc.total)}</td></tr>
          ${doc.deposit ? `<tr class="tot"><td></td><td></td><td class="lbl">Deposit received${doc.depositOn ? ' ' + esc(shortDate(doc.depositOn)) : ''}</td><td>−${money(doc.deposit)}</td></tr><tr class="tot grand"><td></td><td></td><td>Amount due</td><td>${money(Math.max(0, doc.total - doc.deposit))}</td></tr>` : ''}
          ${(() => { const i = (q.invoiceInfo || []).find((x) => x.number === doc.number); if (!i || !(isPaidInv(i) || isPartly(i))) return ''; const due = Math.max(0, doc.total - (doc.deposit || 0)); const got = i.amountPaid != null && i.amountPaid !== '' ? Number(i.amountPaid) : due;
            return `<tr class="tot paid"><td></td><td></td><td class="lbl">Paid${i.paidOn ? ' ' + esc(shortDate(i.paidOn)) : ''}</td><td>${money(got)}</td></tr>${got > due + 0.005 ? `<tr class="tot"><td></td><td></td><td class="lbl">Includes tip</td><td>${money(got - due)}</td></tr>` : `<tr class="tot"><td></td><td></td><td class="lbl">Balance due</td><td>${money(Math.max(0, due - got))}</td></tr>`}`; })()}
        </tbody>
      </table>
      <div class="inv-pay"><h3>Payment info:</h3><p>${esc(settings.payment || 'Payment details to follow.')}</p></div>
      <p class="inv-thanks">Thank you. いただきます!</p>`;
  }
  async function printInvoice(number) {
    const doc = (q.invoiceDocs || {})[number]; if (!doc) return;
    renderInvoice(doc);
    await imagesReady($('#invoiceDoc'));
    const old = document.title;
    document.title = [settings.business, 'Invoice', number, (doc.client || {}).name].filter(Boolean).join(' - ');
    document.documentElement.classList.add('print-invoice'); document.body.classList.add('print-invoice');
    const restore = () => { document.documentElement.classList.remove('print-invoice'); document.body.classList.remove('print-invoice'); document.title = old; window.removeEventListener('afterprint', restore); };
    window.addEventListener('afterprint', restore);
    window.print();
    setTimeout(restore, 1000);
  }

  /* ---------- chef prep sheet ---------- */
  const shopLines = () => (q.shopText || '').split(/[\n;]/).map((l) => l.trim()).filter(Boolean); // one item per line, or separated by semicolons
  const normLine = (l) => l.trim().toLowerCase();
  const isTicked = (l) => (q.shopTicked || []).indexOf(normLine(l)) >= 0;
  function renderPrep(c) {
    const range = dateRange(c);
    const meta = [q.client.name, q.number, range].filter(Boolean).map(esc).join(' &nbsp;·&nbsp; ');
    const schedule = c.mode === 'weeks' ? `${q.schedule.weekdays.map((w) => WEEKDAY_SHORT[w]).filter(Boolean).join(', ')} × ${plural(c.weeks, 'week')}` : (c.built > 1 ? `${plural(c.built, 'menu')} rotating` : '');
    const diet = c.diet.groups.length
      ? c.diet.groups.map((g) => `<div class="alert"><b>${g.count}</b><span>${esc(g.name)}</span></div>`).join('') + (c.diet.open ? `<div><b>${c.diet.open}</b><span>no restrictions</span></div>` : '')
      : '<div class="none">No dietary restrictions</div>';
    const groupNames = (ids) => namedGroups().filter((g) => (ids || []).indexOf(g.id) >= 0).map((g) => g.name.trim()).join(', ');
    const days = q.days.map((d, i) => {
      const t = c.dayTotals[i] || {}; if (!t.uses) return '';
      const head = `<h2>${esc(dayName(d, i))}<small>${t.uses > 1 ? `served ${t.uses}× · ` : ''}prep ${hrs(t.prep)} · cooking ${hrs(t.cook)} · groceries ${money(t.groceries)}</small></h2>`;
      let body;
      if (c.seasonal) {
        const s = seas(d); const portions = Number(s.portions) || c.people;
        body = `${s.note ? `<p class="p-note">${esc(s.note)}</p>` : ''}<table class="p-table"><thead><tr><th>Meal</th><th style="text-align:right">Portions</th>${c.diet.groups.map((g) => `<th style="text-align:right">${esc(g.name)}</th>`).join('')}</tr></thead><tbody>${q.meals.map((m) => `<tr><td class="meal">${esc(m)}</td><td class="num">${portions}</td>${c.diet.groups.map((g) => `<td class="num">${s.safe && s.safe[g.id] !== undefined && s.safe[g.id] !== '' ? Number(s.safe[g.id]) : g.count}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
      } else {
        const rows = orderedDishes(d).filter((x) => (x.name || '').trim());
        let lastMeal = null;
        body = rows.length ? `<table class="p-table"><colgroup><col class="c-meal"><col class="c-dish"><col class="c-size"><col class="c-num"><col class="c-safe"><col class="c-gro"></colgroup><thead><tr><th>Meal</th><th>Dish</th><th>Portion size</th><th style="text-align:right">Portions</th><th>Safe for</th><th style="text-align:right;white-space:nowrap">Target grocery<br>budget</th></tr></thead><tbody>${rows.map((x) => {
          const meal = mealInList(x.meal) || '—'; const show = meal !== lastMeal; lastMeal = meal;
          return `<tr><td class="meal">${show ? esc(meal) : ''}</td><td>${esc(x.name)}${x.desc ? `<br><span class="muted">${esc(x.desc)}</span>` : ''}</td><td>${esc(x.size || '')}</td><td class="num">${Number(x.portions) || c.people}</td><td>${esc(groupNames(x.safe))}</td><td class="muted" style="text-align:right">${Number(x.groceries) ? money(Number(x.groceries)) : ''}</td></tr>`;
        }).join('')}</tbody></table>` : '<p class="p-note">No dishes named for this day yet.</p>';
      }
      const warn = t.coverage && t.coverage.issues.length ? `<p class="p-warn">Check: ${t.coverage.issues.map(esc).join(' · ')}</p>` : '';
      return `<section class="p-sec">${head}${body}${warn}</section>`;
    }).join('');
    const lines = shopLines();
    const list = lines.length
      ? lines.map((l) => `<li class="${isTicked(l) ? 'done' : ''}"><span class="box">${isTicked(l) ? '✓' : ''}</span><span>${esc(l)}</span></li>`).join('')
      : Array.from({ length: 16 }, () => '<li class="blank"><span class="box"></span><span></span></li>').join('');
    $('#prep').innerHTML = `
    <table class="doc-frame">
      <thead><tr><td><div class="pad"></div></td></tr></thead>
      <tfoot><tr><td><div class="pad"></div></td></tr></tfoot>
      <tbody><tr><td>
        <div class="p-head">
          <div><p class="p-kicker">Chef prep sheet · for the kitchen, not the client</p><h1>${esc(q.title || 'Untitled job')}</h1>${meta ? `<p class="p-meta">${meta}</p>` : ''}</div>
          <img src="${esc(logoSrc())}" alt="" onerror="this.remove()">
        </div>
        <div class="p-stats">
          <div><b>${c.people}</b><span>guests</span></div>
          <div><b>${c.mealsPerDay}</b><span>meals a day</span><small>${esc(q.meals.join(', '))}</small></div>
          <div><b>${c.serviceDays}</b><span>cooking days</span>${schedule ? `<small>${esc(schedule)}</small>` : ''}</div>
          <div><b>${c.servings}</b><span>meals in all</span></div>
        </div>
        <div class="p-diet">${diet}</div>
        ${days}
        <section class="p-sec"><h2>Grocery list<small>${lines.length ? plural(lines.length, 'item') + ' · ' : ''}estimated ${money(c.groceries)} for the job</small></h2><ul class="p-check">${list}</ul></section>
      </td></tr></tbody>
    </table>`;
  }

  function renderBrand() {
    const fx = settings.fx || 'shimmer-spin';
    document.body.className = document.body.className.replace(/\bfx-\S+/g, '').trim();
    if (fx !== 'none') document.body.classList.add('fx-' + fx);
    // Letters are separate (for the animations); each word is kept together so a line can only break between words.
    let n = 0;
    const letters = String(settings.business || '').split(/( +)/).filter((w) => w !== '').map((w) => (/^ +$/.test(w) ? Array.from(w).map(() => `<i style="--i:${n++}"> </i>`).join('') : `<span class="wm-w">${Array.from(w).map((ch) => `<i style="--i:${n++}">${esc(ch)}</i>`).join('')}</span>`)).join('');
    $('#brand').innerHTML =
      `<span class="pchan" title="Hi from P-Chan"><img src="${esc(logoSrc())}" alt="" onerror="this.remove()"><span class="puff"></span><span class="puff"></span><span class="puff"></span></span>` +
      `<span class="wm-wrap"><span class="wm" aria-label="${esc(settings.business)}">${letters}</span><span class="spark">✦</span><span class="spark">✦</span><span class="spark">✧</span></span><small>quote builder</small>`;
  }

  let lastCalc = null;
  function refresh() {
    const c = (lastCalc = WKCalc.calc(q));
    // End date: follows the start date and the repeat until she types her own.
    const multi = multiDay(c);
    $('#endWrap').hidden = !multi;
    const sug = WKCalc.suggestEnd(q, c);
    const endIn = $('[data-k="end"]');
    if (q.endAuto !== false && multi && sug && q.end !== sug) { q.end = sug; if (document.activeElement !== endIn) endIn.value = sug; }
    const notes = q.start ? WKCalc.dateNotes(q, c) : [];
    const lines = [];
    if (q.start && multi && !q.end) lines.push('Add an end date; the job has more than one cooking day.');
    if (q.start && q.end && multi && q.endAuto !== false && sug) lines.push(`End date set from the repeat. Change it if you need to.`);
    if (q.endAuto === false && multi && sug && q.end !== sug) lines.push(`<button type="button" class="linkbtn" data-auto-end>Use ${esc(longDate(sug))}</button>, worked out from the repeat.`);
    const dh = $('#dateHint');
    dh.className = 'hint' + (notes.length ? ' soft' : '');
    dh.innerHTML = notes.map(esc).concat(lines).join(' ') || (q.start ? `Shown at the top of the quote and invoice: ${esc(dateRange(c))}.` : '');
    // "Apply to all days": one menu serves every cooking day. Off means each cooking day has its own menu.
    const weeksMode = c.mode === 'weeks';
    $('#applyAllWrap').hidden = !(weeksMode ? (q.schedule.weekdays.length > 1 || q.schedule.same) : c.serviceDays > 1);
    $('#applyAll').checked = sameEveryDay();
    $('#applyAllWrap .switch-text').textContent = weeksMode ? 'Same cost & portions every day' : 'Apply to all days';
    // The template day's name says what it is.
    const tplOn = q.days.length === 1 && c.serviceDays > 1 && (weeksMode ? q.schedule.same : true);
    const want = tplOn ? ALL_DAYS : (q.days.length === 1 && q.days[0].label === ALL_DAYS ? (weeksMode && q.days[0].weekday != null ? WEEKDAYS[q.days[0].weekday] : 'Day 1') : null);
    if (want && isDefaultLabel(q.days[0].label) && q.days[0].label !== want) { q.days[0].label = want; const l = $('#days .day-label'); if (l && document.activeElement !== l) l.value = want; }
    const rh = $('#rotationHint');
    rh.className = 'hint' + (c.unserved ? ' warn' : '');
    rh.innerHTML = c.unserved
      ? esc(`You've built ${plural(c.built, 'menu day')} but the job has ${plural(c.serviceDays, 'cooking day')}, so ${plural(c.unserved, 'day')} won't be served or priced. Raise the number of days above.`)
      : esc(rotationText(c)) + (c.mode === 'days' && c.built > 1 && c.serviceDays > c.built ? ` <button type="button" class="linkbtn" data-copy-forward>Give each of the ${c.serviceDays} days its own menu</button>` : '');
    $('#servingsHint').textContent = c.mealsPerDay
      ? `${plural(c.mealsPerDay, 'meal')} per person a day (${q.meals.join(', ')}): ${plural(c.serviceDays, 'cooking day')} and ${plural(c.servings, 'meal')} in all.`
      : 'Tick at least one meal so the per-meal price and the coverage check can work.';
    const gh = $('#groupHint'); gh.className = 'hint';
    if (c.diet.over) { gh.className = 'status err'; gh.textContent = `The groups add up to ${c.diet.restricted}, more than ${plural(c.people, 'person', 'people')}.`; }
    else gh.textContent = c.diet.groups.length ? `${plural(c.diet.open, 'person', 'people')} with no restrictions.` : '';
    renderMarkupHint(c); syncGroceryRows(); renderDayFigures(c); renderGroceryFigures(c); renderSummary(c); renderDoc(c); saveDraft(); renderSaveFab();
    // Duplicating only makes sense when the job has more than one cooking day.
    // Containers: who brings them, and the per-meal charge when it's the chef.
    $$('#containersSeg [data-cont]').forEach((b) => { const on = b.dataset.cont === q.containers; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
    $('#containerFeeWrap').hidden = q.containers !== 'chef';
    $('#containerNote').textContent = q.containers === 'chef' ? (c.containerLine ? `${money(c.containerLine.amount)} for ${plural(c.servings, 'meal')}, added to materials & misc.` : 'Set a charge per meal.') : q.containers === 'client' ? 'The quote asks the client to have glass containers ready.' : 'Not stated on the quote yet.';
    const jt = $('[data-k="jobType"]'); if (jt && document.activeElement !== jt) jt.value = jobType(c);
    $('#jobTypeHint').textContent = q.jobType ? '' : 'Set from the schedule. Pick one to override.';
    const inc = $('#includesNote'); const rec = jobType(c) === 'recurring';
    if (document.activeElement !== inc) inc.value = includesText();
    const own = rec && typeof q.recurringNote === 'string';
    $('#includesHint').innerHTML = rec
      ? (own ? 'Changed for this quote. <button type="button" class="mini" id="includesReset">Use the standard note</button>' : 'Your standard recurring note from Settings. Type in the box to change it for this quote.')
      : 'Write what this one-off job includes. It prints in the details on the quote.';
    const single = c.serviceDays <= 1;
    $$('#days [data-dup]').forEach((b) => (b.hidden = single));
    // One cooking day: no extra days to add; a past day fills this one instead.
    $('#addDay').hidden = single || (weeksMode && !!q.schedule.same);
    $('#addPastDay').textContent = single && q.days.length === 1 ? 'Fill from a past quote' : 'Copy day from past quote';
  }
  /* Unsaved changes: the quote as last saved to (or opened from) the sheet, compared with now. Invoices come from the sheet, so they don't count. */
  const LS_SAVED = 'wk.savedSig.v1';
  const SIG_SKIP = { invoices: 1, invoiceInfo: 1, invoiceDocs: 1, closed: 1 };
  // Keys sorted, so a quote reloaded from storage (keys in another order) still matches.
  const quoteSig = () => JSON.stringify(q, (k, v) => {
    if (SIG_SKIP[k] || k === 'dataUrl') return undefined;
    if (v && typeof v === 'object' && !Array.isArray(v)) return Object.keys(v).sort().reduce((o, x) => ((o[x] = v[x]), o), {});
    return v;
  });
  let savedSig = localStorage.getItem(LS_SAVED);
  function markSaved() { savedSig = quoteSig(); try { localStorage.setItem(LS_SAVED, savedSig); } catch (e) { /* storage full: the warning may be over-cautious */ } renderSaveFab(); }
  const isDirty = () => savedSig !== null && quoteSig() !== savedSig;
  const FLOPPY = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M4 4.5A1.5 1.5 0 0 1 5.5 3h11.1L21 7.4v11.1a1.5 1.5 0 0 1-1.5 1.5h-14A1.5 1.5 0 0 1 4 18.5z"/><path d="M8 3v5h7V3"/><rect x="7.5" y="13" width="9" height="7" rx="0.6"/><path d="M12.5 4.8v1.6" stroke-linecap="round"/></svg>';
  function renderSaveFab() {
    const b = $('#btnSave'); if (!b) return;
    const dirty = isDirty();
    b.hidden = !settings.url || (!dirty && !q.number);
    b.classList.toggle('dirty', dirty);
    b.disabled = !dirty && !!q.number;
    const label = dirty ? 'Save to Google Sheet' : `Saved${q.number ? ' as ' + esc(q.number) : ''}`;
    b.innerHTML = `<span class="fab-ico" aria-hidden="true">${FLOPPY}<span class="${dirty ? 'fab-dot' : 'fab-ok'}"></span></span><span class="fab-text">${label}</span>`;
    b.setAttribute('aria-label', label.replace(/<[^>]+>/g, ''));
    b.title = dirty ? '' : 'Everything is saved to the Google Sheet'; // when there are changes, hovering shows the summary instead
  }
  /* Hovering the save button: what's changed since the last save, in plain words. */
  const CHANGE_GROUPS = [
    ['Client details', ['client']], ['Title & intro', ['title', 'intro']], ['Dates & schedule', ['date', 'start', 'end', 'endAuto', 'schedule']],
    ['People & dietary groups', ['people', 'groups', 'meals']], ['Menu', ['days', 'menuMode', 'seasonalNote']],
    ['Rate, markup & tax', ['rate', 'markupPct', 'markupOn', 'taxPct', 'taxOn']], ['Materials & misc.', ['extras', 'containers', 'containerFee']],
    ['Shopping list', ['shop', 'shopText', 'shopView']], ['Spending', ['actuals']], ['Hours worked', ['actualHours', 'hoursByDay']],
    ['Photos', ['photos']], ['Notes', ['notes']],
  ];
  function changeSummary() {
    let old = null; try { old = savedSig ? JSON.parse(savedSig) : null; } catch (e) { old = null; }
    const now = JSON.parse(quoteSig());
    const head = `<b>${q.number ? esc(q.number) : 'New quote'}${q.client.name ? ' · ' + esc(q.client.name) : ''}</b>`;
    if (!old) return `${head}<p>Saves this quote to the sheet${q.number ? '' : ' and gives it a number'}.</p>`;
    const same = (k) => JSON.stringify(old[k]) === JSON.stringify(now[k]);
    const known = new Set(CHANGE_GROUPS.flatMap((g) => g[1]));
    const items = [];
    CHANGE_GROUPS.forEach(([label, keys]) => {
      if (keys.every(same)) return;
      let detail = '';
      if (label === 'Client details') detail = ['name', 'email', 'phone', 'address'].filter((k) => ((old.client || {})[k] || '') !== ((now.client || {})[k] || '')).join(', ');
      if (label === 'Menu') {
        const od = old.days || [], nd = now.days || [];
        const added = nd.filter((d) => !od.some((x) => x.id === d.id)).length, removed = od.filter((d) => !nd.some((x) => x.id === d.id)).length;
        const edited = nd.map((d, i) => ({ d, i })).filter(({ d }) => { const o = od.find((x) => x.id === d.id); return o && JSON.stringify(o) !== JSON.stringify(d); }).map(({ d, i }) => dayName(d, i));
        detail = [added && plural(added, 'day') + ' added', removed && plural(removed, 'day') + ' removed', edited.length && (edited.length > 3 ? plural(edited.length, 'day') : edited.join(', ')) + ' edited'].filter(Boolean).join('; ');
      }
      if (label === 'People & dietary groups' && old.people !== now.people) detail = `${old.people} → ${now.people} people`;
      if (label === 'Photos') { const a = (old.photos || []).length, b = (now.photos || []).length; if (a !== b) detail = `${a} → ${b}`; }
      if (label === 'Spending') { const s = (x) => (x.actuals || []).reduce((t, r) => t + (Number(r.amount) || 0), 0); if (s(old) !== s(now)) detail = `${money(s(old))} → ${money(s(now))}`; }
      items.push(`<li>${label}${detail ? `<small>${esc(detail)}</small>` : ''}</li>`);
    });
    const other = Object.keys(Object.assign({}, old, now)).filter((k) => !known.has(k) && !same(k));
    if (other.length) items.push('<li>Quote PDF and other settings</li>');
    let totals = '';
    try { const a = WKCalc.calc(migrate(old)).total, b = (lastCalc || WKCalc.calc(q)).total; if (Math.abs(a - b) >= 0.005) totals = `<p class="ss-total">Quote total ${money(a)} → <b>${money(b)}</b></p>`; } catch (e) { /* older saved copy: skip the total */ }
    return `${head}${items.length ? `<ul>${items.join('')}</ul>` : '<p>Small changes.</p>'}${totals}<p class="ss-foot">Click to save to the Google Sheet${q.number ? ` (updates ${esc(q.number)})` : ''}.</p>`;
  }
  (function () {
    const b = $('#btnSave'); const pop = document.createElement('div'); pop.className = 'save-summary'; pop.id = 'saveSummary'; pop.hidden = true; pop.setAttribute('role', 'tooltip'); document.body.appendChild(pop);
    const show = () => { if (!b.classList.contains('dirty')) return; pop.innerHTML = changeSummary(); pop.hidden = false; b.setAttribute('aria-describedby', 'saveSummary'); };
    const hide = () => { pop.hidden = true; };
    b.addEventListener('mouseenter', show); b.addEventListener('focus', show);
    b.addEventListener('mouseleave', hide); b.addEventListener('blur', hide); b.addEventListener('click', hide);
  })();
  window.addEventListener('beforeunload', (e) => { if (settings.url && isDirty()) { e.preventDefault(); e.returnValue = ''; } });
  /* Unsaved changes: save them to the sheet first, clear them, or stay. Resolves true when it's fine to carry on. */
  function okToLeave(what) {
    if (!settings.url || !isDirty()) return Promise.resolve(true);
    const dlg = $('#dlgUnsaved');
    $('#unsavedWhat').textContent = `${q.number ? q.number : 'This quote'}${q.client.name ? ' for ' + q.client.name : ''} has changes that aren't in the Google Sheet yet. Save them before you ${what}?`;
    $('#unsavedStatus').textContent = ''; $('#unsavedStatus').className = 'status';
    dlg.showModal();
    return new Promise((resolve) => {
      const finish = (ok) => { dlg.removeEventListener('close', onClose); $('#unsavedSave').onclick = $('#unsavedDiscard').onclick = null; if (dlg.open) dlg.close('done'); resolve(ok); };
      const onClose = () => { if (dlg.returnValue !== 'done') finish(false); };
      dlg.returnValue = ''; dlg.addEventListener('close', onClose);
      $('#unsavedDiscard').onclick = () => finish(true);
      $('#unsavedSave').onclick = async () => {
        const btn = $('#unsavedSave'); btn.disabled = true; busy('Saving to the Google Sheet…');
        try { const r = await saveToSheet(); done(); refresh(); say(`Saved as ${esc(r.number)}.`, false, true); btn.disabled = false; finish(true); }
        catch (err) { done(); btn.disabled = false; $('#unsavedStatus').className = 'status err'; $('#unsavedStatus').textContent = err.message; }
      };
    });
  }

  function saveDraft() {
    if (!writeJSON(LS_DRAFT, q)) {
      // Photos can exceed browser storage; keep the draft without the image data.
      writeJSON(LS_DRAFT, Object.assign({}, q, { photos: q.photos.map((p) => ({ id: p.id, driveId: p.driveId, caption: p.caption, dish: p.dish || '', dataUrl: '' })) }));
    }
  }
  /* A small spinning P-Chan at the bottom of the screen while the app waits on the sheet. Nested calls are counted. */
  let busyCount = 0;
  function busy(text) { busyCount++; $('#busyText').textContent = text; $('#busy').hidden = false; }
  function busyText(text) { if (busyCount) $('#busyText').textContent = text; }
  function done() { busyCount = Math.max(0, busyCount - 1); if (!busyCount) $('#busy').hidden = true; }
  const LOADER = (text) => `<div class="loading-row"><span class="busy-ico" aria-hidden="true"></span>${esc(text)}</div>`;
  /* Invoices as the sheet records them: [{ number, status }]. */
  function setInvoices(list) {
    q.invoiceInfo = Array.isArray(list) ? list : [];
    q.invoices = q.invoiceInfo.map((i) => i.number);
  }
  const invoiceText = () => (q.invoiceInfo && q.invoiceInfo.length ? q.invoiceInfo.map((i) => `${i.number} (${i.status.toLowerCase()})`) : q.invoices).join(', ');
  /* Bring this quote's number and invoices in line with the sheet: someone may have edited or deleted rows there. */
  async function syncStatus() {
    if (!settings.url || !q.number) return;
    try {
      const r = await api('quoteStatus', { id: q.id });
      const before = JSON.stringify([q.number, q.invoiceInfo]);
      q.number = r.number; setInvoices(r.invoices);
      if (JSON.stringify([q.number, q.invoiceInfo]) !== before) refresh(); // includes statuses changed in the sheet
    } catch (e) { /* older sheet script: keep what we have */ }
  }

  function say(msg, isErr, html) {
    const el = $('#status'); if (!el) return;
    el.className = 'status' + (isErr ? ' err' : '');
    if (html) el.innerHTML = msg; else el.textContent = msg;
  }

  /* ---------- Google Sheet (Apps Script web app) ---------- */
  async function api(action, payload) {
    if (!settings.url) throw new Error('Add the web app URL in Settings first.');
    // Sent as text/plain on purpose: it avoids a CORS preflight, which Apps Script cannot answer.
    const res = await fetch(settings.url, { method: 'POST', body: JSON.stringify(Object.assign({ key: settings.key, action }, payload || {})), redirect: 'follow' });
    let out;
    try { out = await res.json(); } catch (e) { throw new Error('The sheet did not answer. Check the web app URL and that it is deployed for "Anyone".'); }
    if (!out.ok) throw new Error(out.error || 'Something went wrong on the sheet side.');
    return out;
  }
  function summaryForSheet(c) {
    return {
      servings: c.servings, serviceDays: c.serviceDays, hours: c.hours, rate: c.rate, labor: c.labor,
      hoursActual: (hoursActual(c) || {}).act || 0, billAt: (() => { const b = billOf(); return `Groceries ${b.groceries} · Labor ${b.labor}`; })(), // as worked / as picked
      markupPct: c.markupPct, markup: c.markup, markupGroceries: (c.markupParts && c.markupParts.groceries) || 0, markupExtras: (c.markupParts && c.markupParts.extras) || 0, service: c.service, groceries: c.groceries, extras: c.extras,
      subtotal: c.subtotal, taxPct: c.taxPct, tax: c.tax, total: c.total,
      perMeal: c.views.meal, perPerson: c.views.person, perDay: c.views.day, perWeek: c.views.week,
      menu: q.menuMode === 'seasonal'
        ? 'Simple menu' + q.days.map((d, i) => (seas(d).note ? ` | ${dayName(d, i)}: ${seas(d).note}` : '')).join('')
        : q.days.map((d, i) => { const names = d.dishes.map((x) => x.name).filter(Boolean); return names.length ? `${dayName(d, i)}: ${names.join(', ')}` : ''; }).filter(Boolean).join(' | '),
      dates: dateRange(c),
      extrasLines: c.extraItems.map((x) => ({ label: x.label || 'Materials & misc.', amount: x.amount })),
      // What she actually spent, for the Quotes columns and the Spending tab.
      spent: c.actual.total, spentEstimate: c.actual.estimate,
      extrasSpent: c.extrasActual.total, extrasSpentEstimate: c.extrasActual.estimate,
      hoursActual: (hoursActual(c) || {}).act || '',
      spending: c.actual.lines.concat(c.extrasActual.lines).map((l) => { const a = q.actuals.find((x) => x.id === l.id) || {}; const o = coverOptions().find((x) => x.v === (a.covers || 'job')); return { id: l.id, amount: l.amount, estimate: l.estimate, covers: o ? o.label : 'Whole job', note: a.note || '' }; }),
    };
  }
  /* The copy stored in the sheet: no image data, and the day count the sheet's columns expect. */
  function leanQuote() {
    const c = lastCalc || WKCalc.calc(q);
    return Object.assign({}, q, { daysPerWeek: c.mode === 'weeks' ? c.daysPerWeek : c.serviceDays, weeks: c.mode === 'weeks' ? c.weeks : 1, mealsPerDay: q.meals.length, photos: q.photos.map((p) => ({ id: p.id, driveId: p.driveId, caption: p.caption, dish: p.dish || '' })) });
  }
  async function saveToSheet() {
    const todo = q.photos.filter((p) => p.dataUrl && !p.driveId);
    for (let i = 0; i < todo.length; i++) {
      say(`Uploading photo ${i + 1} of ${todo.length}…`); busyText(`Uploading photo ${i + 1} of ${todo.length}…`);
      const r = await api('uploadPhoto', { quoteId: q.id, name: `${(todo[i].caption || todo[i].dish || '').trim() ? (todo[i].caption || todo[i].dish).trim() + ' · ' : ''}${q.id}-${todo[i].id}.jpg`, dataUrl: todo[i].dataUrl });
      todo[i].driveId = r.id;
    }
    say('Saving quote…'); busyText('Saving the quote…');
    const r = await api('saveQuote', { quote: leanQuote(), summary: summaryForSheet(lastCalc) });
    q.number = r.number; if (curView === 'build' || curView === 'preview') setRoute(quoteRoute(curView), true);
    if ('deposit' in r) q.deposit = r.deposit; // the sheet's record of the deposit wins
    if (r.invoices) setInvoices(r.invoices); // the sheet's record wins over anything remembered here
    loadLibrary(); markSaved();
    return r;
  }
  async function loadPhotos() {
    const todo = q.photos.filter((p) => !p.dataUrl && p.driveId);
    if (!todo.length) return;
    busy(`Loading photos 1 of ${todo.length}…`);
    for (let i = 0; i < todo.length; i++) {
      busyText(`Loading photos ${i + 1} of ${todo.length}…`);
      try { todo[i].dataUrl = (await api('getPhoto', { id: todo[i].driveId })).dataUrl; renderThumbs(); refresh(); }
      catch (e) { say('A photo could not be loaded from Drive: ' + e.message, true); }
    }
    done();
  }

  /* ---------- events ---------- */
  $('#form').addEventListener('input', (e) => {
    const k = e.target.dataset.k; if (!k) return;
    setPath(q, k, readInput(e.target));
    if (k === 'end') q.endAuto = !e.target.value; // typing an end date overrides; clearing it goes back to automatic
    refresh();
  });
  // After clearing the end date, show the suggested one again once she leaves the field.
  $('[data-k="end"]').addEventListener('blur', (e) => { if (!e.target.value) { refresh(); e.target.value = q.end || ''; } });
  $('#dateHint').addEventListener('click', (e) => {
    if (!e.target.closest('[data-auto-end]')) return;
    q.endAuto = true; q.end = ''; refresh();
    $('[data-k="end"]').value = q.end;
  });

  const daysEl = $('#days');
  daysEl.addEventListener('input', (e) => { if (e.target.matches('textarea.grow')) growBoxes(e.target.parentNode); });
  daysEl.addEventListener('input', (e) => {
    const day = findDay(e.target); if (!day) return;
    const row = e.target.closest('[data-dish]');
    if (row && e.target.dataset.f) {
      const dish = day.dishes.find((x) => x.id === row.dataset.dish);
      if (dish) dish[e.target.dataset.f] = e.target.dataset.f === 'portions' ? (e.target.value === '' ? '' : parseFloat(e.target.value)) : readInput(e.target);
      if (e.target.dataset.f === 'meal') { renderDays(); refresh(); return; } // regroup under the new meal
      // Picking a suggestion (not ordinary typing) pulls in the rest of that dish.
      if (dish && e.target.dataset.f === 'name' && e.inputType !== 'insertText' && !/^delete/.test(e.inputType || '')) fillFromLibrary(dish, row);
    } else if (e.target.dataset.df) {
      day[e.target.dataset.df] = readInput(e.target);
    } else if (e.target.dataset.sf) {
      const v = e.target.value;
      seas(day)[e.target.dataset.sf] = e.target.dataset.sf === 'note' ? v : (v === '' ? '' : parseFloat(v));
    } else if (e.target.dataset.sfSafe) {
      const v = e.target.value;
      if (v === '') delete seas(day).safe[e.target.dataset.sfSafe]; else seas(day).safe[e.target.dataset.sfSafe] = parseFloat(v);
    } else return;
    refresh();
  });
  /* ---------- drag a dish to reorder it or move it to another meal or day ---------- */
  let drag = null;
  const clearDropMarks = () => $$('.drop-before, .drop-after, .drop-into', daysEl).forEach((el) => el.classList.remove('drop-before', 'drop-after', 'drop-into'));
  daysEl.addEventListener('mousedown', (e) => { const g = e.target.closest('[data-grip]'); if (g) g.closest('.dish').draggable = true; });
  daysEl.addEventListener('dragstart', (e) => {
    const row = e.target.closest && e.target.closest('.dish[data-dish]'); if (!row) return;
    drag = { from: findDay(row), id: row.dataset.dish };
    e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', drag.id);
    row.classList.add('dragging');
  });
  daysEl.addEventListener('dragover', (e) => {
    if (!drag) return;
    const row = e.target.closest('.dish[data-dish]'); const head = e.target.closest('[data-drop-meal]');
    if (!row && !head) return;
    e.preventDefault(); clearDropMarks();
    if (row) { const r = row.getBoundingClientRect(); row.classList.add(e.clientY < r.top + r.height / 2 ? 'drop-before' : 'drop-after'); }
    else head.classList.add('drop-into');
  });
  daysEl.addEventListener('drop', (e) => {
    if (!drag) return;
    e.preventDefault();
    const row = e.target.closest('.dish[data-dish]'); const head = e.target.closest('[data-drop-meal]');
    const to = findDay(e.target);
    const dish = drag.from && drag.from.dishes.find((x) => x.id === drag.id);
    if (!to || !dish || (row && row.dataset.dish === drag.id)) { clearDropMarks(); return; }
    drag.from.dishes = drag.from.dishes.filter((x) => x !== dish);
    if (row) {
      const target = to.dishes.find((x) => x.id === row.dataset.dish);
      const after = row.classList.contains('drop-after');
      to.dishes.splice(to.dishes.indexOf(target) + (after ? 1 : 0), 0, dish);
      dish.meal = target.meal || '';
    } else {
      const m = head.dataset.dropMeal;
      const last = to.dishes.filter((x) => (m ? sameText(x.meal, m) : !mealInList(x.meal))).pop();
      to.dishes.splice(last ? to.dishes.indexOf(last) + 1 : to.dishes.length, 0, dish);
      dish.meal = m;
    }
    drag = null; renderDays(); refresh();
  });
  daysEl.addEventListener('dragend', () => { drag = null; clearDropMarks(); $$('.dish[draggable]', daysEl).forEach((el) => { el.draggable = false; el.classList.remove('dragging'); }); });

  daysEl.addEventListener('change', (e) => {
    // Typing a past dish's full name and leaving the field also fills it in.
    const day = findDay(e.target); const row = e.target.closest('[data-dish]');
    if (!day || !row || e.target.dataset.f !== 'name') return;
    const dish = day.dishes.find((x) => x.id === row.dataset.dish);
    if (dish && fillFromLibrary(dish, row)) refresh();
  });
  daysEl.addEventListener('keydown', (e) => {
    // Enter in a dish row starts the next dish.
    if (e.key !== 'Enter' || e.shiftKey || !e.target.closest('[data-dish]') || e.target.tagName === 'SELECT') return;
    e.preventDefault();
    addDish(findDay(e.target), e.target.closest('[data-dish]').dataset.dish);
  });
  $('#meals').addEventListener('click', (e) => {
    const b = e.target.closest('[data-meal]'); if (!b) return;
    setMeal(b.dataset.meal, !mealInList(b.dataset.meal));
  });
  const addOwnMeal = () => { const el = $('#newMeal'); setMeal(el.value, true); el.value = ''; };
  $('#addMeal').onclick = addOwnMeal;
  $('#newMeal').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addOwnMeal(); } });

  const groupsEl = $('#groups');
  groupsEl.addEventListener('input', (e) => {
    const row = e.target.closest('[data-group]'); const g = row && q.groups.find((o) => o.id === row.dataset.group);
    if (!g || !e.target.dataset.g) return;
    g[e.target.dataset.g] = readInput(e.target);
    if (e.target.dataset.g === 'name') renderDays(); // dish rows show a chip per group
    refresh();
  });
  groupsEl.addEventListener('click', (e) => {
    if (!e.target.closest('[data-del-group]')) return;
    const id = e.target.closest('[data-group]').dataset.group;
    q.groups = q.groups.filter((g) => g.id !== id);
    q.days.forEach((d) => d.dishes.forEach((x) => (x.safe = x.safe.filter((s) => s !== id))));
    renderGroups(); renderDays(); refresh();
  });
  $('#presets').addEventListener('click', (e) => {
    const b = e.target.closest('[data-preset]'); if (!b) return;
    const g = { id: uid(), name: b.dataset.preset, count: 1 }; q.groups.push(g);
    renderGroups(); renderDays(); refresh();
    $(`[data-group="${g.id}"] [data-g="count"]`).select();
  });
  groupsEl.addEventListener('change', (e) => { if (e.target.dataset.g === 'name') renderGroups(); });
  $('#addGroup').onclick = () => {
    const g = { id: uid(), name: '', count: 1 }; q.groups.push(g);
    renderGroups(); refresh();
    $(`[data-group="${g.id}"] [data-g="name"]`).focus();
  };

  daysEl.addEventListener('click', (e) => {
    const day = findDay(e.target); if (!day) return;
    const chip = e.target.closest('[data-safe]');
    if (chip) {
      const dish = day.dishes.find((x) => x.id === chip.closest('[data-dish]').dataset.dish);
      const on = dish.safe.indexOf(chip.dataset.safe) < 0;
      dish.safe = on ? dish.safe.concat(chip.dataset.safe) : dish.safe.filter((s) => s !== chip.dataset.safe);
      chip.classList.toggle('on', on); chip.setAttribute('aria-pressed', on);
      return refresh();
    }
    const addBtn = e.target.closest('[data-add-dish]');
    if (addBtn) {
      // New dish goes after the last dish of that meal.
      const m = addBtn.dataset.meal || '';
      const last = day.dishes.filter((x) => (m ? sameText(x.meal, m) : !mealInList(x.meal))).pop();
      return addDish(day, last ? last.id : undefined, m);
    }
    if (e.target.closest('[data-del-dish]')) {
      const id = e.target.closest('[data-dish]').dataset.dish;
      day.dishes = day.dishes.filter((x) => x.id !== id);
    } else if (e.target.closest('[data-dup]')) {
      const copy = JSON.parse(JSON.stringify(day));
      copy.id = uid(); copy.label = ''; copy.dishes.forEach((x) => (x.id = uid()));
      if (q.schedule.mode === 'weeks') { if (!placeDay(copy, day.weekday)) return; }
      else { placeDay(copy); q.days.splice(q.days.indexOf(copy), 1); q.days.splice(q.days.indexOf(day) + 1, 0, copy); }
      activeDay = copy.id;
      renderSchedule();
    } else if (e.target.closest('[data-del-day]')) {
      if (q.days.length === 1) return;
      const filled = day.dishes.some((x) => x.name || x.groceries) || day.prep || day.cook;
      if (filled && !confirm(`Remove ${day.label || 'this day'} and its dishes?`)) return;
      q.days = q.days.filter((d) => d !== day); syncWeekdays(); renderSchedule();
    } else return;
    renderDays(); refresh();
  });
  $$('#menuMode [data-menu]').forEach((b) => (b.onclick = () => { if (q.menuMode !== b.dataset.menu) { q.menuMode = b.dataset.menu; renderDays(); refresh(); } }));
  $('#addPastDay').onclick = () => {
    const others = lib.days.length;
    const why = !settings.url ? 'Connect the Google Sheet in Settings first; past quotes are read from it.'
      : libError ? libErrorText()
      : 'No days from other saved quotes yet. Days from the quote you have open aren\'t listed here; use "Duplicate day" to copy one of those.';
    $('#pastDays').innerHTML = !others ? `<p class="hint">${esc(why)}</p>` : `<div class="past-head"><span>Day and dishes <small>(grocery cost)</small></span><span>Target grocery budget / day</span></div>` + lib.days.map((d) => {
      // Dishes grouped by meal type, in the order the meals first appear; each with its grocery cost for this headcount.
      const groups = []; d.items.forEach((i) => { let g = groups.find((x) => x.meal === i.meal); if (!g) groups.push((g = { meal: i.meal, items: [] })); g.items.push(i); });
      groups.sort((x, y) => (!x.meal) - (!y.meal)); // dishes without a meal type go last, under "Other"
      const lines = groups.map((g) => `<span class="pd-meal">${g.meal || groups.length > 1 ? `<em>${esc(g.meal || 'Other')}</em>` : ''}${g.items.map((i) => `${esc(i.name)} <span class="pd-cost">(${money(scaled(i.perPortion, ''))})</span>`).join(', ')}</span>`).join('');
      return `<button type="button" class="rowbtn past-day" data-key="${esc(d.key)}"><span><b class="pd-label">${esc(d.label)}</b>${lines}<small>${esc(d.from || 'Saved quote')} · ${d.prep + d.cook} hrs</small></span><b>${money(d.items.reduce((s, i) => s + scaled(i.perPortion, ''), 0))}</b></button>`;
    }).join('');
    $('#dlgDays').showModal();
  };
  $('#pastDays').addEventListener('click', (e) => {
    const b = e.target.closest('[data-key]'); if (!b) return;
    addPastDay(b.dataset.key); $('#dlgDays').close();
  });
  /* Apply to all days: on keeps just the first menu day for every cooking day; off copies it forward, one per day. */
  $('#applyAll').addEventListener('change', (e) => {
    const weeks = q.schedule.mode === 'weeks';
    if (!e.target.checked) {
      // Back to one menu per day, each starting as a copy of the template.
      const tpl = q.days[0];
      if (tpl.label === ALL_DAYS) tpl.label = '';
      if (weeks) {
        const wds = q.schedule.weekdays.slice().sort();
        q.days = wds.map((w, i) => { const d = i === 0 ? tpl : JSON.parse(JSON.stringify(tpl)); if (i) { d.id = uid(); d.dishes.forEach((x) => (x.id = uid())); d.label = ''; } d.weekday = w; return d; });
        q.schedule.same = false; syncWeekdays(); renderSchedule(); renderDays(); return refresh();
      }
      tpl.label = 'Day 1';
      return copyForward();
    }
    if (q.days.length > 1) {
      const strip = (d) => JSON.stringify(d.dishes.map((x) => [x.meal, x.name, x.desc, x.size, x.portions, x.groceries, x.safe]).concat([d.prep, d.cook, seas(d)]));
      const differs = q.days.slice(1).some((d) => strip(d) !== strip(q.days[0]));
      if (differs && !confirm(`Use ${dayName(q.days[0], 0)} for every day? The other ${plural(q.days.length - 1, 'menu day')} will be removed.`)) { e.target.checked = false; return; }
      q.days = [q.days[0]];
    }
    if (weeks) q.schedule.same = true; // the weekday chips keep their current selection
    if (isDefaultLabel(q.days[0].label)) q.days[0].label = ALL_DAYS;
    renderSchedule(); renderDays(); refresh();
  });
  $('#rotationHint').addEventListener('click', (e) => { if (e.target.closest('[data-copy-forward]')) copyForward(); });
  $('#dayTabs').addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) showDay(b.dataset.tab); });
  $('#addDay').onclick = () => { if (placeDay(blankDay(q.days.length + 1))) { renderSchedule(); renderDays(); refresh(); } };
  $$('.seg [data-mode]').forEach((b) => (b.onclick = () => setMode(b.dataset.mode)));
  $('#repeatN').addEventListener('input', (e) => {
    const n = Math.max(0, Math.floor(Number(e.target.value) || 0));
    if (q.schedule.mode === 'weeks') q.schedule.weeks = n; else q.schedule.count = n;
    refresh();
  });
  $('#weekdays').addEventListener('click', (e) => { const b = e.target.closest('[data-wd]'); if (b) toggleWeekday(Number(b.dataset.wd)); });

  /* Shopping-list and actual-spend rows share one pattern. */
  function wireRows(sel, key, attr, render) {
    const root = $(sel);
    root.addEventListener('input', (e) => {
      const row = e.target.closest(`[data-${attr}]`); const f = e.target.dataset.f; if (!row || !f) return;
      const obj = q[key].find((o) => o.id === row.dataset[attr]); if (!obj) return;
      if (f === 'kind') return; // handled on change, above
      obj[f] = readInput(e.target);
      if (f === 'got') row.classList.toggle('got', !!obj.got);
      refresh();
    });
    root.addEventListener('click', (e) => {
      if (!e.target.closest('[data-del]')) return;
      q[key] = q[key].filter((o) => o.id !== e.target.closest(`[data-${attr}]`).dataset[attr]);
      render(); refresh();
    });
  }
  wireRows('#actuals', 'actuals', 'actual', renderActuals);
  /* Shopping list: write it as text, or preview it as a tick list (and tick items off while shopping). */
  let shopMode = 'write';
  function renderShopCheck() {
    $$('#shopMode [data-shop-mode]').forEach((b) => { const on = b.dataset.shopMode === shopMode; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
    const lines = shopLines();
    $('[data-k="shopText"]').hidden = shopMode === 'check';
    $('#shopCheck').hidden = shopMode !== 'check';
    const ticked = lines.filter(isTicked).length;
    $('#shopCount').textContent = lines.length ? `${ticked} of ${lines.length} bought` : '';
    if (shopMode === 'check') {
      $('#shopCheck').innerHTML = lines.length
        ? lines.map((l, i) => `<label class="${isTicked(l) ? 'done' : ''}"><input type="checkbox" data-line="${i}"${isTicked(l) ? ' checked' : ''}><span>${esc(l)}</span></label>`).join('')
        : '<p class="empty">Nothing on the list yet. Switch to Write to add items.</p>';
    }
  }
  $$('#shopMode [data-shop-mode]').forEach((b) => (b.onclick = () => { shopMode = b.dataset.shopMode; renderShopCheck(); }));
  $('#shopCheck').addEventListener('change', (e) => {
    const l = shopLines()[Number(e.target.dataset.line)]; if (l == null) return;
    const set = new Set(q.shopTicked || []); const k = normLine(l);
    if (e.target.checked) set.add(k); else set.delete(k);
    q.shopTicked = Array.from(set); renderShopCheck(); saveDraft();
  });
  $('[data-k="shopText"]').addEventListener('input', () => renderShopCheck());

  /* Recording spending on an earlier job: "Record spending" in Saved quotes opens it at the spending section. */
  function startSpending() {
    $('#groceriesFold').open = true;
    if (!q.actuals.some((a) => !a.amount)) q.actuals.push({ id: uid(), amount: 0, covers: 'job', note: '' });
    renderActuals(); refresh();
    const b = $('#spendBanner'); b.hidden = false;
    b.textContent = `Recording spending for ${[q.number, q.client.name].filter(Boolean).join(' · ') || 'this quote'}. Enter what you spent, then click "Save to Google Sheet" in the summary.`;
    const last = $$('#actuals .actual').pop();
    if (last) { last.scrollIntoView({ block: 'center' }); $('[data-f="amount"]', last).focus(); }
  }
  $('#addActual').onclick = () => {
    const a = { id: uid(), amount: 0, covers: 'job', note: '' }; q.actuals.push(a);
    renderActuals(); refresh(); $(`[data-actual="${a.id}"] [data-f="amount"]`).focus();
  };

  const extrasEl = $('#extras');
  extrasEl.addEventListener('input', (e) => {
    const row = e.target.closest('[data-id]'); const f = e.target.dataset.f; if (!row || !f) return;
    const obj = q.extras.find((o) => o.id === row.dataset.id);
    if (obj) { obj[f] = readInput(e.target); refresh(); }
  });
  extrasEl.addEventListener('click', (e) => {
    if (!e.target.closest('[data-del]')) return;
    q.extras = q.extras.filter((o) => o.id !== e.target.closest('[data-id]').dataset.id);
    renderExtras(); refresh();
  });
  $('#includesNote').addEventListener('input', (e) => { if (jobType() === 'recurring') q.recurringNote = e.target.value; else q.oneOffNote = e.target.value; refresh(); });
  $('#includesHint').addEventListener('click', (e) => { if (e.target.id === 'includesReset') { delete q.recurringNote; refresh(); } });
  $$('#containersSeg [data-cont]').forEach((b) => (b.onclick = () => { q.containers = q.containers === b.dataset.cont ? '' : b.dataset.cont; refresh(); }));
  $('#addExtra').onclick = () => { q.extras.push({ id: uid(), label: '', amount: 0 }); renderExtras(); refresh(); };

  const drop = $('#drop'); const file = $('#file');
  drop.onclick = () => file.click();
  drop.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); file.click(); } };
  file.onchange = () => { addFiles(file.files); file.value = ''; };
  ['dragenter', 'dragover'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', (e) => addFiles(e.dataTransfer.files));
  $('#thumbs').addEventListener('input', (e) => {
    const row = e.target.closest('[data-id]'); const p = row && q.photos.find((o) => o.id === row.dataset.id);
    if (p && e.target.dataset.f === 'caption') { p.caption = e.target.value; refresh(); }
    if (p && e.target.dataset.f === 'dish') {
      p.dish = e.target.value;
      const cap = e.target.closest('.thumb').querySelector('[data-f="caption"]');
      cap.placeholder = p.dish ? p.dish + ' (caption)' : 'Caption (optional)';
      refresh();
    }
  });
  $('#thumbs').addEventListener('click', (e) => {
    if (e.target.closest('[data-default-cover]')) { q.useDefaultCover = true; renderThumbs(); return refresh(); }
    const row = e.target.closest('[data-id]'); if (!row) return;
    const i = q.photos.findIndex((o) => o.id === row.dataset.id);
    if (e.target.closest('[data-del]')) q.photos.splice(i, 1);
    else if (e.target.closest('[data-cover]')) { q.photos.unshift(q.photos.splice(i, 1)[0]); q.useDefaultCover = false; }
    else return;
    renderThumbs(); refresh();
  });

  /* Views: Build and Preview are the tabs; Reports opens from the link in the top bar. */
  /* Views: home (what would you like to do?), build, preview, reports. Build | Preview only show while working on a quote. */
  function setView(view) {
    const home = view === 'home';
    if ((view === 'build' || view === 'preview') && settings.url) loadPhotos(); // lazy: only for a quote she's looking at
    document.body.classList.toggle('home', home);
    $('#buildView').hidden = view !== 'build' && view !== 'preview'; // Preview still needs the build view's quote panel hidden by CSS
    $('#viewTabs').hidden = view !== 'build' && view !== 'preview';
    $('#startQ').hidden = true; // greeting off for now (was: hidden on every screen but home)
    if (home || view === 'reports') renderContinue(); else $('#btnContinue').hidden = true; // a way back to the quote from home and Reports
    $$('.tab').forEach((x) => x.classList.toggle('on', x.dataset.view === view));
    $('#btnReports').classList.toggle('on', view === 'reports');
    document.body.classList.toggle('preview', view === 'preview');
    document.body.classList.toggle('reporting', view === 'reports');
    $('#previewView').hidden = view !== 'preview';
    $('#reportView').hidden = view !== 'reports';
    if (view === 'reports') showReports();
    if (home) renderHomeWeek(); else $('#homeWeek').hidden = true;
    curView = view; setRoute(view === 'home' ? '' : view === 'reports' ? 'reports' : quoteRoute(view));
    window.scrollTo(0, 0);
  }
  /* ---------- Links: every screen has its own address, so it can be shared or bookmarked ----------
       #/                          home
       #/new                       a new quote
       #/quote/Q-0012              that quote (Build)      #/quote/Q-0012/preview   its client view
       #/quote/draft               the quote being worked on that isn't saved yet
       #/reports                   Reports
       #/calendar/week | 30 | 60 | 90 | past-30 | past-60 | past-90     the calendar, in that range
       #/calendar/2026-12-09       that day opened (map, deliveries, markets)
       #/subscriptions             meal subscriptions      #/subscriptions/<id>   one of them, highlighted
       #/settings                  Settings
     Links use the quote number, which is what's on the PDF and in the sheet. */
  let curView = 'home'; let routing = false; let settingsBack = '';
  const quoteRoute = (view) => `quote/${encodeURIComponent(q.number || 'draft')}${view === 'preview' ? '/preview' : ''}`;
  const calRoute = () => (calSel ? `calendar/${calSel}` : `calendar/${calDays === 'week' ? 'week' : (calDir === 'past' ? 'past-' : '') + calDays}`);
  function setRoute(path, replace) {
    if (routing) return;
    const h = '#/' + path; if (location.hash === h || (!path && (location.hash === '' || location.hash === '#/'))) return;
    history[replace ? 'replaceState' : 'pushState'](null, '', h);
  }
  // Wait for an element that Reports draws after loading, then bring it into view.
  function whenShown(sel, fn) { let n = 0; const t = setInterval(() => { const el = $(sel); if (el || ++n > 80) { clearInterval(t); if (el) fn(el); } }, 120); }
  async function route() {
    const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
    const [a, b, c] = parts;
    routing = true;
    try {
      if (a === 'settings') { if (!$('#dlgSettings').open) { routing = false; await $('#btnSettings').onclick(); } return; }
      if ($('#dlgSettings').open) $('#dlgSettings').close();
      if (!a) { setView('home'); return; }
      if (a === 'new') { history.replaceState(null, '', '#/'); routing = false; $('#btnNew').click(); return; }
      if (a === 'quote') {
        const view = c === 'preview' ? 'preview' : 'build';
        if (!b || b === 'draft' || b === q.number) { setView(view); return; }
        // Another saved quote: find its id by number in the sheet's list, then open it.
        if (!settings.url) { setView('home'); say('Connect the Google Sheet in Settings to open saved quotes from a link.', true); return; }
        if (!savedQuotes) { busy('Finding ' + b + '…'); try { await loadSaved(); } catch (e) { done(); say("Couldn't reach the sheet to open " + esc(b) + '.', true); setView('home'); return; } done(); }
        const hit = (savedQuotes || []).find((s) => String(s.number).toLowerCase() === b.toLowerCase());
        if (!hit) { setView('home'); say(`There's no quote ${esc(b)} in the sheet.`, true); return; }
        routing = false; await openSavedById(hit.id); if (view === 'preview' && q.number === hit.number) setView('preview');
        return;
      }
      if (a === 'reports') { setView('reports'); return; }
      if (a === 'calendar') {
        if (/^\d{4}-\d{2}-\d{2}$/.test(b || '')) { calDays = 'week'; calSel = b; }
        else { calSel = ''; const m = /^(past-)?(\d+|week)$/.exec(b || 'week') || []; calDays = m[2] && m[2] !== 'week' ? Number(m[2]) : 'week'; calDir = m[1] ? 'past' : 'ahead'; }
        // A day outside this week: show the 30 days around it instead, so it's in range.
        if (calSel) { const now = new Date(); now.setHours(0, 0, 0, 0); const sun = new Date(now); sun.setDate(now.getDate() - now.getDay()); const sel = dateOf(calSel); if (sel < sun || sel > new Date(sun.getTime() + 6 * 864e5)) { calDays = 30; calDir = sel < now ? 'past' : 'ahead'; } }
        setView('reports');
        whenShown(calSel ? '#calDay' : '#repBody .cal', (el) => el.closest('.rep-card').scrollIntoView({ behavior: 'smooth', block: 'start' }));
        return;
      }
      if (a === 'subscriptions') {
        setView('reports');
        whenShown(b ? `[data-sub-edit="${CSS.escape(b)}"]` : '.rep-card.subs', (el) => { const box = b ? el.closest('.sub-rec') || el.closest('.sub-item') : el; box.scrollIntoView({ behavior: 'smooth', block: b ? 'center' : 'start' }); box.classList.add('flash'); setTimeout(() => box.classList.remove('flash'), 1600); });
        return;
      }
      setView('home');
    } finally { routing = false; }
  }
  /* Home: this week's calendar under the buttons, loaded after the page is up. Clicking a day opens it in Reports. */
  let homeWeekBusy = false;
  async function renderHomeWeek() {
    const el = $('#homeWeek');
    if (!settings.url || !document.body.classList.contains('home')) { el.hidden = true; return; }
    if (!savedQuotes || !subsLoaded) {
      if (homeWeekBusy) return; homeWeekBusy = true;
      el.hidden = false; el.innerHTML = `<div class="hw-head"><h3>This week</h3></div>${LOADER('Loading this week…')}`;
      await new Promise((r) => (window.requestIdleCallback ? requestIdleCallback(r, { timeout: 800 }) : setTimeout(r, 200))); // let the page settle first
      try { await Promise.all([savedQuotes ? null : loadSaved(), loadSubs()]); } catch (e) { homeWeekBusy = false; el.innerHTML = `<div class="hw-head"><h3>This week</h3></div>${retryHtml(e, 'homeWeekRetry')}`; const rb = $('#homeWeekRetry'); if (rb) rb.onclick = () => renderHomeWeek(); return; }
      homeWeekBusy = false;
      if (!document.body.classList.contains('home')) return;
    }
    const keep = [calDays, calSel]; calDays = 'next10'; calSel = '';
    let cal = ''; try { cal = calendarHtml(savedQuotes || []); } finally { [calDays, calSel] = keep; }
    el.hidden = false;
    el.innerHTML = `<div class="hw-head"><h3>Next 10 days</h3><button type="button" class="pill-btn sm" data-hw-full>Full calendar →</button></div>${cal}`;
  }
  $('#homeWeek').addEventListener('click', (e) => {
    const t = e.target;
    const op = t.closest('[data-open]'); if (op) { openSavedById(op.dataset.open); return; }
    const day = t.closest('[data-day]');
    // A day opens in Reports (its week, or the next 30 days if it's past this week); the button opens the next 30 days.
    if (day || t.closest('[data-hw-full]')) location.hash = '#/calendar/' + (day ? day.dataset.day : '30');
  });
  $$('.tab').forEach((t) => (t.onclick = () => setView(t.dataset.view)));
  $$('.paper-dots [data-paper]').forEach((b) => (b.onclick = () => { q.theme = b.dataset.paper; refresh(); }));
  $('#btnReports').onclick = () => { closeSaved(); setView('reports'); };
  // Home "+ Meal subscription": go to Reports and scroll to the Meal subscriptions card once it has rendered.
  $('#btnNewSub').onclick = () => {
    closeSaved(); setView('reports'); setRoute('subscriptions', true);
    let tries = 0;
    const t = setInterval(() => {
      const card = $('.rep-card.subs');
      if (card || ++tries > 60) {
        clearInterval(t);
        if (card) { card.scrollIntoView({ behavior: 'smooth', block: 'start' }); card.classList.add('flash'); setTimeout(() => card.classList.remove('flash'), 1600); }
      }
    }, 150);
  };
  // Home: pick up the draft she was working on.
  function hasContent() { return !!(q.number || (q.client.name || '').trim() || (q.title || '').trim() || q.days.some((d) => d.dishes.some((x) => (x.name || '').trim()))); }
  function renderContinue() {
    const b = $('#btnContinue'); const show = hasContent(); b.hidden = !show; if (!show) return;
    const who = (q.client.name || '').trim() || (q.title || '').trim() || 'your draft';
    b.innerHTML = `Continue: ${esc(who)}${q.number ? ' · ' + esc(q.number) : ''}${isDirty() ? ' <small>(unsaved changes)</small>' : ''}`;
  }
  $('#btnContinue').onclick = () => { closeSaved(); setView('build'); };

  // Summary buttons are re-rendered on every change, so listen on the container.
  $('#summary').addEventListener('click', async (e) => {
    const pdf = e.target.closest('[data-invoice-pdf]');
    if (pdf) return printInvoice(pdf.dataset.invoicePdf);
    const tile = e.target.closest('[data-headline]');
    if (tile) { q.headline = tile.dataset.headline; $('[data-k="headline"]').value = q.headline; return refresh(); }
    const id = e.target.id;
    if (id === 'btnPrep') {
      renderPrep(lastCalc);
      await imagesReady($('#prep'));
      const old = document.title;
      document.title = ['Prep sheet', q.client.name || q.title || 'Quote', q.number].filter(Boolean).join(' - ');
      document.documentElement.classList.add('print-prep'); document.body.classList.add('print-prep');
      const restore = () => { document.documentElement.classList.remove('print-prep'); document.body.classList.remove('print-prep'); document.title = old; window.removeEventListener('afterprint', restore); };
      window.addEventListener('afterprint', restore);
      window.print();
      setTimeout(restore, 1000); // browsers that don't fire afterprint
    } else if (id === 'btnReceipt') {
      printReceipt();
    } else if (id === 'btnReceiptPng') {
      receiptPng();
    } else if (id === 'btnPdf') {
      await imagesReady($('#doc'));
      const old = document.title;
      document.title = [settings.business, q.client.name || q.title || 'Quote', q.number].filter(Boolean).join(' - ');
      window.print();
      document.title = old;
    } else if (id === 'btnInvoice') {
      $('#invDate').value = today();
      $('#invoiceBlurb').textContent = `This saves the quote, then adds an invoice for ${money(lastCalc.total)}${q.client.name ? ' to ' + q.client.name : ''} as a Google Doc in the Invoices folder in Drive and a row in the Invoices log, ${q.showBreakdown !== false ? 'itemised (chef service by the hour, groceries, materials)' : 'as a single chef service line (the breakdown is switched off for this quote)'}.`;
      { const mk = billed(lastCalc).markup; if (mk && q.showBreakdown !== false) $('#invoiceBlurb').textContent += ` For you only: ${money(mk)} of markup is built into the lines; the client won't see it as a separate charge.`; }
      $('#invoiceStatus').textContent = ''; $('#invActions').hidden = false; $('#invDoneActions').hidden = true;
      const hasActual = lastCalc.actual.total > 0 || !!hoursActual(lastCalc);
      $('#invGroceries').hidden = !hasActual;
      $('#invBill').innerHTML = hasActual ? billTable(lastCalc, 'invoice') : '';
      const dep = q.deposit && Number(q.deposit.amount) > 0 && !(q.invoiceInfo || []).some((i) => Number(i.deposit) > 0) ? q.deposit : null;
      $('#invDepWrap').hidden = !dep; $('#invDep').checked = !!dep;
      if (dep) $('#invDepText').textContent = `Apply the deposit: ${money(dep.amount)} received${dep.on ? ' ' + niceDate(dep.on) : ''} comes off the total, so the client owes ${money(Math.max(0, billed(lastCalc).total - dep.amount))}.`;
      $('#dlgInvoice').showModal();
      checkExistingInvoices();
    }
  });
  /* Before invoicing, ask the sheet which invoices this quote already has (not void), so she doesn't bill the same job twice by accident. */
  let invSeen = [];
  async function checkExistingInvoices() {
    const box = $('#invExisting'); const go = $('#btnInvoiceGo');
    invSeen = [];
    if (!q.number) { box.hidden = true; go.disabled = false; go.textContent = 'Create invoice'; return; }
    box.hidden = false; box.className = 'inv-existing'; box.innerHTML = '<span class="busy-ico"></span> Checking the sheet for invoices on this quote…'; go.disabled = true;
    await syncStatus();
    invSeen = q.invoices.slice();
    if (!invSeen.length) { box.hidden = true; go.disabled = false; go.textContent = 'Create invoice'; return; }
    const info = q.invoiceInfo && q.invoiceInfo.length ? q.invoiceInfo : invSeen.map((n) => ({ number: n, status: '' }));
    box.className = 'inv-existing warn';
    box.innerHTML = `<b>${esc(q.number)} already has ${info.length === 1 ? 'an invoice' : info.length + ' invoices'}:</b>
      <ul>${info.map((i) => `<li>${esc(i.number)}${i.status ? ' · ' + esc(i.status.toLowerCase()) : ''}${i.total != null ? ' · ' + money(i.total) : ''}${(q.invoiceDocs || {})[i.number] ? ` <button type="button" class="mini" data-invoice-pdf="${esc(i.number)}">PDF</button>` : ''}</li>`).join('')}</ul>
      <p>If one needs changing, mark it Void in the sheet's Invoices log, then create the new one. Otherwise this makes a second invoice for the same job.</p>
      <label class="check"><input type="checkbox" id="invAnother"> Yes, create another invoice</label>`;
    go.textContent = 'Create another invoice'; go.disabled = true;
  }
  $('#invExisting').addEventListener('change', (e) => { if (e.target.id === 'invAnother') $('#btnInvoiceGo').disabled = !e.target.checked; });
  $('#invExisting').addEventListener('click', (e) => { const b = e.target.closest('[data-invoice-pdf]'); if (b) printInvoice(b.dataset.invoicePdf); });
  $('#btnInvoiceGo').onclick = async () => {
    const st = $('#invoiceStatus'); const btn = $('#btnInvoiceGo');
    btn.disabled = true; st.className = 'status'; st.textContent = 'Saving quote…'; busy('Saving the quote…');
    try {
      await saveToSheet();
      // Check again right before invoicing: another device may have invoiced it since the window opened.
      const fresh = q.invoices.filter((n) => !invSeen.includes(n));
      if (fresh.length) { done(); btn.disabled = false; checkExistingInvoices(); st.className = 'status err'; st.textContent = `${fresh.join(', ')} was just created for this quote elsewhere. Check it before making another.`; return; }
      st.textContent = 'Creating invoice…'; busyText('Creating the invoice…');
      const sum = summaryForSheet(billed(lastCalc)); const breakdown = q.showBreakdown !== false;
      if (!$('#invDepWrap').hidden && $('#invDep').checked && q.deposit) sum.deposit = { amount: Number(q.deposit.amount), on: q.deposit.on || '' }; // groceries and labor at quoted or actual, as picked
      const invDate = $('#invDate').value || today(); const terms = parseInt($('#invTerms').value, 10) || 0;
      const r = await api('createInvoice', { quote: { id: q.id, number: q.number, title: q.title, client: q.client }, summary: sum, invoiceDate: invDate, termsDays: terms, breakdown, business: { name: settings.business, email: settings.email, address: settings.address || '', payment: settings.payment, logo: /^https?:/.test(location.href) ? new URL('invoice-logo.png', location.href).href : '' } });
      // A snapshot of exactly what was invoiced, so its PDF can be made again later even if the quote changes.
      q.invoiceDocs = Object.assign({}, q.invoiceDocs, { [r.number]: { number: r.number, date: invDate, due: addDays(invDate, terms), quote: q.number, dates: sum.dates, client: Object.assign({}, q.client), lines: invoiceLines(sum, breakdown), subtotal: sum.subtotal, taxPct: sum.taxPct, tax: sum.tax, total: sum.total, deposit: sum.deposit ? Math.min(sum.deposit.amount, sum.total) : 0, depositOn: sum.deposit ? sum.deposit.on : '', url: r.url } });
      const saved = await api('saveQuote', { quote: leanQuote(), summary: summaryForSheet(lastCalc) });
      if (saved.invoices) setInvoices(saved.invoices); else q.invoices.push(r.number);
      done(); refresh(); saveDraft();
      st.className = 'status'; st.textContent = `Invoice ${r.number} created and logged in the sheet.`;
      $('#invActions').hidden = true; $('#invDoneActions').hidden = false;
      $('#invSheetLink').href = r.url; $('#btnInvoicePdf').dataset.number = r.number;
      say(`Invoice ${esc(r.number)} created. <a href="${esc(r.url)}" target="_blank" rel="noopener">Open the invoice doc</a>`, false, true);
    } catch (err) { done(); st.className = 'status err'; st.textContent = err.message; }
    btn.disabled = false;
  };

  $('#btnInvoicePdf').onclick = (e) => printInvoice(e.target.dataset.number);

  $('#btnSave').onclick = async (e) => {
    const b = e.currentTarget; b.disabled = true; busy('Saving to the Google Sheet…');
    try { const r = await saveToSheet(); done(); refresh(); if (!$('#spendBanner').hidden) $('#spendBanner').textContent = `Saved to ${r.number}. Spending is recorded in the sheet.`; say(`Saved as ${esc(r.number)}. <a href="${esc(r.sheetUrl)}" target="_blank" rel="noopener">Open the sheet</a>`, false, true); }
    catch (err) { done(); refresh(); say(err.message, true); }
    renderSaveFab();
  };

  $('#btnNew').onclick = async () => {
    // Unsaved work: save / clear / keep editing. Not connected yet: a plain confirm, since the draft only lives here.
    if (settings.url ? !(await okToLeave('start a new quote')) : hasContent() && !confirm('Start a new quote? This clears the current one.')) return;
    closeSaved(); q = blankQuote(); setView('build'); fillForm(); markSaved();
  };

  /* ---------- reports: revenue, costs and hours across saved quotes, estimated and actual ---------- */
  let repPeriod = '12';
  const monthKey = (s) => String(s.start || s.date || '').slice(0, 7);
  const monthLabel = (k) => { const [y, m] = k.split('-').map(Number); return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'short' }) + (m === 1 ? ' ’' + String(y).slice(2) : ''); };
  const addMonth = (k, n) => { const [y, m] = k.split('-').map(Number); const d = new Date(y, m - 1 + n, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
  const kMoney = (n) => (Math.abs(n) >= 1000 ? '$' + (n / 1000).toFixed(n >= 10000 ? 0 : 1).replace(/\.0$/, '') + 'k' : '$' + Math.round(n));
  /* One job's numbers, estimated and (where she has recorded them) actual. */
  function jobFigures(s) {
    const invs = s.invoices || [];
    const invoiced = invs.reduce((t, i) => t + i.total, 0);
    const paid = invs.reduce((t, i) => t + received(i), 0) + openDeposit(s);
    const invNet = invs.reduce((t, i) => t + (isPaidInv(i) ? received(i) : i.total) - (i.tax || 0), 0); // received where paid
    const spent = s.spent > 0 ? s.spent : 0;
    const estKeep = s.service; // labor + markup
    // Actual: what was billed (or the quote, if not invoiced yet), less what groceries and materials really cost.
    const billedNet = invs.length ? invNet : s.total - s.tax;
    const xs = Number(s.extrasSpent) || 0; const extrasCost = s.extras + (xs ? xs - (Number(s.extrasSpentEst) || 0) : 0);
    const actualKeep = spent || xs ? billedNet - (spent || s.groceries) - extrasCost : null;
    const hAct = Number(s.hoursActual) || 0; // hours actually worked, when she's entered them
    const keepA = actualKeep != null ? actualKeep : estKeep;
    return { invoiced, paid, spent, estKeep, actualKeep: actualKeep != null || hAct ? keepA : null, hAct, revenue: s.total - s.tax, estRate: s.hours ? estKeep / s.hours : 0, actualRate: (hAct || s.hours) && (actualKeep != null || hAct) ? keepA / (hAct || s.hours) : null };
  }
  async function showReports() {
    loadSubs();
    $$('#repPeriod [data-period]').forEach((b) => b.classList.toggle('on', b.dataset.period === repPeriod));
    if (!settings.url) { $('#repBody').innerHTML = '<p class="hint">Connect the Google Sheet in Settings to see reports.</p>'; return; }
    if (!savedQuotes) {
      $('#repBody').innerHTML = LOADER('Loading quotes from the sheet…');
      try { await loadSaved(); } catch (err) { $('#repBody').innerHTML = retryHtml(err, 'repRetry'); return; }
    }
    renderReports();
  }
  $('#repPeriod').addEventListener('click', (e) => { const b = e.target.closest('[data-period]'); if (b) { repPeriod = b.dataset.period; showReports(); } });
  $('#repRefresh').onclick = () => { savedQuotes = null; showReports(); };
  function renderReports() {
    const now = today().slice(0, 7);
    const from = repPeriod === '12' ? addMonth(now, -11) : repPeriod === 'year' ? now.slice(0, 4) + '-01' : '';
    const inPeriod = (s) => { const k = monthKey(s); return k && (!from || k >= from) && (repPeriod !== '12' || k <= addMonth(now, 12)); };
    const all = (savedQuotes || []).filter(inPeriod);
    const closed = all.filter((s) => s.closed);
    const jobs = all.filter((s) => !s.closed).map((s) => Object.assign({ f: jobFigures(s) }, s));
    const calCard = () => `<div class="rep-card wide"><div class="cal-head"><h3>${calDays === 'week' ? 'This week' : calDir === 'past' ? 'Looking back' : 'Upcoming'}</h3><div class="cal-ctrls"><div class="seg sm" role="group" aria-label="Past or upcoming" id="calDirSeg">${[['past', 'Past'], ['ahead', 'Upcoming']].map(([k, t]) => `<button type="button" data-caldir="${k}" class="${calDays !== 'week' && calDir === k ? 'on' : ''}"${calDays === 'week' ? ' disabled title="Pick 30, 60 or 90 days first"' : ''}>${t}</button>`).join('')}</div><div class="seg sm" role="group" aria-label="How many days" id="calRange">${[['week', 'This week'], [30, '30 days'], [60, '60 days'], [90, '90 days']].map(([n, t]) => `<button type="button" data-cal="${n}" class="${String(calDays) === String(n) ? 'on' : ''}">${t}</button>`).join('')}</div></div></div>${calendarHtml(savedQuotes || [])}</div>`;
    if (!all.length) { $('#repBody').innerHTML = `<p class="hint">No saved quotes in this period yet.</p><div class="rep-grid">${calCard()}${subsCard()}</div>`; return; }
    if (all.every((s) => s.service === undefined)) { $('#repBody').innerHTML = '<p class="hint warn">The sheet\'s script is out of date, so it doesn\'t send the numbers reports need. Redeploy Code.gs (see README), then press Refresh.</p>'; return; }
    const sum = (arr, fn) => arr.reduce((t, x) => t + (fn(x) || 0), 0);
    const pipe = pipeline(jobs);
    const hours = sum(jobs, (j) => j.hours);
    const estKeep = sum(jobs, (j) => j.f.estKeep);
    const withActual = jobs.filter((j) => j.f.actualKeep != null);
    const actKeepAll = sum(jobs, (j) => (j.f.actualKeep != null ? j.f.actualKeep : j.f.estKeep));
    const grocEst = sum(withActual, (j) => j.groceries), grocAct = sum(withActual, (j) => j.f.spent);
    const tips = sum(jobs, (j) => (j.invoices || []).reduce((t, i) => t + tipOf(i), 0));
    const tiles = [
      ['Quoted', money(pipe.quoted), plural(pipe.nQuoted, 'open quote')],
      ['Unpaid', money(pipe.unpaid), plural(pipe.nUnpaid, 'invoice')],
      ['Paid', money(pipe.paid), plural(pipe.nPaid, 'invoice'), 'good'],
      ['Take-home (estimate)', money(estKeep), 'labor + markup'],
      ['Take-home (with actuals)', money(actKeepAll), withActual.length ? `${withActual.length} of ${plural(jobs.length, 'job')} with spending` : 'no spending recorded yet'],
      ['Tips', money(tips), tips ? 'paid above the invoice' : 'none yet'],
      ['Hours', String(+hours.toFixed(1)), (() => { const w = jobs.filter((j) => j.f.hAct); return w.length ? `${+sum(w, (j) => j.f.hAct).toFixed(1)} actually worked on ${plural(w.length, 'job')} (est. ${+sum(w, (j) => j.hours).toFixed(1)})` : plural(jobs.length, 'job'); })()],
      ['Per hour (estimate)', hours ? money(estKeep / hours) : '—', 'take-home ÷ hours'],
      ['Per hour (with actuals)', hours ? money(actKeepAll / hours) : '—', 'uses spending where recorded'],
      ['Groceries vs estimate', withActual.length ? (grocAct <= grocEst ? '−' : '+') + money(Math.abs(grocAct - grocEst)) : '—', withActual.length ? `${money(grocAct)} spent of ${money(grocEst)}` : 'record spending to compare', withActual.length ? (grocAct <= grocEst ? 'good' : 'warn') : ''],
    ];
    const tileHtml = `<div class="rep-tiles">${tiles.map(([k, v, sub, tone]) => `<div class="rep-tile${tone ? ' ' + tone : ''}"><span>${esc(k)}</span><b>${esc(v)}</b><small>${esc(sub)}</small></div>`).join('')}</div>`;

    // 1. Money by month: paid, invoiced but unpaid, quoted (not invoiced).
    const keys = jobs.map(monthKey).sort();
    let first = from || keys[0] || now, last = repPeriod === '12' ? now : (keys[keys.length - 1] || now);
    if (keys.length && keys[keys.length - 1] > last) last = keys[keys.length - 1];
    if (keys.length && keys[0] < first) first = keys[0];
    const months = []; for (let k = first; k <= last && months.length < 60; k = addMonth(k, 1)) months.push(k);
    const byMonth = months.map((k) => {
      const js = jobs.filter((j) => monthKey(j) === k);
      const paid = sum(js, (j) => j.f.paid), unpaid = sum(js, (j) => Math.max(0, j.f.invoiced - j.f.paid)), quoted = sum(js.filter((j) => !(j.invoices || []).length), (j) => j.total);
      return { k, segs: [['Paid', paid, 's1'], ['Unpaid', unpaid, 's2'], ['Quoted', quoted, 's3']], n: js.length };
    });
    void byMonth; // (money by month is now the Upcoming calendar)

    // 2. Where each dollar goes (estimates).
    const mix = [['Your labor', sum(jobs, (j) => j.labor), 's1'], ['Markup', sum(jobs, (j) => j.markup), 's2'], ['Groceries (estimate)', sum(jobs, (j) => j.groceries), 's3'], ['Materials & misc.', sum(jobs, (j) => j.extras), 's4']];
    const mixChart = splitBar(mix);

    // 3. Groceries: estimate vs spent, per job with spending.
    const grocChart = withActual.length ? pairedBars(withActual.map((j) => ({ label: `${j.number} · ${j.client || 'No client'}`, a: j.groceries, b: j.f.spent }))) : '<p class="hint">Once you record what you spent on a job, it shows here next to the estimate.</p>';

    // 4. Per hour: estimate vs with actuals, per job.
    const rateJobs = jobs.filter((j) => j.hours > 0);
    const rateChart = rateJobs.length ? dotPlot(rateJobs.map((j) => ({ label: `${j.number} · ${j.client || 'No client'}`, a: j.f.estRate, b: j.f.actualRate })), Number(settings.rate) || 0) : '<p class="hint">Add hours to your menu days to see what each job pays per hour.</p>';

    // 5. Table of jobs (also the accessible view of every chart).
    const table = `<div class="rep-table-wrap"><table class="rep-table"><thead><tr><th>Quote</th><th>Client</th><th>Starts</th><th class="n">Hours <i class="info tt" tabindex="0" aria-label="Prep and cook hours from the quote. To use the hours she really worked, enter them under “groceries & prep” on the quote and save." data-tt="Prep and cook hours from the quote. To use the hours she really worked, enter them under “groceries & prep” on the quote and save.">i</i></th><th class="n">Quoted <i class="info tt" tabindex="0" aria-label="The quote total, including tax. Comes from saving the quote to the sheet." data-tt="The quote total, including tax. Comes from saving the quote to the sheet.">i</i></th><th class="n">Invoiced <i class="info tt" tabindex="0" aria-label="Total of the invoices made from this quote. Use “Create invoice” on the quote to fill it in." data-tt="Total of the invoices made from this quote. Use “Create invoice” on the quote to fill it in.">i</i></th><th class="n">Paid <i class="info tt" tabindex="0" aria-label="Money received on those invoices. Mark the invoice paid or partly paid on the quote and enter the amount received." data-tt="Money received on those invoices. Mark the invoice paid or partly paid on the quote and enter the amount received.">i</i></th><th class="n">Groceries est. <i class="info tt" tabindex="0" aria-label="The target grocery budget from the menu in the quote." data-tt="The target grocery budget from the menu in the quote.">i</i></th><th class="n">Spent <i class="info tt" tabindex="0" aria-label="What she really spent on groceries and materials. Click “Record spending” in Saved quotes, enter it under “groceries & prep”, then save." data-tt="What she really spent on groceries and materials. Click “Record spending” in Saved quotes, enter it under “groceries & prep”, then save.">i</i></th><th class="n">Take-home est. <i class="info tt" tabindex="0" aria-label="Her labor plus markup, as quoted." data-tt="Her labor plus markup, as quoted.">i</i></th><th class="n">Take-home actual <i class="info tt" tabindex="0" aria-label="What was billed (or quoted, if not invoiced yet), minus real spending. Fills in once spending or actual hours are recorded." data-tt="What was billed (or quoted, if not invoiced yet), minus real spending. Fills in once spending or actual hours are recorded.">i</i></th><th class="n">Per hour <i class="info tt" tabindex="0" aria-label="Take-home divided by hours. Uses actual take-home and actual hours once they are recorded; otherwise the estimate." data-tt="Take-home divided by hours. Uses actual take-home and actual hours once they are recorded; otherwise the estimate.">i</i></th></tr></thead><tbody>${jobs.map((j) => `<tr><td><button type="button" class="q-link" data-open="${esc(j.id)}" title="Open this quote">${esc(j.number)}</button></td><td>${esc(j.client || '')}</td><td>${esc(j.start || j.date)}</td><td class="n">${+j.hours.toFixed(1)}</td><td class="n">${money(j.total)}</td><td class="n">${j.f.invoiced ? money(j.f.invoiced) : '—'}</td><td class="n">${j.f.paid ? money(j.f.paid) : '—'}</td><td class="n">${money(j.groceries)}</td><td class="n">${j.f.spent ? money(j.f.spent) : '—'}</td><td class="n">${money(j.f.estKeep)}</td><td class="n">${j.f.actualKeep != null ? money(j.f.actualKeep) : '—'}</td><td class="n">${j.hours ? money(j.f.actualRate != null ? j.f.actualRate : j.f.estRate) : '—'}</td></tr>`).join('')}</tbody></table></div>`;

    $('#repBody').innerHTML = `${tileHtml}
      <div class="rep-grid">
        ${calCard()}
        ${subsCard()}
        <div class="rep-card"><h3>Where the money goes <span class="sub">estimates</span></h3>${mixChart}</div>
        <div class="rep-card"><h3>Per hour, by job</h3>${rateChart}</div>
        <div class="rep-card wide"><h3>Groceries: estimate vs spent</h3>${grocChart}</div>
        <div class="rep-card wide"><h3>Jobs</h3>${table}${closed.length ? `<p class="hint">${plural(closed.length, 'closed quote')} left out (${money(sum(closed, (s) => s.total))}): ${closed.map((s) => esc(s.number + (s.closeReason ? ' – ' + s.closeReason : ''))).join(', ')}.</p>` : ''}</div>
      </div>`;
  }
  /* ---------- Subscription clients: no quote, just a name, dietary notes, delivery days and a weekly price, for planning ---------- */
  // Kept on the sheet's Subscriptions tab (one row each); this browser keeps a copy so the calendar shows straight away.
  const LS_SUBS = 'wk.subs.v1';
  let subsCache = readJSON(LS_SUBS);
  if (!Array.isArray(subsCache)) { try { subsCache = JSON.parse(settings.subscriptions || '[]'); } catch (e) { subsCache = []; } } // from the first version, which kept them in Settings
  const subs = () => subsCache || [];
  let subsLoaded = false;
  async function loadSubs() {
    if (!settings.url || subsLoaded) return;
    try {
      const r = await api('listSubs'); subsLoaded = true; subsSync = '';
      // Send up anything saved in this browser that hasn't reached the sheet: all of them the first time the tab is
      // empty, otherwise the ones marked pending (saved while the sheet couldn't be reached).
      const local = subs(); const ids = new Set(r.subs.map((s) => s.id));
      const up = !r.subs.length ? local : local.filter((s) => s.pending && !ids.has(s.id));
      for (const s of up) { const c = Object.assign({}, s); delete c.pending; delete c._allWeeks; await api('saveSub', { sub: c }); }
      const merged = r.subs.concat(up.filter((s) => !ids.has(s.id)).map((s) => { const c = Object.assign({}, s); delete c.pending; return c; }));
      subsCache = merged; writeJSON(LS_SUBS, subsCache);
      if (up.length) say(`Sent ${plural(up.length, 'meal subscription')} to the Google Sheet.`);
      if (!$('#reportView').hidden) renderReports();
    } catch (e) { subsSync = /Unknown action/.test(e.message) ? 'redeploy' : 'offline'; if (!$('#reportView').hidden) renderReports(); }
  }
  let subsSync = ''; // '' = in step with the sheet; 'redeploy' = Code.gs is too old; 'offline' = couldn't reach it
  async function saveSubs(list, changed, removedId) {
    subsCache = list; writeJSON(LS_SUBS, list); renderReports();
    if (!settings.url) return;
    busy('Saving to the sheet…');
    try {
      if (removedId) await api('deleteSub', { id: removedId });
      else if (changed) { const c = Object.assign({}, changed); delete c.pending; delete c._allWeeks; await api('saveSub', { sub: c }); if (changed.pending) { delete changed.pending; writeJSON(LS_SUBS, list); } }
      done();
    }
    catch (e) { done(); if (changed) { changed.pending = true; writeJSON(LS_SUBS, list); } subsSync = /Unknown action/.test(e.message) ? 'redeploy' : 'offline'; renderReports(); say(/Unknown action/.test(e.message) ? 'Saved in this browser. Redeploy Code.gs to keep meal subscriptions in the sheet.' : "Saved in this browser; couldn't reach the sheet.", true); }
  }
  let subEdit = null; // id being edited, or 'new'
  const DAYS3 = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']; // 0 = Monday, as in weekly quotes
  const subTypes = () => splitList(settings.subTypes);
  // A colour per type (shared setting, JSON: {"Postpartum":"magenta"}). Violet is the default; the others are picked to stay
  // clear of the blue/orange/green the calendar uses for quote status. Every use also carries the type's name, so colour is never alone.
  const BASE_COLORS = [['violet', 'Violet'], ['magenta', 'Pink'], ['yellow', 'Gold'], ['graphite', 'Graphite']];
  // Up to 2 colours of her own (shared setting: JSON list of hex codes), offered as c1 / c2 after the built-in four.
  const customColors = () => { try { return (JSON.parse(settings.subCustomColors || '[]') || []).filter((h) => /^#[0-9a-f]{6}$/i.test(h)).slice(0, 2); } catch (e) { return []; } };
  const TYPE_COLORS_ = () => BASE_COLORS.concat(customColors().map((h, i) => ['c' + (i + 1), 'Your colour ' + h.toUpperCase()]));
  const typeColors = () => { try { return JSON.parse(settings.subTypeColors || '{}') || {}; } catch (e) { return {}; } };
  const typeCls = (t) => { const c = typeColors()[t]; return 'tc-' + (TYPE_COLORS_().some((x) => x[0] === c) ? c : 'violet'); };
  // Custom colours get their CSS here; text on them is dark or white, whichever reads better.
  function paintCustomColors() {
    let st = $('#tcCustom'); if (!st) { st = document.createElement('style'); st.id = 'tcCustom'; document.head.appendChild(st); }
    st.textContent = customColors().map((h, i) => {
      const [r, g, b] = [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      const ink = 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.3 ? '#1f1f1a' : '#fff'; const c = '.tc-c' + (i + 1);
      return `.sw${c}, .map-pin${c} i, .cal-ev${c}, .cal-card${c}, .tc-dot${c} { background: ${h}; } .cal-ev${c}, .cal-card${c} { color: ${ink}; } .sub-batch${c} { background: color-mix(in srgb, ${h} 13%, transparent); }`;
    }).join('\n');
  }
  function setCustomColors(list) { settings.subCustomColors = JSON.stringify(list.slice(0, 2)); writeJSON(LS_SETTINGS, settings); paintCustomColors(); renderReports(); if (settings.url) pushShared(['subCustomColors']).catch(() => {}); }
  function setTypeColor(t, c) { const m = typeColors(); m[t] = c; settings.subTypeColors = JSON.stringify(m); writeJSON(LS_SETTINGS, settings); renderReports(); if (settings.url) pushShared(['subTypeColors']).catch(() => {}); }
  const dietsOf = (s) => splitList(s.diet); // stored as "Vegetarian, Gluten-free"
  let typesOpen = false;
  // Length is set in weeks; the sheet keeps the end date (start + weeks, minus a day), so weeks are read back from it.
  // "Mon, Dec 7"; the year only when the date is far off (more than ~10 months away).
  const dayDate = (iso) => { if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || '')) return ''; const [y, m, d] = iso.split('-').map(Number); const t = new Date(y, m - 1, d); const far = Math.abs(t - Date.now()) > 300 * 864e5; return t.toLocaleDateString('en-US', Object.assign({ weekday: 'short', month: 'short', day: 'numeric' }, far ? { year: 'numeric' } : {})); };
  const subWeeks = (s) => { if (!s.start || !s.end || s.end < s.start) return 0; const [y, m, d] = s.start.split('-').map(Number); const [y2, m2, d2] = s.end.split('-').map(Number); return Math.max(1, Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y, m - 1, d) + 86400000) / 604800000)); };
  const subEnd = (start, weeks) => (start && weeks > 0 ? addDays(start, weeks * 7 - 1) : '');
  const subCalc = (price, start, weeks) => {
    const p = Number(price) || 0;
    if (!(weeks > 0)) return `Ongoing (no end date)${p ? ` · ${money(p)} a week` : ''}`;
    return `Ends ${esc(dayDate(subEnd(start, weeks)))} · ${plural(weeks, 'week')} × ${money(p)} = <b>${money(p * weeks)}</b> expected`;
  };
  function subsCard() {
    const list = subs(); const types = subTypes(); const active = list.filter((s) => s.active !== false);
    const perWeek = active.reduce((t, s) => t + (Number(s.price) || 0), 0);
    const booked = active.reduce((t, s) => t + (Number(s.price) || 0) * subWeeks(s), 0);
    const chips = (names, on, attr) => names.map((n) => `<button type="button" class="chip${on.map((x) => x.toLowerCase()).indexOf(n.toLowerCase()) >= 0 ? ' on' : ''}" ${attr}="${esc(n)}">${esc(n)}</button>`).join('');
    const form = (s) => {
      const diets = dietsOf(s); const extra = diets.filter((d) => dietPresets().map((p) => p.toLowerCase()).indexOf(d.toLowerCase()) < 0);
      return `<div class="sub-form" data-sub-form="${esc(s.id || 'new')}">
      <div class="sub-form-head"><span>${s.id ? 'Editing ' + esc(s.name || 'meal subscription') : 'New meal subscription'}</span><div class="sub-acts"><button type="button" class="pill sm" data-sub-save>Save</button><button type="button" class="mini" data-sub-cancel>Cancel</button>${s.id ? '<button type="button" class="mini danger" data-sub-del>Remove</button>' : ''}</div></div>
      <div class="row two"><label>Name <input type="text" data-sf="name" value="${esc(s.name || '')}" placeholder="e.g. The Tanakas"></label>
      <div class="sub-type-pick"><span class="lbl">Type</span><input type="hidden" data-sf="type" value="${esc(s.type || '')}"><div class="seg sm type-seg" role="radiogroup" aria-label="Type">${[''].concat(types, s.type && types.indexOf(s.type) < 0 ? [s.type] : []).map((t) => `<button type="button" role="radio" data-stype="${esc(t)}" aria-checked="${(s.type || '') === t}" class="${(s.type || '') === t ? 'on' : ''}">${t ? `<i class="sw ${typeCls(t)}"></i>` : ''}${esc(t || 'No type')}</button>`).join('')}</div>${types.length ? '' : '<small class="dim">Add types with “Edit meal subscription types”.</small>'}</div></div>
      <div class="sub-days"><span>Dietary needs</span>${chips(dietPresets().concat(extra), diets, 'data-sdiet')}</div>
      <div class="sub-days"><span>Delivery days</span>${DAYS3.map((d, i) => `<button type="button" class="chip${(s.days || []).indexOf(i) >= 0 ? ' on' : ''}" data-sd="${i}">${d}</button>`).join('')}</div>
      <div class="row two"><label>Requested delivery time <input type="text" data-sf="time" value="${esc(s.time || '')}" placeholder="e.g. 9–11am"></label>
      <label>Delivery instructions <input type="text" data-sf="notes" value="${esc(s.notes || '')}" placeholder="e.g. side door, cooler on the porch, gate code 1234"></label></div>
      <label class="sub-addr">Address <input type="text" data-sf="address" value="${esc(s.address || '')}" placeholder="Street, city (used for the map)" autocomplete="street-address"></label>
      <div class="row four"><label>Price per week <span class="unit"><b>$</b><input type="number" min="0" step="1" data-sf="price" value="${s.price ?? ''}"></span></label>
      <label>Portions per delivery <input type="number" min="0" step="1" data-sf="portions" value="${s.portions || ''}" placeholder="e.g. 6"></label>
      <label>Starts <input type="date" data-sf="start" value="${esc(s.start || today())}"></label><label>Weeks <input type="number" min="1" step="1" data-sf="weeks" value="${subWeeks(s) || ''}" placeholder="blank = ongoing"></label></div>
      <p class="sub-calc" data-sub-calc>${subCalc(s.price, s.start || today(), subWeeks(s))}</p>
      <div class="sub-acts"><button type="button" class="pill sm" data-sub-save>Save</button><button type="button" class="mini" data-sub-cancel>Cancel</button>${s.id ? '<button type="button" class="mini danger" data-sub-del>Remove</button>' : ''}</div>
    </div>`;
    };
    // Paid weeks: one box per week of service (weeks run from the start date). Set-length: every week; ongoing: up to this week.
    const subWeekList = (s) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(s.start || '')) return [];
      const todayIso = today(); const n = subWeeks(s) || Math.max(1, Math.floor((dateOf(todayIso) - dateOf(s.start)) / 604800000) + 1);
      return Array.from({ length: Math.min(n, 104) }, (_, i) => { const iso = addDays(s.start, i * 7); return { iso, n: i + 1, started: iso <= todayIso }; });
    };
    const owedOf = (s) => { const paid = s.paid || []; return subWeekList(s).filter((w) => w.started && paid.indexOf(w.iso) < 0).length * (Number(s.price) || 0); };
    const weeksRow = (s) => {
      const ws = subWeekList(s); if (!ws.length || s.active === false) return '';
      const paid = s.paid || []; const started = ws.filter((w) => w.started); const paidN = started.filter((w) => paid.indexOf(w.iso) >= 0).length; const owed = owedOf(s);
      const show = ws.length > 12 && !s._allWeeks ? ws.slice(Math.max(0, started.length - 9), Math.max(12, started.length + 3)) : ws;
      return `<div class="sub-weeks sub-cols"><span></span><span class="sw-sum">${started.length ? `Paid ${paidN} of ${plural(started.length, 'week')} so far` : 'Starts soon'}${owed ? `<b class="owed">${money(owed)} owed</b>` : started.length ? (s.end && s.end < today() ? '<b class="paid-up">All paid</b>' : '<b class="paid-up">Current</b>') : ''}</span>${show.length < ws.length ? `<button type="button" class="mini" data-weeks-all="${esc(s.id)}">All ${ws.length} weeks</button>` : ''}<span class="wk-boxes">${show.map((w) => `<label class="wk${w.started ? '' : ' later'}${paid.indexOf(w.iso) >= 0 ? ' on' : ''}" title="Week ${w.n}, from ${esc(dayDate(w.iso))}${w.started ? '' : ' (not started yet)'}"><input type="checkbox" data-paid-week="${w.iso}" data-sub="${esc(s.id)}"${paid.indexOf(w.iso) >= 0 ? ' checked' : ''}><span>Wk ${w.n}<small>${esc(dayDate(w.iso).replace(/^\w+, /, ''))}</small></span></label>`).join('')}</span></div>`;
    };
    const item = (s) => (subEdit === s.id ? form(s) : `<div class="sub-rec"><div class="sub-item sub-cols${s.active === false ? ' off' : ''}"><span class="sw ${typeCls(s.type)}"></span><b>${esc(s.name || 'Unnamed')}${s.address ? `<small>${esc(s.address)}</small>` : ''}</b><span>${(s.days || []).slice().sort().map((i) => DAYS3[i]).join(', ') || 'no days yet'}${s.time ? `<small>${esc(s.time)}</small>` : ''}</span><span>${s.price ? money(s.price) + '/wk' : ''}${s.portions ? `<small>${plural(s.portions, 'portion')} each delivery</small>` : ''}</span><span class="dim">${esc(dietsOf(s).join(', '))}</span><span class="dim">${s.start ? esc(dayDate(s.start)) : ''}${s.end ? ` – ${esc(dayDate(s.end))}<small>${plural(subWeeks(s), 'week')} · ${money((Number(s.price) || 0) * subWeeks(s))} total</small>` : '<small>ongoing</small>'}</span><button type="button" class="mini" data-sub-edit="${esc(s.id)}">Edit</button></div>${weeksRow(s)}</div>`);
    // Grouped by type. Each group's header is its batch plan: how many clients, on which days, and their dietary needs.
    const known = (s) => s.type && types.indexOf(s.type) >= 0;
    const groups = types.concat(list.some((s) => !known(s)) ? [''] : []).map((t) => {
      const all = list.filter((s) => (t ? s.type === t : !known(s))); if (!all.length) return '';
      const who = all.filter((s) => s.active !== false);
      const perDay = DAYS3.map((d, i) => { const on = who.filter((s) => (s.days || []).indexOf(i) >= 0); return [d, on.length, on.reduce((x, s) => x + (Number(s.portions) || 0), 0)]; }).filter((x) => x[1]);
      const diet = {}; who.forEach((s) => dietsOf(s).forEach((d) => (diet[d] = (diet[d] || 0) + 1)));
      const wk = who.reduce((x, s) => x + (Number(s.price) || 0), 0);
      return `<div class="sub-group"><div class="sub-batch sub-cols ${t ? typeCls(t) : 'tc-violet'}"><i class="sw ${t ? typeCls(t) : 'tc-violet'}"></i><b>${esc(t || 'No type')}<small>${plural(who.length, 'client')}</small></b><span>${perDay.map(([d, n, por]) => `${d} ×${n}${por ? ` <small>(${plural(por, 'portion')})</small>` : ''}`).join(' · ') || 'no days set'}</span><span>${wk ? `${money(wk)}/wk` : ''}</span><span class="dim">${Object.entries(diet).map(([d, n]) => `${n} ${esc(d.toLowerCase())}`).join(', ') || 'no dietary needs'}</span><span></span><span></span></div><div class="sub-list">${all.map(item).join('')}</div></div>`;
    }).join('');
    return `<div class="rep-card wide subs"><div class="cal-head"><h3>Meal subscriptions</h3><div class="sub-head-acts"><button type="button" class="mini" data-types-toggle>${typesOpen ? 'Done with types' : 'Edit meal subscription types'}</button>${subEdit ? '' : '<button type="button" class="pill-btn sm" data-sub-add>+ Add meal subscription</button>'}</div></div>
      ${typesOpen ? `<div class="sub-types"><span>Types</span>${types.map((t) => `<span class="chip type-chip ${typeCls(t)}">${esc(t)}<span class="tc-pick" role="group" aria-label="Colour for ${esc(t)}">${TYPE_COLORS_().map(([c, n]) => `<button type="button" class="tc-dot tc-${c}${typeCls(t) === 'tc-' + c ? ' on' : ''}" data-type-color="${c}" data-type="${esc(t)}" title="${n}" aria-label="${n}" aria-pressed="${typeCls(t) === 'tc-' + c}"></button>`).join('')}</span><button type="button" class="x" data-type-del="${esc(t)}" aria-label="Remove ${esc(t)}">&times;</button></span>`).join('')}<span class="tc-custom" role="group" aria-label="Your colours">Your colours ${customColors().map((h, i) => `<span class="tc-own"><i class="tc-dot tc-c${i + 1}" title="${h.toUpperCase()}"></i><button type="button" class="x" data-custom-del="${i}" aria-label="Remove colour ${h.toUpperCase()}">&times;</button></span>`).join('')}${customColors().length < 2 ? '<label class="tc-add" title="Add a colour of your own"><input type="color" id="newCustomColor" value="#2a9d8f" aria-label="Add a colour of your own"><span aria-hidden="true">+</span></label>' : ''}</span><input type="text" id="newSubType" placeholder="Add a type, e.g. Postpartum box"><button type="button" class="mini" data-type-add>Add</button></div>` : ''}
      ${list.length ? `<p class="cal-sum">${plural(active.length, 'active meal subscription')} · ${money(perWeek)} a week · about ${money((perWeek * 52) / 12)} a month${booked ? ` · ${money(booked)} expected from set-length ones` : ''}${(() => { const o = active.reduce((t, s) => t + owedOf(s), 0); return o ? ` · <b class="owed">${money(o)} owed</b>` : ''; })()}</p>` : '<p class="cal-sum">Regular clients without a quote: they show on the calendar on their delivery days.</p>'}
      ${settings.url && subsSync === 'redeploy' && list.length ? '<p class="sync-note">These are only in this browser. Redeploy Code.gs and they\'ll be sent to the sheet\'s Meal subscriptions tab automatically.</p>' : ''}
      ${settings.url && subsSync === 'offline' && list.some((s) => s.pending) ? '<p class="sync-note">Some changes are only in this browser; they\'ll go to the sheet next time it can be reached.</p>' : ''}
      ${subEdit === 'new' ? form({ days: [] }) : ''}
      ${groups ? `<div class="sub-cols sub-head" aria-hidden="true"><span></span><span>Client</span><span>Delivery</span><span>Price</span><span>Dietary needs</span><span>Dates</span><span></span></div>` : ''}
      ${groups}
    </div>`;
  }
  // Tick a week paid / unpaid: saved straight away.
  const subsShowAll = new Set();
  $('#repBody').addEventListener('change', (e) => {
    const w = e.target.dataset.paidWeek; if (!w) return;
    const list = subs(); const s = list.find((x) => x.id === e.target.dataset.sub); if (!s) return;
    const paid = new Set(s.paid || []); if (e.target.checked) paid.add(w); else paid.delete(w);
    s.paid = [...paid].sort(); saveSubs(list, s);
  });
  $('#repBody').addEventListener('click', (e) => { const b = e.target.closest('[data-weeks-all]'); if (!b) return; const s = subs().find((x) => x.id === b.dataset.weeksAll); if (s) { s._allWeeks = true; renderReports(); } });
  $('#repBody').addEventListener('change', (e) => { if (e.target.id === 'newCustomColor') setCustomColors(customColors().concat([e.target.value.toLowerCase()])); });
  paintCustomColors();
  $('#repBody').addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.id === 'newSubType') { e.preventDefault(); $('[data-type-add]').click(); } });
  async function saveTypes(list) { settings.subTypes = list.join(', '); writeJSON(LS_SETTINGS, settings); renderReports(); if (settings.url) pushShared(['subTypes']).catch(() => {}); }
  // Live end date and expected revenue while she types price, start or weeks.
  $('#repBody').addEventListener('input', (e) => {
    const f = e.target.closest('[data-sub-form]'); if (!f || !/price|start|weeks/.test(e.target.dataset.sf || '')) return;
    const v = (k) => f.querySelector(`[data-sf="${k}"]`).value;
    f.querySelector('[data-sub-calc]').innerHTML = subCalc(v('price'), v('start') || today(), Math.round(Number(v('weeks')) || 0));
  });
  $('#repBody').addEventListener('click', (e) => {
    const t = e.target;
    if (t.closest('[data-sub-add]')) { subEdit = 'new'; renderReports(); return; }
    if (t.closest('[data-types-toggle]')) { typesOpen = !typesOpen; renderReports(); if (typesOpen) setTimeout(() => $('#newSubType') && $('#newSubType').focus(), 0); return; }
    if (t.closest('[data-type-add]')) { const v = ($('#newSubType').value || '').trim(); if (v && subTypes().map((x) => x.toLowerCase()).indexOf(v.toLowerCase()) < 0) saveTypes(subTypes().concat([v])); return; }
    const cd = t.closest('[data-custom-del]'); if (cd) { const l = customColors(); l.splice(Number(cd.dataset.customDel), 1); setCustomColors(l); return; }
    const tcb = t.closest('[data-type-color]'); if (tcb) { setTypeColor(tcb.dataset.type, tcb.dataset.typeColor); return; }
    const td = t.closest('[data-type-del]'); if (td) { saveTypes(subTypes().filter((x) => x !== td.dataset.typeDel)); return; }
    const stb = t.closest('[data-stype]'); if (stb) { const g = stb.parentElement; $$('[data-stype]', g).forEach((x) => { const on = x === stb; x.classList.toggle('on', on); x.setAttribute('aria-checked', on); }); g.parentElement.querySelector('[data-sf="type"]').value = stb.dataset.stype; return; }
    const dc = t.closest('[data-sdiet]'); if (dc) { dc.classList.toggle('on'); return; }
    const ed = t.closest('[data-sub-edit]'); if (ed) { subEdit = ed.dataset.subEdit; renderReports(); return; }
    const f = t.closest('[data-sub-form]'); if (!f) return;
    const sd = t.closest('[data-sd]'); if (sd) { sd.classList.toggle('on'); return; }
    if (t.closest('[data-sub-cancel]')) { subEdit = null; renderReports(); return; }
    const id = f.dataset.subForm; const list = subs();
    if (t.closest('[data-sub-del]')) { if (confirm('Remove this meal subscription?')) { subEdit = null; saveSubs(list.filter((s) => s.id !== id), null, id); } return; }
    if (t.closest('[data-sub-save]')) {
      const v = (k) => f.querySelector(`[data-sf="${k}"]`).value.trim();
      const prev = list.find((x) => x.id === id) || {};
      const rec = { paid: prev.paid || [], id: id === 'new' ? uid() : id, name: v('name'), type: v('type'), time: v('time'), notes: v('notes'), address: v('address'), portions: Math.max(0, Math.round(Number(v('portions')) || 0)), price: Number(v('price')) || 0, diet: $$('[data-sdiet].on', f).map((b) => b.dataset.sdiet).join(', '), start: v('start'), end: subEnd(v('start'), Math.round(Number(v('weeks')) || 0)), days: $$('[data-sd].on', f).map((b) => Number(b.dataset.sd)), active: true };
      if (!rec.name) { f.querySelector('[data-sf="name"]').focus(); return; }
      subEdit = null; saveSubs(id === 'new' ? list.concat([rec]) : list.map((s) => (s.id === id ? Object.assign({}, s, rec) : s)), rec);
    }
  });

  /* ---------- Upcoming calendar: the next 30, 60 or 90 days, each job on the days it's served, coloured by status ---------- */
  let calDays = 'week'; // 'week' = this week (Sun–Sat) with details in each day; or 30 / 60 / 90 days ahead
  let calDir = 'ahead'; // 30/60/90 days 'ahead' from today, or in the 'past' up to today
  let calSel = ''; // the day she clicked into (ISO), shown in full under the calendar
  const isoOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const dateOf = (iso) => { const [y, m, d] = String(iso).split('-').map(Number); return new Date(y, m - 1, d); };
  // The days a saved job is served: weekly jobs on their weekdays between start and end, otherwise every day from start to end.
  function serviceDates(s) {
    const start = s.start || ''; if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) return [];
    const end = /^\d{4}-\d{2}-\d{2}$/.test(s.end || '') && s.end >= start ? s.end : start;
    const wds = s.sched && s.sched.mode === 'weeks' ? (s.sched.weekdays || []) : null; // 0 = Monday
    const out = []; const d = dateOf(start); const last = dateOf(end);
    for (let i = 0; d <= last && i < 400; i++, d.setDate(d.getDate() + 1)) { if (!wds || !wds.length || wds.indexOf((d.getDay() + 6) % 7) >= 0) out.push(isoOf(d)); }
    return out;
  }
  // Calendar colour for a quote: its job type. Saved quotes carry jobType once Code.gs is redeployed; until then it's
  // worked out the same way the quote does (more than one cooking day = recurring).
  const jobKind = (s) => (s.jobType === 'recurring' || s.jobType === 'one-off' ? s.jobType : serviceDates(s).length > 1 ? 'recurring' : 'one-off');
  const jtCls = (s) => (jobKind(s) === 'recurring' ? 'jt-rec' : 'jt-one');
  const stCell = (st, short) => `<span class="st ${st.st}">${short ? st.short : st.label}</span>`;
  function jobStatus(s) {
    const invs = s.invoices || [];
    if (quotePaid(s)) return { cls: 's1', st: 'st-paid', label: 'Paid', short: 'Paid', mid: 'Paid' };
    if (invs.length) return invs.some(isPartly) ? { cls: 's2', st: 'st-part', label: 'Partly paid', short: 'Part', mid: 'Part paid' } : { cls: 's2', st: 'st-inv', label: 'Invoiced, unpaid', short: 'Inv', mid: 'Invoiced' };
    return { cls: 's3', st: 'st-quote', label: 'Quoted', short: 'Quote', mid: 'Quoted' };
  }
  function calendarHtml(list) {
    // 'next10' (home): ten days from today, today first, with the same detail cards as This week.
    const rolling = calDays === 'next10'; const week = calDays === 'week' || rolling;
    const now = new Date(); now.setHours(0, 0, 0, 0); const todayIso = isoOf(now);
    const span = rolling ? 10 : calDays === 'week' ? 7 : calDays;
    const from = new Date(now); if (calDays === 'week') from.setDate(from.getDate() - from.getDay()); else if (!rolling && calDir === 'past') from.setDate(from.getDate() - span + 1); const to = new Date(from); to.setDate(to.getDate() + span - 1);
    const fromIso = isoOf(from), toIso = isoOf(to);
    const byDay = {};
    list.filter((s) => !s.closed).forEach((s) => serviceDates(s).forEach((iso) => { if (iso >= fromIso && iso <= toIso) (byDay[iso] = byDay[iso] || []).push(s); }));
    // Subscriptions: on their delivery days from their start (and until their end, if set).
    subs().filter((s) => s.active !== false && (s.days || []).length).forEach((s) => {
      const d = new Date(from);
      for (let i = 0; i < span; i++, d.setDate(d.getDate() + 1)) {
        const iso = isoOf(d); if ((s.start && iso < s.start) || (s.end && iso > s.end)) continue;
        if (s.days.indexOf((d.getDay() + 6) % 7) >= 0) {
          // Same type, same day: one chip ("Postpartum box ×3") so batches are easy to plan.
          const day = (byDay[iso] = byDay[iso] || []); const g = s.type && day.find((x) => x.sub && x.typeGroup === s.type);
          if (g) g.members.push(s); else day.push({ sub: s, typeGroup: s.type || '', members: [s] });
        }
      }
    });
    const n = Object.values(byDay).reduce((t, x) => t + x.filter((s) => !s.sub).length, 0);
    const jobs = new Set(Object.values(byDay).flat().filter((s) => !s.sub).map((s) => s.id)).size;
    const subDays = Object.values(byDay).reduce((t, x) => t + x.filter((s) => s.sub).reduce((u, s) => u + s.members.length, 0), 0);
    const subTip = (s) => `<b>${s.typeGroup || 'Meal subscription'}</b>${s.members.map((x) => `<br>${x.name}${x.time ? ' · ' + x.time : ''}${x.diet ? ' · ' + x.diet.toLowerCase() : ''}${x.notes ? '<br><small>' + x.notes + '</small>' : ''}`).join('')}`;
    const jobTip = (s, st) => `<b>${s.client || 'No client'}</b>${s.title ? '<br>' + s.title : ''}<br>${s.number} · ${money(s.total)} · ${jobKind(s) === 'recurring' ? 'Recurring' : 'One-off'}<br><i class="sw ${st.cls}"></i>${st.label}<br><small>Click to open</small>`;
    // Compact chip (30/60/90 days) or a detail card (this week).
    const chip = (s) => {
      if (s.sub) {
        const m = s.members; const label = s.typeGroup ? `${s.typeGroup}${m.length > 1 ? ' ×' + m.length : ''}` : s.sub.name;
        if (!week) return `<span class="cal-ev ${typeCls(s.typeGroup || s.sub.type)} sub" data-tt="${esc(subTip(s))}">${esc(label)}</span>`;
        return `<div class="cal-card ${typeCls(s.typeGroup || s.sub.type)}"><b>${esc(label)}</b>${m.map((x) => `<span class="cc-line">${s.typeGroup ? esc(x.name) : ''}${x.time ? `<em>${esc(x.time)}</em>` : ''}${x.portions ? `<small>${plural(x.portions, 'portion')}</small>` : ''}${x.diet ? `<small>${esc(x.diet)}</small>` : ''}${x.notes ? `<small class="cc-note">${esc(x.notes)}</small>` : ''}</span>`).join('')}</div>`;
      }
      const st = jobStatus(s);
      if (!week) return `<button type="button" class="cal-ev ${jtCls(s)}" data-open="${esc(s.id)}" data-tt="${esc(jobTip(s, st))}">${stCell(st, true)}${esc(s.client || s.title || s.number)}</button>`;
      return `<button type="button" class="cal-card ${jtCls(s)}" data-open="${esc(s.id)}" title="Open this quote"><span class="cc-top"><b>${esc(s.client || s.title || s.number)}</b>${stCell(Object.assign({}, st, { label: st.mid }))}</span>${s.title && s.client ? `<span class="cc-line">${esc(s.title)}</span>` : ''}<span class="cc-line"><small>${esc(s.number)} · ${money(s.total)} · ${jobKind(s) === 'recurring' ? 'Recurring' : 'One-off'}</small></span></button>`;
    };
    // Whole weeks (Sunday first) from this week to the week of the last day.
    const first = new Date(from); if (!rolling) first.setDate(first.getDate() - first.getDay());
    const cells = []; const d = new Date(first);
    while (d <= to || (!rolling && d.getDay() !== 0)) {
      const iso = isoOf(d); const inRange = iso >= fromIso && iso <= toIso; const evs = inRange ? byDay[iso] || [] : [];
      const monthTag = (rolling ? `<span class="cal-wdn">${iso === todayIso ? 'Today' : d.toLocaleDateString('en-US', { weekday: 'short' })}</span>` : '') + (d.getDate() === 1 || iso === fromIso ? `<span class="cal-mon">${d.toLocaleDateString('en-US', { month: 'short' })}</span>` : '');
      cells.push(`<div class="cal-cell${inRange ? '' : ' out'}${iso === todayIso ? ' today' : ''}${week && iso < todayIso ? ' past' : ''}${iso === calSel ? ' sel' : ''}"${inRange ? ` data-day="${iso}" role="button" tabindex="0" aria-label="See everything on ${esc(niceDate(iso))}"` : ''}><span class="cal-d">${monthTag}${d.getDate()}</span>${evs.map(chip).join('')}</div>`);
      d.setDate(d.getDate() + 1);
      if (cells.length > 7 * 16) break;
    }
    if (calSel && (calSel < fromIso || calSel > toIso)) calSel = '';
    // The day she clicked into: everything on it, in full.
    let detail = '';
    if (calSel) {
      const evs = byDay[calSel] || [];
      const jobsOn = evs.filter((s) => !s.sub); const subsOn = evs.filter((s) => s.sub).flatMap((s) => s.members);
      detail = `<div class="cal-day" id="calDay"><div class="cal-day-head"><h4>${esc(dateOf(calSel).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }))}</h4><button type="button" class="mini" data-day-close>Close</button></div>
        ${evs.length ? '' : '<p class="hint">Nothing scheduled.</p>'}
        ${(() => { const pins = dayPins(jobsOn, subsOn); dayMapPins = pins; return pins.length ? '<div class="day-map" id="dayMap" role="img" aria-label="Map of the client addresses for this day, with markets nearby"></div><p class="map-note" id="dayMapNote"></p>' : (evs.length ? '<p class="map-note">Add addresses to see them on a map: client address on the quote, or Address on the meal subscription.</p>' : ''); })()}
        ${jobsOn.length ? `<h5>Quoted jobs</h5>${jobsOn.map((s) => { const st = jobStatus(s); return `<div class="cd-row"><i class="sw ${jtCls(s)}"></i><div><b>${esc(s.client || 'No client')}</b>${s.title ? ` · ${esc(s.title)}` : ''}<small>${esc(s.number)} · ${money(s.total)} · ${st.label}${s.start ? ` · ${esc(niceDate(s.start))}${s.end && s.end !== s.start ? ' to ' + esc(niceDate(s.end)) : ''}` : ''}</small>${quoteAddr(s) ? `<small>${esc(quoteAddr(s))}</small>` : ''}</div><span class="cd-acts">${dirLink(quoteAddr(s))}<button type="button" class="mini" data-open="${esc(s.id)}">Open quote</button></span></div>`; }).join('')}` : ''}
        ${subsOn.length ? `<h5>Meal subscription deliveries</h5>${subsOn.slice().sort((x, y) => timeMins(x.time) - timeMins(y.time)).map((x) => `<div class="cd-row"><i class="sw ${typeCls(x.type)}"></i><div><b>${esc(x.name)}</b>${x.type ? ` · ${esc(x.type)}` : ''}<small>${[x.time ? 'Deliver ' + x.time : 'No delivery time set', x.portions ? plural(x.portions, 'portion') : '', x.diet, x.price ? money(x.price) + '/wk' : ''].filter(Boolean).map(esc).join(' · ')}</small>${x.address ? `<small>${esc(x.address)}</small>` : ''}${x.notes ? `<small class="cc-note">${esc(x.notes)}</small>` : ''}</div><span class="cd-acts">${dirLink(x.address)}</span></div>`).join('')}` : ''}
        ${dayMapPins.length ? '<div class="day-markets" id="dayMarkets"></div>' : ''}
      </div>`;
    }
    const range = rolling ? 'in the next 10 days' : week ? 'this week' : calDir === 'past' ? `in the last ${calDays} days` : `in the next ${calDays} days`;
    const usedTypes = [...new Set(Object.values(byDay).flat().filter((s) => s.sub).map((s) => s.typeGroup || s.sub.type || ''))];
    const subLegend = usedTypes.map((t) => [t || 'No type', 0, t ? typeCls(t) : 'tc-violet']);
    return `<div class="cal-legend"><span class="lg-group"><span class="lg-title">Quoted jobs</span>${legend([['One-off', 0, 'jt-one'], ['Recurring', 0, 'jt-rec']])}</span>${subLegend.length ? `<span class="lg-group"><span class="lg-title">Meal subscriptions</span>${legend(subLegend)}</span>` : ''}</div>
      <p class="cal-sum">${n ? `${plural(n, 'cooking day')} across ${plural(jobs, 'job')}` : 'No quoted jobs'}${subDays ? `, plus ${plural(subDays, 'meal subscription delivery', 'meal subscription deliveries')}` : ''} ${range}. Click a day to see everything on it.</p>
      <div class="cal${week ? ' week' : ''}${rolling ? ' rolling' : ''}">${rolling ? '' : `<div class="cal-wd">${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((w) => `<span>${w}</span>`).join('')}</div>`}<div class="cal-grid">${cells.join('')}</div></div>${detail}`;
  }
  $('#repBody').addEventListener('click', (e) => {
    const r = e.target.closest('[data-cal]'); if (r) { calDays = r.dataset.cal === 'week' ? 'week' : Number(r.dataset.cal); renderReports(); setRoute(calRoute()); return; }
    const dr = e.target.closest('[data-caldir]'); if (dr) { calDir = dr.dataset.caldir; renderReports(); setRoute(calRoute()); return; }
    const ev = e.target.closest('[data-open]'); if (ev) { openSavedById(ev.dataset.open); return; }
    if (e.target.closest('[data-day-close]')) { calSel = ''; renderReports(); setRoute(calRoute()); return; }
    const day = e.target.closest('[data-day]'); if (day) openDay(day.dataset.day);
  });
  $('#repBody').addEventListener('keydown', (e) => { const day = e.target.closest('[data-day]'); if (day && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openDay(day.dataset.day); } });
  // "9–11am" → 540, "1–3pm" → 780, "5pm" → 1020; no time sorts last. The am/pm of a range applies to its first time too.
  function timeMins(t) {
    const s = String(t || '').toLowerCase(); const m = s.match(/(\d{1,2})(?::(\d{2}))?\s*([ap]m)?(?:\s*[–-]\s*(\d{1,2})(?::\d{2})?\s*([ap]m)?)?/); if (!m) return 1e4;
    const a = Number(m[1]) % 12; let mer = m[3];
    if (!mer && m[5]) mer = m[5] === 'pm' && a > Number(m[4]) % 12 ? 'am' : m[5]; // "11–1pm" starts at 11am, "1–3pm" at 1pm
    return (a + (mer === 'pm' ? 12 : 0)) * 60 + Number(m[2] || 0);
  }

  /* ---------- Day map: a pin per client address (Leaflet + OpenStreetMap, loaded only when a day with addresses is opened) ---------- */
  let dayMapPins = [];
  // Quote addresses: from the saved list (newer Code.gs), else from past quotes already loaded for reuse.
  const quoteAddr = (s) => s.address || (lib.addrById || {})[s.id] || '';
  function dayPins(jobsOn, subsOn) {
    const pins = [];
    jobsOn.forEach((s) => { const a = quoteAddr(s); if (a) pins.push({ addr: a, name: s.client || s.title || s.number, sub: [s.title, jobStatus(s).label].filter(Boolean).join(' · '), cls: jtCls(s), what: `${jobKind(s) === 'recurring' ? 'Recurring' : 'One-off'} job`, lines: [[s.number, s.title].filter(Boolean).join(' · '), `${money(s.total)} · ${jobStatus(s).label}`] }); });
    subsOn.forEach((x) => { if (x.address) pins.push({ addr: x.address, name: x.name, sub: [x.time, x.type].filter(Boolean).join(' · '), cls: typeCls(x.type), what: x.type ? `Meal subscription · ${x.type}` : 'Meal subscription', lines: [x.time ? 'Deliver ' + x.time : 'No delivery time set', [x.portions ? plural(x.portions, 'portion') : '', x.diet].filter(Boolean).join(' · '), x.notes ? '“' + x.notes + '”' : ''] }); });
    return pins;
  }
  // One tap to directions: Apple Maps on iPhone, iPad and Mac; Google Maps everywhere else.
  const isApple = /iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent);
  const dirUrl = (addr) => (isApple ? 'https://maps.apple.com/?daddr=' : 'https://www.google.com/maps/dir/?api=1&destination=') + encodeURIComponent(addr);
  const dirLink = (addr) => (addr ? `<a class="mini dir-link" href="${esc(dirUrl(addr))}" target="_blank" rel="noopener">Directions</a>` : '');
  const GEO_KEY = 'wk.geo.v1';
  let leafletP = null;
  function loadLeaflet() {
    if (window.L) return Promise.resolve(window.L);
    return (leafletP = leafletP || new Promise((res, rej) => {
      const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css'; document.head.appendChild(css);
      const js = document.createElement('script'); js.src = 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js';
      js.onload = () => res(window.L); js.onerror = () => { leafletP = null; rej(new Error('map library')); }; document.head.appendChild(js);
    }));
  }
  // Addresses → coordinates with OpenStreetMap's free lookup. Each address is looked up once and kept in this browser;
  // new ones go one at a time, a second apart, as the service asks.
  let geoQueue = Promise.resolve();
  function geocode(addr) {
    const key = addr.trim().toLowerCase(); const cache = readJSON(GEO_KEY) || {};
    if (key in cache) return Promise.resolve(cache[key]);
    geoQueue = geoQueue.then(() => new Promise((r) => setTimeout(r, 1100))).then(async () => {
      const c2 = readJSON(GEO_KEY) || {}; if (key in c2) return c2[key];
      let hit = null;
      try { const res = await fetch('https://nominatim.openstreetmap.org/search?format=json&limit=1&q=' + encodeURIComponent(addr)); const j = await res.json(); if (j && j[0]) hit = [Number(j[0].lat), Number(j[0].lon)]; } catch (e) { return undefined; } // offline: try again next time
      c2[key] = hit; writeJSON(GEO_KEY, c2); return hit;
    });
    return geoQueue;
  }
  let dayMap = null;
  async function drawDayMap() {
    const el = $('#dayMap'); if (!el) return; const note = $('#dayMapNote');
    const pins = dayMapPins.slice(); const home = (settings.address || '').trim();
    if (home) pins.push({ addr: home, name: settings.business || 'Your kitchen', sub: 'Home base', cls: 'home' });
    if ((settings.mapsKey || '').trim()) { try { await drawGoogleDayMap(el, note, pins); return; } catch (e) { console.warn('Google Maps', e); if (!document.body.contains(el)) return; if (note) note.textContent = "Google Maps didn't load (check the API key in Settings), so this is the free map."; } }
    let L; try { L = await loadLeaflet(); } catch (e) { el.remove(); if (note) note.textContent = "Couldn't load the map right now."; return; }
    if (!document.body.contains(el)) return;
    if (dayMap) { try { dayMap.remove(); } catch (e) {} }
    dayMap = L.map(el, { scrollWheelZoom: false, zoomControl: true });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap contributors' }).addTo(dayMap);
    dayMap.setView([34.05, -118.25], 9);
    const pts = []; const missing = [];
    if (note) note.textContent = 'Finding addresses…';
    for (const p of pins) {
      const ll = await geocode(p.addr); if (!document.body.contains(el)) return;
      if (!ll) { if (p.cls !== 'home') missing.push(p.name); continue; }
      const icon = p.cls === 'home' ? L.divIcon({ className: 'map-pin home', html: '<i></i>', iconSize: [18, 18], iconAnchor: [9, 9] }) : L.icon({ iconUrl: await pchanPin(colorOf(p.cls)), iconSize: [34, 34], iconAnchor: [17, 17], className: 'pchan-pin' });
      // Tap a pin: straight to directions. Hover (on a computer) shows who it is.
      const m = L.marker(ll, { icon, title: p.name, keyboard: true }).addTo(dayMap);
      if (m.bindTooltip) m.bindTooltip(`<b>${esc(p.name)}</b>${p.what ? '<br>' + esc(p.what) : p.sub ? '<br>' + esc(p.sub) : ''}`, { direction: 'top', offset: [0, -14] });
      if (m.bindPopup) m.bindPopup(clientCard(p), { maxWidth: 280, className: 'mk-popup' });
      pts.push(ll);
    }
    if (pts.length === 1) dayMap.setView(pts[0], 13); else if (pts.length) dayMap.fitBounds(pts, { padding: [28, 28], maxZoom: 14 });
    if (note) note.textContent = missing.length ? `Couldn't find on the map: ${missing.join(', ')}. Check those addresses.` : '';
    if (pts.length) addMarkets(L, dayMap, el, pts);
  }
  /* ---------- Google Maps version (when Settings has a Google Maps API key) ----------
     Google's terms only allow Places results on a Google map, so with a key the whole day map is Google's:
     a black & white styled map, Google geocoding, and Places text search for markets with that day's hours. */
  let gmapsP = null;
  function loadGoogleMaps() {
    if (window.google && google.maps && google.maps.importLibrary) return Promise.resolve(google.maps);
    return (gmapsP = gmapsP || new Promise((res, rej) => {
      window.__wkMapsReady = () => res(google.maps);
      window.gm_authFailure = () => { gmapsP = null; rej(new Error('Google Maps key was refused')); };
      const s = document.createElement('script');
      s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(settings.mapsKey.trim())}&v=weekly&loading=async&callback=__wkMapsReady`;
      s.async = true; s.onerror = () => { gmapsP = null; rej(new Error('Google Maps script')); }; document.head.appendChild(s);
      setTimeout(() => rej(new Error('Google Maps timed out')), 15000);
    }));
  }
  /* Settings › Configuration › Test Google Maps: loads the map script, then tries one address lookup and one place search,
     so she can see which of the three APIs the key can use. */
  $('#btnTestMaps').addEventListener('click', async () => {
    const st = $('#mapsTestStatus'); const key = ($('[data-s="mapsKey"]').value || '').trim();
    if (!key) { st.textContent = 'Paste the API key first.'; st.className = 'status err'; return; }
    if (window.google && google.maps && settings.mapsKey !== key) { st.textContent = 'Key changed since the map loaded: reload the page, then test again.'; st.className = 'status err'; return; }
    settings.mapsKey = key;
    const res = []; const ok = (name, good, why) => res.push(`${good ? '✓' : '✗'} ${name}${why ? ` (${why})` : ''}`);
    const show = () => { st.innerHTML = res.map(esc).join('<br>'); st.className = 'status' + (res.some((r) => r[0] === '✗') ? ' err' : ' ok'); };
    st.textContent = 'Testing…'; st.className = 'status';
    let maps;
    try {
      // A refused key (wrong site restriction, API off, no billing) is reported by Google a moment after the script loads.
      maps = await loadGoogleMaps();
      await Promise.race([new Promise((r) => setTimeout(r, 2500)), new Promise((_, rej) => { const prev = window.gm_authFailure; window.gm_authFailure = () => { if (prev) prev(); rej(new Error('key refused')); }; })]);
      ok('Maps JavaScript API', true);
    } catch (e) { ok('Maps JavaScript API', false, /refused/.test(e.message) ? 'key refused: check the website restriction, that the API is on, and billing' : e.message); show(); return; }
    try { const { Geocoder } = await maps.importLibrary('geocoding'); const r = await new Geocoder().geocode({ address: (settings.address || '').trim() || 'Los Angeles, CA' }); ok('Geocoding API', !!(r.results && r.results.length)); }
    catch (e) { ok('Geocoding API', false, String(e.code || e.message || e).replace(/^.*?(REQUEST_DENIED|OVER_QUERY_LIMIT|ZERO_RESULTS).*$/, '$1')); }
    try { const { Place } = await maps.importLibrary('places'); const r = await Place.searchByText({ textQuery: 'farmers market Los Angeles', fields: ['displayName'], maxResultCount: 1 }); ok('Places API (New)', true, r.places && r.places[0] ? 'found ' + r.places[0].displayName : ''); }
    catch (e) { ok('Places API (New)', false, /not.*(enabled|activated)|disabled|has not been used|PERMISSION|denied/i.test(String(e.message || e)) ? 'not turned on for this key' : String(e.message || e).slice(0, 80)); }
    show();
  });
  const GRAY_STYLE = [{ elementType: 'geometry', stylers: [{ saturation: -100 }, { lightness: 10 }] }, { elementType: 'labels.icon', stylers: [{ visibility: 'off' }] }, { elementType: 'labels.text.fill', stylers: [{ color: '#4a4a44' }] }, { elementType: 'labels.text.stroke', stylers: [{ color: '#f4f4f2' }] }, { featureType: 'poi', stylers: [{ visibility: 'off' }] }, { featureType: 'road', elementType: 'geometry', stylers: [{ saturation: -100 }, { lightness: 25 }] }, { featureType: 'water', stylers: [{ color: '#c9c9c9' }] }, { featureType: 'transit', stylers: [{ visibility: 'off' }] }];
  async function gGeocode(geocoder, addr) {
    const key = 'g:' + addr.trim().toLowerCase(); const cache = readJSON(GEO_KEY) || {};
    if (key in cache) return cache[key];
    let hit = null;
    try { const r = await geocoder.geocode({ address: addr }); const loc = r.results[0] && r.results[0].geometry.location; if (loc) hit = [loc.lat(), loc.lng()]; } catch (e) { if (!/ZERO_RESULTS/.test(String(e && (e.code || e.message)))) return null; }
    cache[key] = hit; writeJSON(GEO_KEY, cache); return hit;
  }
  const pinSvg = (fill, stroke, shape, letter) => 'data:image/svg+xml;charset=UTF-8,' + encodeURIComponent(shape === 'square'
    ? `<svg xmlns="http://www.w3.org/2000/svg" width="22" height="22"><rect x="2" y="2" width="18" height="18" rx="4" fill="${fill}" stroke="#1f1f1a" stroke-width="2"/><text x="11" y="15" font-family="Arial,sans-serif" font-size="11" font-weight="700" text-anchor="middle" fill="${stroke}">${letter}</text></svg>`
    : shape === 'diamond' ? `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect x="5" y="5" width="10" height="10" fill="${fill}" stroke="#fff" stroke-width="2" transform="rotate(45 10 10)"/></svg>`
    : `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><circle cx="10" cy="10" r="7.5" fill="${fill}" stroke="${stroke}" stroke-width="2.5"/></svg>`);
  let infoShared = null;
  async function drawGoogleDayMap(el, note, pins) {
    const maps = await loadGoogleMaps(); if (!document.body.contains(el)) return;
    const { Map } = await maps.importLibrary('maps'); const { Geocoder } = await maps.importLibrary('geocoding'); const { Place } = await maps.importLibrary('places');
    const map = new Map(el, { center: { lat: 34.05, lng: -118.25 }, zoom: 10, styles: GRAY_STYLE, mapTypeControl: false, streetViewControl: false, fullscreenControl: false, clickableIcons: false });
    const geocoder = new Geocoder(); const pts = []; const missing = [];
    // One card at a time; no header bar, so the card is just its content (no scrolling).
    const gInfo = new maps.InfoWindow({ maxWidth: 280, headerDisabled: true }); map.addListener('click', () => gInfo.close()); infoShared = gInfo;
    if (note) note.textContent = 'Finding addresses…';
    for (const p of pins) {
      const ll = await gGeocode(geocoder, p.addr); if (!document.body.contains(el)) return;
      if (!ll) { if (p.cls !== 'home') missing.push(p.name); continue; }
      const icon = p.cls === 'home' ? { url: pinSvg('#1f1f1a', '#fff', 'diamond'), anchor: new maps.Point(10, 10) } : { url: await pchanPin(colorOf(p.cls)), scaledSize: new maps.Size(34, 34), anchor: new maps.Point(17, 17) };
      const m = new maps.Marker({ map, position: { lat: ll[0], lng: ll[1] }, icon, zIndex: p.cls === 'home' ? 1 : 2 });
      m.addListener('click', () => { hideMapTip(); gInfo.setContent(clientCard(p)); gInfo.open({ map, anchor: m }); });
      const tipHtml = `<b>${esc(p.name)}</b>${p.what ? '<br>' + esc(p.what) : p.sub ? '<br>' + esc(p.sub) : ''}`;
      m.addListener('mouseover', (ev) => ev.domEvent && showMapTip(tipHtml, ev.domEvent.clientX, ev.domEvent.clientY)); m.addListener('mouseout', hideMapTip);
      pts.push(ll);
    }
    const fit = () => { if (pts.length === 1) { map.setCenter({ lat: pts[0][0], lng: pts[0][1] }); map.setZoom(13); } else if (pts.length) { const b = new maps.LatLngBounds(); pts.forEach((x) => b.extend({ lat: x[0], lng: x[1] })); map.fitBounds(b, 40); } };
    fit();
    if (note) note.textContent = missing.length ? `Couldn't find on the map: ${missing.join(', ')}. Check those addresses.` : '';
    if (pts.length) await addGoogleMarkets(maps, Place, map, el, pts);
  }
  // Text searches per kind around the day's stops; the hours shown are for the day she opened.
  const G_QUERIES = { asian: 'specialty Asian market', organic: 'organic grocery store', farmers: 'farmers market' };
  async function addGoogleMarkets(maps, Place, map, el, pts) {
    const box = $('#dayMarkets'); if (!box) return;
    const c = [pts.reduce((t, p) => t + p[0], 0) / pts.length, pts.reduce((t, p) => t + p[1], 0) / pts.length];
    const km = (a, b) => { const R = 6371, d1 = ((b[0] - a[0]) * Math.PI) / 180, d2 = ((b[1] - a[1]) * Math.PI) / 180; const x = Math.sin(d1 / 2) ** 2 + Math.cos((a[0] * Math.PI) / 180) * Math.cos((b[0] * Math.PI) / 180) * Math.sin(d2 / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(x)); };
    const radius = Math.min(15000, Math.max(3000, Math.max(...pts.map((p) => km(c, p))) * 1000 + 2500));
    box.innerHTML = '<p class="map-note">Looking for markets nearby…</p>';
    const ckey = 'g:' + c.map((x) => x.toFixed(2)).join(',') + '@' + Math.round(radius / 1000);
    const cache = readJSON(MARKET_KEY) || {}; let list = cache[ckey] && Date.now() - cache[ckey].at < 7 * 864e5 ? cache[ckey].list : null;
    if (!list) {
      try {
        list = [];
        for (const [kind, textQuery] of Object.entries(G_QUERIES)) {
          const { places } = await Place.searchByText({ textQuery, fields: ['displayName', 'location', 'formattedAddress', 'regularOpeningHours', 'googleMapsURI'], locationBias: { center: { lat: c[0], lng: c[1] }, radius }, maxResultCount: 8 });
          (places || []).forEach((pl) => list.push({ kind, name: pl.displayName, lat: pl.location.lat(), lon: pl.location.lng(), addr: pl.formattedAddress || '', week: (pl.regularOpeningHours && pl.regularOpeningHours.weekdayDescriptions) || [], url: pl.googleMapsURI || '' }));
        }
        cache[ckey] = { at: Date.now(), list }; writeJSON(MARKET_KEY, cache);
      } catch (e) { box.innerHTML = '<p class="map-note">Couldn\'t look up nearby markets right now (is Places API (New) turned on for the key?).</p>'; return; }
    }
    if (!document.body.contains(el)) return;
    // Hours for the day she opened (Google lists Monday first).
    const wd = calSel ? (dateOf(calSel).getDay() + 6) % 7 : (new Date().getDay() + 6) % 7;
    const dayHours = (m) => { const s = m.week[wd] || ''; return s ? s.replace(/^[^:]+:\s*/, '').replace(/:00/g, '').replace(/\s?([AP])M/g, (x, y) => y.toLowerCase() + 'm').replace(/\u2009|\u202f/g, ' ') : ''; };
    const near = (m) => Math.min(...pts.map((p) => km(p, [m.lat, m.lon])));
    const picks = topMarkets(list, near);
    if (!picks.length) { box.innerHTML = '<p class="map-note">No specialty Asian markets, organic grocers or farmers markets found nearby.</p>'; return; }
    const day = calSel ? dateOf(calSel).toLocaleDateString('en-US', { weekday: 'long' }) : 'Today';
    const info = infoShared || new maps.InfoWindow({ maxWidth: 280, headerDisabled: true });
    picks.forEach((m) => {
      const [label, letter] = MARKET_KIND[m.kind];
      const [fill, ink] = MARKET_COLOR[m.kind];
      const mk = new maps.Marker({ map, position: { lat: m.lat, lng: m.lon }, icon: { url: pinSvg(fill, ink, 'square', letter), anchor: new maps.Point(11, 11) }, zIndex: 1 });
      mk.addListener('click', () => { hideMapTip(); info.setContent(marketCard(m, label, dayHours(m) && `${day}: ${dayHours(m)}`)); info.open({ map, anchor: mk }); });
      const tipHtml = `<span class="mt-kind" style="--k:${fill}">${letter}</span><b>${esc(m.name)}</b><br>${label}<br><small>${esc(dayHours(m) || 'Hours not listed')}</small>`;
      mk.addListener('mouseover', (ev) => ev.domEvent && showMapTip(tipHtml, ev.domEvent.clientX, ev.domEvent.clientY)); mk.addListener('mouseout', hideMapTip);
    });
    box.innerHTML = `<h5>Markets nearby</h5><div class="mk-row mk-head" aria-hidden="true"><span>Market</span><span>Distance · address</span><span>Hours on ${esc(day === 'Today' ? 'today' : day)}</span><span></span></div>${Object.keys(MARKET_KIND).map((k) => { const ms = picks.filter((m) => m.kind === k); return ms.length ? `<div class="mk-group"><span class="mk-kind"><i class="mk-dot mk-${k}">${MARKET_KIND[k][1]}</i>${MARKET_KIND[k][0]}s</span>${ms.map((m) => `<div class="mk-row"><b>${m.url ? `<a href="${esc(m.url)}" target="_blank" rel="noopener">${esc(m.name)}</a>` : esc(m.name)}</b><span class="dim">${(m.d * 0.621371).toFixed(1)} mi${m.addr ? ' · ' + esc(m.addr.replace(/, (USA|United States)$/, '')) : ''}</span><span class="mk-hours"${m.week.length ? ` title="${esc(m.week.join('\n'))}"` : ''}>${dayHours(m) ? esc(dayHours(m)) : '<span class="dim">Hours not listed</span>'}</span>${dirLink(m.addr || `${m.lat},${m.lon}`)}</div>`).join('')}</div>` : ''; }).join('')}<p class="map-note g-attr">Places data © Google</p>`;
  }
  /* Nearby shopping: Asian markets, organic grocers and farmers markets around the day's stops, with opening hours,
     from OpenStreetMap (Overpass). Cached in this browser for a week per area. OSM coverage is community-made, so some
     shops or hours may be missing. */
  const MARKET_KEY = 'wk.markets.v1';
  // The 5 recommended markets: farmers markets and specialty Asian markets within ~10 miles first (nearest first), then organic grocers, then farther ones.
  function topMarkets(list, near) {
    const withD = list.map((m) => Object.assign({ d: near(m) }, m)).sort((x, y) => x.d - y.d);
    const pri = (m) => (m.kind === 'farmers' || m.kind === 'asian') && m.d <= 16; // within about 10 miles of a stop
    return withD.filter(pri).concat(withD.filter((m) => !pri(m) && m.kind === 'organic'), withD.filter((m) => !pri(m) && m.kind !== 'organic')).slice(0, 5);
  }
  // Pin card: what the pin is, then "Let's go!" for directions. Used for clients, the kitchen and markets.
  const pinCard = ({ name, what, color, lines = [], addr, dest }) => `<div class="mk-card"><b>${esc(name)}</b>${what ? `<span class="mk-cat" style="color:${color || 'inherit'}">${esc(what)}</span>` : ''}${lines.filter(Boolean).map((l) => `<span class="mk-h">${esc(l)}</span>`).join('')}${addr ? `<span class="mk-a">${esc(addr)}</span>` : ''}<button type="button" class="pill sm" data-go="${esc(dirUrl(dest || addr))}">Let's go!</button></div>`;
  const MARKET_TEXT = { asian: '#b0307f', organic: '#167a41', farmers: '#a86400' };
  const marketCard = (m, label, hours) => pinCard({ name: m.name, what: label, color: MARKET_TEXT[m.kind], lines: [hours || 'Hours not listed'], addr: (m.addr || '').replace(/, (USA|United States)$/, ''), dest: m.addr || `${m.lat},${m.lon}` });
  const clientCard = (p) => pinCard({ name: p.name, what: p.what || (p.cls === 'home' ? 'Your kitchen' : ''), color: p.cls === 'home' ? '#1f1f1a' : darkerOf(colorOf(p.cls)), lines: p.lines || (p.cls === 'home' ? ['Home base'] : [p.sub]), addr: p.addr });
  // Colour of a pin class (type / job colours live in CSS, custom colours included).
  function colorOf(cls) { const s = document.createElement('span'); s.className = 'sw ' + cls; s.style.cssText = 'position:absolute;left:-99px'; document.body.appendChild(s); const c = getComputedStyle(s).backgroundColor; s.remove(); return c; }
  const rgbOf = (c) => (String(c).match(/\d+(\.\d+)?/g) || [0, 0, 0]).slice(0, 3).map(Number);
  const lumOf = (c) => { const [r, g, b] = rgbOf(c).map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const darkerOf = (c) => (lumOf(c) > 0.35 ? '#55554d' : c); // pale colours are hard to read as text
  // Client pins: a little P-Chan on a circle in the client's colour (type or job colour). Drawn once per colour.
  const pchanPins = {}; let pchanImg = null;
  async function pchanPin(color) {
    if (pchanPins[color]) return pchanPins[color];
    if (!pchanImg) pchanImg = new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = DEFAULT_LOGO; });
    const img = await pchanImg; const S = 80, cv = document.createElement('canvas'); cv.width = cv.height = S; const g = cv.getContext('2d');
    g.beginPath(); g.arc(S / 2, S / 2, S / 2 - 4, 0, Math.PI * 2); g.fillStyle = color; g.fill(); g.lineWidth = 5; g.strokeStyle = '#1f1f1a'; g.stroke();
    if (img) {
      const light = lumOf(color) > 0.3; const t = document.createElement('canvas'); t.width = t.height = S; const tg = t.getContext('2d');
      const k = Math.min((S * 0.66) / img.width, (S * 0.66) / img.height); const w = img.width * k, h = img.height * k;
      for (const [dx, dy] of [[0, 0], [0.7, 0], [0, 0.7]]) tg.drawImage(img, (S - w) / 2 + dx, (S - h) / 2 + 2 + dy, w, h); // a little bolder so it reads at pin size
      tg.globalCompositeOperation = 'source-in'; tg.fillStyle = light ? '#1f1f1a' : '#ffffff'; tg.fillRect(0, 0, S, S);
      g.drawImage(t, 0, 0);
    }
    try { return (pchanPins[color] = cv.toDataURL('image/png')); } catch (e) { return (pchanPins[color] = pinSvg(color, '#1f1f1a', 'circle')); } // if the logo can't be read, a plain circle
  }
  document.addEventListener('click', (e) => { const g = e.target.closest('[data-go]'); if (g) window.open(g.dataset.go, '_blank', 'noopener'); });
  const MARKET_KIND = { asian: ['Specialty Asian market', 'A'], organic: ['Organic grocer', 'O'], farmers: ['Farmers market', 'F'] };
  // Pin colours per kind (letters too, so colour is never the only cue); text colour picked for contrast.
  const MARKET_COLOR = { asian: ['#d6409f', '#ffffff'], organic: ['#1f9d55', '#ffffff'], farmers: ['#f59e0b', '#1f1f1a'] };
  // A fast hover label for map pins (the browser's own title tooltip takes about a second).
  const mapTip = (() => { const t = document.createElement('div'); t.className = 'rep-tip map-tip'; t.hidden = true; document.body.appendChild(t); return t; })();
  function showMapTip(html, x, y) {
    mapTip.innerHTML = html; mapTip.hidden = false;
    const r = mapTip.getBoundingClientRect(); let L = x + 14, T = y - r.height - 10;
    if (L + r.width > innerWidth - 8) L = x - r.width - 14; if (T < 8) T = y + 14;
    mapTip.style.left = L + 'px'; mapTip.style.top = T + 'px';
  }
  const hideMapTip = () => { mapTip.hidden = true; };
  const ASIAN_NAMES = 'H ?Mart|Nijiya|Marukai|Mitsuwa|Tokyo Central|99 Ranch|Ranch 99|Seafood City|Zion Market|Galleria Market|Hannam|Woori|Arirang|Shin Sen Gumi|Hong Kong Supermarket|Yaohan|Nippan|Enbun|Asian|Oriental|Korean|Japanese|Chinese|Vietnamese|Thai|Filipino|Island Pacific|Seiwa|Uwajimaya|Daiso Market|Lotte|Shun Fat|SF Supermarket|Hawaii Supermarket|Ai Hoa';
  const ORGANIC_NAMES = 'Whole Foods|Erewhon|Sprouts|Natural Grocers|Lassens|Co-?op|Rainbow Acres|Mother\'?s Market|Organic|Natural Foods|Health Food';
  function marketKind(t) {
    const name = t.name || ''; const cu = (t.cuisine || '') + ' ' + (t['origin'] || '');
    if (t.amenity === 'marketplace' || /farmers'? ?market/i.test(name) || t.shop === 'farm') return 'farmers';
    if (/asian|japanese|korean|chinese|vietnamese|thai|filipino|taiwanese/i.test(cu) || new RegExp(ASIAN_NAMES, 'i').test(name)) return 'asian';
    if (/^(only|yes)$/.test(t.organic || '') || new RegExp(ORGANIC_NAMES, 'i').test(name)) return 'organic';
    return '';
  }
  // "Mo-Fr 08:00-21:00; Sa,Su 09:00-20:00" → "Mon–Fri 8am–9pm · Sat, Sun 9am–8pm"
  function niceHours(h) {
    if (!h) return '';
    const D = { Mo: 'Mon', Tu: 'Tue', We: 'Wed', Th: 'Thu', Fr: 'Fri', Sa: 'Sat', Su: 'Sun', PH: 'holidays' };
    const t = (s) => { const [H, M] = s.split(':').map(Number); const ap = H >= 12 && H < 24 ? 'pm' : 'am'; const h12 = H % 12 || 12; return h12 + (M ? ':' + String(M).padStart(2, '0') : '') + ap; };
    return String(h).replace(/\b(Mo|Tu|We|Th|Fr|Sa|Su|PH)\b/g, (m) => D[m]).replace(/(\d{1,2}:\d{2})/g, t).replace(/-/g, '–').replace(/,/g, ', ').replace(/\s*;\s*/g, ' · ').replace(/24\/7/, 'Open 24 hours');
  }
  async function fetchMarkets(center, radius) {
    const key = center.map((x) => x.toFixed(2)).join(',') + '@' + Math.round(radius / 1000);
    const cache = readJSON(MARKET_KEY) || {}; const hit = cache[key];
    if (hit && Date.now() - hit.at < 7 * 864e5) return hit.list;
    const A = `(around:${Math.round(radius)},${center[0]},${center[1]})`;
    const q = `[out:json][timeout:20];(
      nwr["shop"~"supermarket|convenience|greengrocer|deli|food"]["cuisine"~"asian|japanese|korean|chinese|vietnamese|thai|filipino|taiwanese",i]${A};
      nwr["shop"~"supermarket|convenience|greengrocer|deli|food|health_food"]["name"~"${ASIAN_NAMES}|${ORGANIC_NAMES}",i]${A};
      nwr["shop"]["organic"~"only|yes"]${A};
      nwr["amenity"="marketplace"]${A};
      nwr["name"~"farmers'? ?market",i]${A};
    );out center tags 80;`;
    const res = await fetch('https://overpass-api.de/api/interpreter', { method: 'POST', body: 'data=' + encodeURIComponent(q), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
    if (!res.ok) throw new Error('markets ' + res.status);
    const j = await res.json(); const seen = new Set();
    const list = (j.elements || []).map((e) => {
      const t = e.tags || {}; const kind = marketKind(t); const lat = e.lat ?? (e.center || {}).lat, lon = e.lon ?? (e.center || {}).lon;
      if (!kind || !t.name || lat == null) return null;
      const k = t.name.toLowerCase() + Math.round(lat * 500) + Math.round(lon * 500); if (seen.has(k)) return null; seen.add(k);
      const addr = [[t['addr:housenumber'], t['addr:street']].filter(Boolean).join(' '), t['addr:city']].filter(Boolean).join(', ');
      return { name: t.name, kind, lat, lon, hours: t.opening_hours || '', addr };
    }).filter(Boolean);
    cache[key] = { at: Date.now(), list }; writeJSON(MARKET_KEY, cache);
    return list;
  }
  async function addMarkets(L, map, el, pts) {
    const box = $('#dayMarkets'); if (!box) return;
    const c = [pts.reduce((t, p) => t + p[0], 0) / pts.length, pts.reduce((t, p) => t + p[1], 0) / pts.length];
    const km = (a, b) => { const R = 6371, d1 = ((b[0] - a[0]) * Math.PI) / 180, d2 = ((b[1] - a[1]) * Math.PI) / 180; const x = Math.sin(d1 / 2) ** 2 + Math.cos((a[0] * Math.PI) / 180) * Math.cos((b[0] * Math.PI) / 180) * Math.sin(d2 / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(x)); };
    const radius = Math.min(10000, Math.max(3000, Math.max(...pts.map((p) => km(c, p))) * 1000 + 2500));
    box.innerHTML = '<p class="map-note">Looking for markets nearby…</p>';
    let list; try { list = await fetchMarkets(c, radius); } catch (e) { box.innerHTML = '<p class="map-note">Couldn\'t look up nearby markets right now.</p>'; return; }
    if (!document.body.contains(el)) return;
    // Closest first: up to 5 of each kind.
    const near = (m) => Math.min(...pts.map((p) => km(p, [m.lat, m.lon])));
    const picks = topMarkets(list, near);
    if (!picks.length) { box.innerHTML = '<p class="map-note">No specialty Asian markets, organic grocers or farmers markets found nearby on OpenStreetMap.</p>'; return; }
    picks.forEach((m) => {
      const [label, letter] = MARKET_KIND[m.kind];
      const icon = L.divIcon({ className: 'map-pin market mk-' + m.kind, html: `<i>${letter}</i>`, iconSize: [20, 20], iconAnchor: [10, 10] });
      const mk = L.marker([m.lat, m.lon], { icon, title: m.name, keyboard: true }).addTo(map);
      if (mk.bindTooltip) mk.bindTooltip(`<b>${esc(m.name)}</b><br>${label}${m.hours ? '<br><small>' + esc(niceHours(m.hours)) + '</small>' : '<br><small>Hours not listed</small>'}`, { direction: 'top', offset: [0, -8] });
      if (mk.bindPopup) mk.bindPopup(marketCard(m, label, m.hours ? niceHours(m.hours) : ''), { maxWidth: 260, className: 'mk-popup' });
    });
    const mi = (m) => m.d * 0.621371;
    box.innerHTML = `<h5>Markets nearby</h5><div class="mk-row mk-head" aria-hidden="true"><span>Market</span><span>Distance · address</span><span>Opening hours</span><span></span></div>${Object.keys(MARKET_KIND).map((k) => { const ms = picks.filter((m) => m.kind === k); return ms.length ? `<div class="mk-group"><span class="mk-kind"><i class="mk-dot mk-${k}">${MARKET_KIND[k][1]}</i>${MARKET_KIND[k][0]}s</span>${ms.map((m) => `<div class="mk-row"><b>${esc(m.name)}</b><span class="dim">${mi(m).toFixed(1)} mi${m.addr ? ' · ' + esc(m.addr) : ''}</span><span class="mk-hours">${m.hours ? esc(niceHours(m.hours)) : '<span class="dim">Hours not listed</span>'}</span>${dirLink(m.addr || `${m.lat},${m.lon}`)}</div>`).join('')}</div>` : ''; }).join('')}<p class="map-note">From OpenStreetMap, so a shop or its hours may be missing; check before you go.</p>`;
  }
  // Whenever Reports re-renders with a day open, draw its map into the fresh container.
  new MutationObserver(() => { const el = $('#dayMap'); if (el && !el.dataset.drawn) { el.dataset.drawn = '1'; drawDayMap(); } }).observe($('#repBody'), { childList: true, subtree: true });
  function openDay(iso) { calSel = calSel === iso ? '' : iso; renderReports(); setRoute(calRoute()); const p = $('#calDay'); if (p) p.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }
  const legend = (items) => `<div class="rep-legend">${items.map(([name, , cls]) => `<span><i class="sw ${cls}"></i>${esc(name)}</span>`).join('')}</div>`;
  function stackedColumns(rows, title) {
    const W = 1100, H = 280, L = 50, B = 28, T = 10;
    const max = Math.max(1, ...rows.map((r) => r.segs.reduce((t, s) => t + s[1], 0)));
    const step = niceStep(max); const top = Math.ceil(max / step) * step;
    const bw = Math.min(44, ((W - L) / rows.length) * 0.62), gap = (W - L) / rows.length;
    const y = (v) => T + (H - T - B) * (1 - v / top);
    let g = '';
    for (let v = 0; v <= top + 1e-9; v += step) g += `<line x1="${L}" x2="${W}" y1="${y(v)}" y2="${y(v)}" class="grid"/><text x="${L - 6}" y="${y(v) + 4}" class="ax" text-anchor="end">${kMoney(v)}</text>`;
    rows.forEach((r, i) => {
      const x = L + gap * i + (gap - bw) / 2; let base = 0;
      const total = r.segs.reduce((t, s) => t + s[1], 0);
      const segs = r.segs.filter((s) => s[1] > 0);
      segs.forEach((s, si) => {
        const y0 = y(base), y1 = y(base + s[1]); const h = Math.max(0, y0 - y1 - (si < segs.length - 1 ? 2 : 0));
        const lastSeg = si === segs.length - 1;
        g += lastSeg ? `<path class="${s[2]}" d="M${x},${y0} v${-(h - 4)} q0,-4 4,-4 h${bw - 8} q4,0 4,4 v${h - 4} z"/>` : `<rect class="${s[2]}" x="${x}" y="${y0 - h}" width="${bw}" height="${h}"/>`;
        base += s[1];
      });
      g += `<rect class="hit" x="${L + gap * i}" y="${T}" width="${gap}" height="${H - T - B}" data-tt="${esc(`<b>${monthLabel(r.k)} ${r.k.slice(0, 4)}</b>${r.segs.map((s) => `<br><i class="sw ${s[2]}"></i>${s[0]}: ${money(s[1])}`).join('')}<br>Total: ${money(total)}${r.n ? ` · ${plural(r.n, 'job')}` : ''}`)}"/>`;
      g += `<text x="${L + gap * i + gap / 2}" y="${H - 8}" class="ax" text-anchor="middle">${monthLabel(r.k)}</text>`;
    });
    return `${legend(rows[0] ? rows[0].segs : [])}<svg class="rep-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}">${g}</svg>`;
  }
  function niceStep(max) { const raw = max / 4; const p = Math.pow(10, Math.floor(Math.log10(raw))); const n = raw / p; return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p; }
  function splitBar(parts) {
    const total = parts.reduce((t, p) => t + p[1], 0);
    if (!total) return '<p class="hint">No amounts yet.</p>';
    const segs = parts.filter((p) => p[1] > 0);
    return `<div class="rep-split" role="img" aria-label="Where the money goes">${segs.map((p) => `<span class="seg-${p[2]}" style="flex:${p[1]}" data-tt="${esc(`<i class="sw ${p[2]}"></i>${p[0]}: ${money(p[1])} (${Math.round((p[1] / total) * 100)}%)`)}"></span>`).join('')}</div>
      <ul class="rep-split-list">${parts.map((p) => `<li><i class="sw ${p[2]}"></i><span>${esc(p[0])}</span><b>${money(p[1])}</b><small>${total ? Math.round((p[1] / total) * 100) : 0}%</small></li>`).join('')}</ul>`;
  }
  function pairedBars(rows) {
    const max = Math.max(1, ...rows.map((r) => Math.max(r.a, r.b)));
    return `${legend([['Estimate', 0, 'est'], ['Spent', 0, 's1']])}<div class="rep-pairs">${rows.map((r) => {
      const d = r.b - r.a; const pct = r.a ? Math.round((d / r.a) * 100) : 0;
      return `<div class="pair" data-tt="${esc(`<b>${r.label}</b><br>Estimate: ${money(r.a)}<br>Spent: ${money(r.b)}<br>${d <= 0 ? 'Under' : 'Over'} by ${money(Math.abs(d))} (${Math.abs(pct)}%)`)}"><span class="pl">${esc(r.label)}</span><div class="bars"><i class="est" style="width:${(r.a / max) * 100}%"></i><i class="s1" style="width:${(r.b / max) * 100}%"></i></div><span class="pv ${d <= 0 ? 'good' : 'warn'}">${d <= 0 ? '−' : '+'}${money(Math.abs(d))}</span></div>`;
    }).join('')}</div>`;
  }
  function dotPlot(rows, rate) {
    // Zoom to the range the jobs fall in (with your rate), so differences between jobs are visible; the ends are labelled.
    const vals = rows.flatMap((r) => [r.a, r.b]).filter((v) => v != null).concat(rate ? [rate] : []);
    const lo = Math.max(0, Math.floor((Math.min(...vals) * 0.9) / 10) * 10), hi = Math.ceil((Math.max(...vals) * 1.05) / 10) * 10 || 10;
    const pos = (v) => (v - lo) / (hi - lo || 1);
    return `${legend([['Estimate', 0, 'est'], ['With actuals', 0, 's1']])}<div class="rep-dots">${rate ? `<div class="rate-line" style="left:calc(var(--lab) + 10px + (100% - var(--lab) - var(--val) - 20px) * ${pos(rate)})" title="Your hourly rate: ${money(rate)}"><span>your rate ${kMoney(rate)}</span></div>` : ''}${rows.map((r) => {
      const xa = pos(r.a), xb = r.b != null ? pos(r.b) : null;
      return `<div class="dot-row" data-tt="${esc(`<b>${r.label}</b><br>Estimate: ${money(r.a)}/hr${r.b != null ? `<br>With actuals: ${money(r.b)}/hr` : '<br>No spending recorded yet'}`)}"><span class="pl">${esc(r.label)}</span><div class="track">${xb != null ? `<i class="link" style="left:${Math.min(xa, xb) * 100}%;width:${Math.abs(xb - xa) * 100}%"></i>` : ''}<i class="dot est" style="left:${xa * 100}%"></i>${xb != null ? `<i class="dot s1" style="left:${xb * 100}%"></i>` : ''}</div><span class="pv">${money(r.b != null ? r.b : r.a)}</span></div>`;
    }).join('')}<div class="dot-row ends"><span></span><div class="track-ends"><span>${kMoney(lo)}/hr</span><span>${kMoney(hi)}/hr</span></div><span></span></div></div>`;
  }
  // Info tips open toward the side with room, so they're never cut off by a window or dialog edge.
  const alignInfo = (e) => {
    const el = e.target.closest && e.target.closest('.info'); if (!el) return;
    const box = (el.closest('dialog') || document.documentElement).getBoundingClientRect();
    const r = el.getBoundingClientRect(); const half = 160;
    el.dataset.align = r.left - box.left < half ? 'left' : box.right - r.right < half ? 'right' : '';
  };
  document.addEventListener('mouseover', alignInfo);
  document.addEventListener('focusin', alignInfo);
  // One tooltip for every chart: anything with data-tt.
  (function () {
    const tip = document.createElement('div'); tip.className = 'rep-tip'; tip.hidden = true; document.body.appendChild(tip);
    document.addEventListener('mousemove', (e) => {
      const el = e.target.closest && e.target.closest('#repBody [data-tt]');
      if (!el) { tip.hidden = true; return; }
      tip.innerHTML = el.dataset.tt; tip.hidden = false;
      const r = tip.getBoundingClientRect(); let x = e.clientX + 14, y = e.clientY + 14;
      if (x + r.width > innerWidth - 8) x = e.clientX - r.width - 14;
      if (y + r.height > innerHeight - 8) y = e.clientY - r.height - 14;
      tip.style.left = x + 'px'; tip.style.top = y + 'px';
    });
  })();

  /* ---------- saved quotes: newest first; paid and closed ones tucked away; pipeline totals ---------- */
  let savedQuotes = null; // last list from the sheet (Reports reads it too)
  let showDone = false;
  const isPaidInv = (i) => /^paid$/i.test(String(i.status || ''));
  const isPartly = (i) => /^partly paid$/i.test(String(i.status || ''));
  const tipOf = (i) => (isPaidInv(i) ? Math.max(0, Math.round((paidAmt(i) - i.total) * 100) / 100) : 0); // paid above the invoice
  // An invoice can have a deposit taken off it (received earlier): it then asks for total − deposit.
  const dueOf = (i) => Math.max(0, (Number(i.total) || 0) - (Number(i.deposit) || 0));
  const received = (i) => (Number(i.deposit) || 0) + (isPaidInv(i) || isPartly(i) ? paidAmt(i) : 0); // money in so far, deposit included
  const paidAmt = (i) => (i.amountPaid != null && i.amountPaid !== '' ? Number(i.amountPaid) : dueOf(i)); // what she received for this invoice
  // A deposit recorded on a quote that no invoice has taken off yet (still money in).
  const depositApplied = (s) => (s.invoices || []).some((i) => Number(i.deposit) > 0);
  const openDeposit = (s) => (s.deposit && Number(s.deposit.amount) > 0 && !depositApplied(s) ? Number(s.deposit.amount) : 0);
  const quotePaid = (s) => (s.invoices || []).length > 0 && s.invoices.every(isPaidInv);
  const quoteDone = (s) => quotePaid(s) || !!s.closed;
  function pipeline(list) {
    const t = { quoted: 0, unpaid: 0, paid: 0, nQuoted: 0, nUnpaid: 0, nPaid: 0 };
    list.forEach((s) => {
      const invs = s.invoices || [];
      const dep = openDeposit(s); t.paid += dep; // a deposit received before any invoice
      if (!s.closed && !invs.length) { t.quoted += Math.max(0, s.total - dep); t.nQuoted++; }
      invs.forEach((i) => {
        if (isPaidInv(i)) { t.paid += received(i); t.nPaid++; return; }
        t.paid += received(i); t.unpaid += Math.max(0, i.total - received(i)); t.nUnpaid++; // partly paid: the part received is paid, the rest is owed
      });
    });
    return t;
  }
  function savedRow(s) {
    const invs = s.invoices || [];
    const tags = [
      invs.length ? `<span class="inv">${esc(invs.map((i) => i.number + ' ' + i.status.toLowerCase()).join(', '))}</span>` : '',
      quotePaid(s) ? '<span class="tag-paid">Paid</span>' : invs.some(isPartly) ? '<span class="tag-partly">Partly paid</span>' : '',
      s.closed ? `<span class="tag-closed">Closed${s.closeReason ? ': ' + esc(s.closeReason) : ''}</span>` : '',
      `<small>${esc(s.date)}</small>`,
    ].filter(Boolean).join(' · ');
    return `<div class="saved-row${quoteDone(s) ? ' done' : ''}" data-row="${esc(s.id)}">
      <button type="button" class="rowbtn" data-id="${esc(s.id)}"><small>${esc(s.number)}</small><span>${esc(s.client || 'No client')}${s.title ? ' · ' + esc(s.title) : ''}<br>${tags}</span><b>${money(s.total)}</b></button>
      <div class="saved-acts">
        <button type="button" class="mini${s.spent > 0 ? ' has-spend' : ''}" data-id="${esc(s.id)}" data-spend${s.spent > 0 ? ` title="${esc(money(s.spent))} recorded"` : ''}>Record spending</button>
        <button type="button" class="mini" data-id="${esc(s.id)}" data-copy>Copy as new</button>
      </div>
    </div>`;
  }
  function renderSavedList() {
    const list = $('#savedList'); const all = savedQuotes || [];
    const hiddenN = all.filter(quoteDone).length;
    $('#showDoneWrap').hidden = !hiddenN;
    $('#showDoneN').textContent = hiddenN ? ` (${hiddenN})` : '';
    $('#showDone').checked = showDone;
    const shown = showDone ? all : all.filter((s) => !quoteDone(s));
    list.innerHTML = shown.length ? shown.map(savedRow).join('')
      : all.length ? '<p class="hint">Every quote is paid or closed. Turn on "Show paid &amp; closed" to see them.</p>' : '<p class="hint">Nothing saved yet.</p>';
    const t = pipeline(all);
    $('#savedTotals').hidden = !all.length;
    $('#savedTotals').innerHTML = [['Quoted', t.quoted, t.nQuoted, 'quote'], ['Unpaid', t.unpaid, t.nUnpaid, 'invoice'], ['Paid', t.paid, t.nPaid, 'invoice']]
      .map(([k, v, n, w]) => `<div class="tot tot-${k.toLowerCase()}"><span>${k}</span><b>${money(v)}</b><small>${plural(n, w)}</small></div>`).join('');
  }
  async function loadSaved() {
    const r = await api('listQuotes');
    savedQuotes = (r.quotes || []).map((s) => Object.assign({ invoices: [], closed: '', closeReason: '', spent: 0 }, s));
    savedQuotes.sort((x, y) => (x.date === y.date ? (y.saved || 0) - (x.saved || 0) : x.date < y.date ? 1 : -1)); // newest quote date first
    return savedQuotes;
  }
  /* When the sheet can't be reached: a Retry button instead of the browser's "Failed to fetch". Other errors still say what went wrong. */
  const RETRY_ICON = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.34-5.66"/><path d="M20 4v5h-5"/></svg>';
  const isNetErr = (err) => err instanceof TypeError || /failed to fetch|network|load failed|timed out|abort/i.test(String(err && err.message));
  function retryHtml(err, id) {
    return `<div class="retry">${isNetErr(err) ? '' : `<p class="status err">${esc(err.message)}</p>`}<button type="button" class="pill-btn retry-btn" id="${id}">${RETRY_ICON} Retry</button></div>`;
  }
  /* Saved quotes fan out under their button (no pop-up). */
  function closeSaved() { $('#savedPanel').hidden = true; $('#btnSaved').setAttribute('aria-expanded', 'false'); $('#btnSaved').classList.remove('on'); }
  $('#btnSaved').onclick = async () => {
    if (!$('#savedPanel').hidden) { closeSaved(); return; }
    const list = $('#savedList'); $('#savedPanel').hidden = false; $('#btnSaved').setAttribute('aria-expanded', 'true'); $('#btnSaved').classList.add('on');
    $('#savedTotals').hidden = true; $('#showDoneWrap').hidden = true;
    if (!settings.url) { list.innerHTML = '<p class="hint">Connect the Google Sheet in Settings to see saved quotes.</p>'; return; }
    list.innerHTML = LOADER('Loading saved quotes from the sheet…');
    try { await loadSaved(); renderSavedList(); } catch (err) { list.innerHTML = retryHtml(err, 'savedRetry'); }
  };
  document.addEventListener('click', (e) => {
    const r = e.target.closest('#savedRetry, #repRetry'); if (!r) return;
    if (r.id === 'savedRetry') { closeSaved(); $('#btnSaved').click(); } else showReports();
  });
  $('#showDone').addEventListener('change', (e) => { showDone = e.target.checked; renderSavedList(); });
  async function setClosed(id, closed, reason) {
    busy(closed ? 'Closing the quote…' : 'Reopening the quote…');
    try {
      const r = await api('closeQuote', { id, closed, reason });
      const s = (savedQuotes || []).find((x) => x.id === id); if (s) Object.assign(s, { closed: r.closed, closeReason: r.closeReason });
      if (q.id === id) q.closed = r.closed ? { on: r.closed, reason: r.closeReason } : null;
      closeFormOpen = false; done(); refresh(); saveDraft();
      if (!$('#savedPanel').hidden) renderSavedList();
      say(closed ? `${esc(q.number)} closed.` : `${esc(q.number)} reopened.`, false, true);
    } catch (err) { done(); closeFormOpen = false; refresh(); say(err.message, true); }
  }
  // Open a saved quote from anywhere (the Reports calendar uses this).
  async function openSavedById(id) {
    if (!(await okToLeave('open that quote'))) return;
    busy('Opening the quote…');
    try {
      const r = await api('getQuote', { id }); q = migrate(r.quote); if (r.invoices) setInvoices(r.invoices);
      done(); closeSaved(); setView('build'); fillForm(); markSaved(); loadLibrary();
    } catch (err) { done(); say(isNetErr(err) ? "Couldn't reach the sheet. Try again." : err.message, true); }
  }
  $('#savedList').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-id]'); if (!b) return;
    const row = b.closest('.saved-row').querySelector('.rowbtn');
    const copying = b.hasAttribute('data-copy');
    if (!(await okToLeave(copying ? 'copy that quote' : 'open that quote'))) return;
    const spending = b.hasAttribute('data-spend');
    $$('#savedList .rowbtn').forEach((x) => x.classList.add('loading'));
    row.querySelector('small').insertAdjacentHTML('beforeend', `<br><span class="opening"><span class="busy-ico"></span>${copying ? 'Copying…' : 'Opening…'}</span>`);
    busy(copying ? 'Copying the quote…' : 'Opening the quote…');
    try {
      const r = await api('getQuote', { id: b.dataset.id });
      q = migrate(r.quote);
      if (r.invoices) setInvoices(r.invoices);
      if (b.hasAttribute('data-copy')) {
        // Same client, menu, costs and photos; a fresh quote with its own number, dates, invoices and spending.
        Object.assign(q, { id: uid(), number: '', date: today(), start: '', end: '', endAuto: true, invoices: [], invoiceInfo: [], invoiceDocs: {}, actuals: [], actualHours: {}, closed: null });
        q.shop.forEach((x) => (x.got = false));
      }
      const spend = spending;
      done(); closeSaved(); setView('build'); fillForm(); if (!b.hasAttribute('data-copy')) markSaved(); else renderSaveFab(); loadPhotos(); loadLibrary();
      if (spend) startSpending();
    } catch (err) {
      done(); $$('#savedList .rowbtn').forEach((x) => x.classList.remove('loading')); $$('#savedList .opening').forEach((x) => x.remove());
      $('#savedList').insertAdjacentHTML('afterbegin', isNetErr(err) ? '<p class="status err">Couldn\'t reach the sheet. Click the quote again to retry.</p>' : `<p class="status err">${esc(err.message)}</p>`);
    }
  });

  const fillSettings = () => $$('#dlgSettings [data-s]').forEach((el) => { if (document.activeElement !== el) fillInput(el, settings[el.dataset.s]); });
  $('#btnSettings').onclick = async () => {
    fillSettings(); imgSay('');
    // Connection details stay folded once they're filled in; open when there's nothing yet.
    $('#connFold').open = !(settings.url && settings.key);
    $('#connState').textContent = settings.url && settings.key ? `Sheet connected · Maps ${(settings.mapsKey || '').trim() ? 'on' : 'off'}` : 'Not set up';
    $('#mapsState').textContent = (settings.mapsKey || '').trim() ? 'On' : 'Off (free map)';
    $('#settingsStatus').textContent = ''; $('#sheetTestStatus').textContent = ''; renderImagePreviews(); $('#dlgSettings').showModal();
    if (!/^#\/settings/.test(location.hash)) { settingsBack = location.hash.replace(/^#\/?/, ''); setRoute('settings', true); }
    // Show the latest from the sheet, in case it was edited there.
    if (settings.url && !sharedDirty && await loadShared()) fillSettings();
  };
  $('#dlgSettings').addEventListener('input', (e) => {
    const k = e.target.dataset.s; if (!k) return;
    settings[k] = typeof readInput(e.target) === 'string' ? readInput(e.target).trim() : readInput(e.target);
    if (SHARED.some(([s]) => s === k)) sharedDirty = true;
    writeJSON(LS_SETTINGS, settings); renderBrand();
    if (k === 'mealPresets') renderMeals();
    if (k === 'dietPresets') renderGroups();
    if (k === 'portionSizes') fillPortionList();
    refresh();
  });
  /* Default cover and footer images: used straight away from this browser, and uploaded to Drive with "Save & upload". */
  const IMG_LABEL = { logo: 'logo', coverImg: 'cover image', footerImg: 'footer image' };
  const IMG_ID = { logo: 'logoId', coverImg: 'coverId', footerImg: 'footerId' };
  function renderImagePreviews() {
    $$('[data-img-preview]').forEach((el) => {
      const k = el.dataset.imgPreview;
      el.innerHTML = settings[k] ? `<img src="${settings[k]}" alt="${IMG_LABEL[k]}"><small>${settings[IMG_ID[k]] ? 'Saved to Google Drive' : 'Not saved to the sheet yet'}</small><button type="button" class="mini" data-img-clear="${k}">Remove</button>` : '';
    });
  }
  const imgSay = (t, err) => { const el = $('#imgStatus'); el.className = 'status' + (err ? ' err' : ''); el.textContent = t; };
  /* ---------- settings shared through the sheet's Settings tab ---------- */
  const SHARED = [
    ['business', 'Business name', 'On quotes and invoices'],
    ['tagline', 'Tagline', 'Under the sign-off on the PDF'],
    ['email', 'Contact email', 'PDF footer and invoices'],
    ['instagram', 'Instagram', 'PDF footer'],
    ['address', 'Business address', 'Printed on invoices under the business name'],
    ['passHash', 'App password (hashed)', 'Change it in Settings › Configuration; this is a one-way hash, not the password'],
    ['mapsKey', 'Google Maps API key', 'Restricted to the app\'s website in Google Cloud; empty = free OpenStreetMap map'],
    ['rate', 'Default hourly rate ($)', 'Starting rate for new quotes'],
    ['markupPct', 'Default markup (%)', 'Starting markup for new quotes'],
    ['taxPct', 'Default sales tax (%)', 'Starting tax rate for new quotes; 0 for none'],
    ['mealPresets', 'Meal choices', 'Comma-separated; shown under "Meals each day"'],
    ['dietPresets', 'Dietary categories', 'Comma-separated quick picks under "Dietary needs"'],
    ['portionSizes', 'Portion sizes', 'Comma-separated; offered on every dish\'s Portion size'],
    ['seasonalNote', 'Simple menu note', 'Starting note for Simple menu quotes'],
    ['changeNote', 'Note printed on every quote', 'Ends every quote PDF'],
    ['recurringNote', 'Note for recurring plans', 'Printed on recurring quotes; lines starting with • become a list'],
    ['containerFee', 'Container charge per meal ($)', 'Added when you bring the containers'],
    ['depositPct', 'Deposit (%)', 'Starting deposit for new quotes; 0 for none'],
    ['subTypes', 'Meal subscription types', 'Comma-separated; set in Reports > Meal subscriptions'],
    ['subTypeColors', 'Meal subscription type colours', 'Set in Reports > Meal subscriptions'],
    ['subCustomColors', 'Meal subscription custom colours', 'Up to 2; set in Reports > Meal subscriptions'],
    ['payment', 'Payment instructions', 'Printed on invoices'],
    ['fx', 'Top bar animation', 'shimmer-spin, wave-wiggle, steam-bob, sparkle-hop or none'],
    ['logoId', 'Logo (Drive file id)', 'Set from the app; clear it to use P-Chan'],
    ['coverId', 'Default cover image (Drive file id)', 'Set from the app; clear it for no default cover'],
    ['footerId', 'Footer image (Drive file id)', 'Set from the app; clear it for no footer image'],
  ];
  const NUMERIC = { rate: 1, markupPct: 1, taxPct: 1 };
  const coerce = (k, v) => (NUMERIC[k] ? (Number(v) || 0) : (v == null ? '' : String(v)));
  let sharedDirty = false;
  async function pushShared(keys) {
    const rows = SHARED.filter(([k]) => !keys || keys.indexOf(k) >= 0).map(([k, label, note]) => ({ key: k, label, note, value: coerce(k, settings[k]) }));
    if (rows.length) await api('saveSettings', { rows });
  }
  /* Read the Settings tab; the sheet wins. A brand-new tab is filled in from this browser's settings. */
  async function loadShared() {
    if (!settings.url) return false;
    let r;
    try { r = await api('getSettings'); } catch (e) { return false; } // older sheet script: keep this browser's settings
    if (!r || typeof r.values !== 'object' || r.values === null) return false;
    if (r.created) { await uploadPendingImages().catch(() => {}); writeJSON(LS_SETTINGS, settings); await pushShared().catch(() => {}); renderImagePreviews(); return false; }
    const localIds = {}; Object.values(IMG_ID).forEach((idk) => (localIds[idk] = settings[idk] || ''));
    let changed = false;
    SHARED.forEach(([k]) => { if (k in r.values) { const v = coerce(k, r.values[k]); if (String(v) !== String(settings[k] == null ? '' : settings[k])) { settings[k] = v; changed = true; } } });
    if (!isUnlocked()) relock(); // the password was changed on another device
    for (const [imgKey, idk] of Object.entries(IMG_ID)) {
      const sheetId = settings[idk] || '';
      if (sheetId && sheetId !== localIds[idk]) {
        try { busy(`Loading the ${IMG_LABEL[imgKey]}…`); settings[imgKey] = (await api('getPhoto', { id: sheetId })).dataUrl; changed = true; }
        catch (e) { settings[idk] = localIds[idk]; } finally { done(); }
      } else if (!sheetId && localIds[idk]) { settings[imgKey] = ''; changed = true; } // removed in the sheet
    }
    const missing = SHARED.map(([k]) => k).filter((k) => !(k in r.values));
    if (missing.length) pushShared(missing).catch(() => {});
    if (changed) { writeJSON(LS_SETTINGS, settings); renderBrand(); renderMeals(); renderGroups(); fillPortionList(); renderImagePreviews(); renderThumbs(); refresh(); }
    return changed;
  }
  async function uploadPendingImages() {
    for (const k of Object.keys(IMG_ID)) {
      if (settings[k] && !settings[IMG_ID[k]]) {
        imgSay(`Uploading the ${IMG_LABEL[k]}…`); busyText(`Uploading the ${IMG_LABEL[k]}…`);
        settings[IMG_ID[k]] = (await api('uploadPhoto', { quoteId: 'settings', name: `settings-${k}.${settings[k].indexOf('image/png') > 0 ? 'png' : 'jpg'}`, dataUrl: settings[k] })).id;
      }
    }
  }
  async function saveShared() {
    writeJSON(LS_SETTINGS, settings);
    if (!settings.url) { imgSay('Saved in this browser. Connect the Google Sheet to share these settings.'); return; }
    const btn = $('#btnSaveImages'); btn.disabled = true; busy('Saving settings to the sheet…');
    try {
      await uploadPendingImages();
      await pushShared();
      sharedDirty = false; writeJSON(LS_SETTINGS, settings);
      imgSay('Saved to the sheet\'s Settings tab.');
    } catch (err) {
      imgSay(/Unknown action/i.test(err.message) ? 'Saved in this browser. To share settings, the sheet needs the latest Code.gs deployed (see README).' : 'Saved in this browser, but saving to the sheet failed: ' + err.message, true);
    }
    done(); btn.disabled = false; renderImagePreviews();
  }
  $('#btnSaveImages').onclick = saveShared;
  $('#dlgSettings').addEventListener('close', () => { if (sharedDirty) saveShared(); if (/^#\/settings/.test(location.hash)) setRoute(settingsBack, true); });
  $$('[data-img-setting]').forEach((input) => (input.onchange = async (e) => {
    const k = input.dataset.imgSetting; const f = e.target.files[0]; if (!f) return;
    try {
      // PNG keeps a transparent background (stickers, drawings); photos come out as JPG.
      const url = await shrink(f, k === 'coverImg' ? 1400 : k === 'logo' ? 600 : 700, /png|webp|gif/.test(f.type) ? 'auto' : false);
      const prev = [settings[k], settings[IMG_ID[k]]]; settings[k] = url; settings[IMG_ID[k]] = '';
      if (!writeJSON(LS_SETTINGS, settings)) { [settings[k], settings[IMG_ID[k]]] = prev; imgSay(`That ${IMG_LABEL[k]} is too large to keep. Try a smaller one.`, true); }
      else imgSay('');
    } catch (err) { imgSay("Couldn't read that image. iPhone HEIC photos need converting to JPG first.", true); }
    sharedDirty = true; e.target.value = ''; renderImagePreviews(); renderBrand(); renderThumbs(); refresh();
  }));
  $('#dlgSettings').addEventListener('click', (e) => {
    const b = e.target.closest('[data-img-clear]'); if (!b) return;
    settings[b.dataset.imgClear] = ''; settings[IMG_ID[b.dataset.imgClear]] = ''; writeJSON(LS_SETTINGS, settings); renderImagePreviews(); renderBrand(); renderThumbs(); refresh();
    sharedDirty = true; imgSay('Removed. It will be removed everywhere when you click Done.');
  });

  $('#btnTest').onclick = async () => {
    const st = $('#sheetTestStatus'); st.className = 'status'; st.textContent = 'Checking…';
    try { const r = await api('ping'); st.textContent = `Connected to "${r.sheetName}" · script version ${r.version || 'older than 2026-12-13g: redeploy Code.gs'}.`; loadLibrary(); if (await loadShared()) fillSettings(); }
    catch (err) { st.className = 'status err'; st.textContent = err.message; }
  };

  /* Light (cream) or dark (olive) app; the choice stays in this browser. The quote PDF has its own theme per quote. */
  function renderTheme() {
    const light = document.documentElement.dataset.ui === 'light';
    $('#btnTheme').innerHTML = light
      ? '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M13.5 9.6A5.5 5.5 0 0 1 6.4 2.5a5.5 5.5 0 1 0 7.1 7.1z" fill="currentColor"/></svg>Dark'
      : '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="3.2" fill="currentColor"/><g stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><path d="M8 1v1.8M8 13.2V15M1 8h1.8M13.2 8H15M3 3l1.3 1.3M11.7 11.7 13 13M3 13l1.3-1.3M11.7 4.3 13 3"/></g></svg>Light';
  }
  $('#btnTheme').onclick = () => {
    const light = document.documentElement.dataset.ui !== 'light';
    if (light) document.documentElement.dataset.ui = 'light'; else delete document.documentElement.dataset.ui;
    try { localStorage.setItem('wk.ui', light ? 'light' : 'dark'); } catch (e) { /* private mode: lasts this visit */ }
    renderTheme();
  };
  renderTheme();
  renderBrand(); fillPortionList(); fillForm();
  // First run with this feature: trust a quote that already has a number; a never-saved draft with content counts as unsaved.
  if (savedSig === null) { if (q.number || !hadDraft) markSaved(); else savedSig = ''; }
  renderSaveFab(); buildLibrary(readJSON(LS_LIBRARY)); loadShared(); syncStatus();
  whenIdle(() => loadLibrary()); // past dishes, days and clients: cached copy now, fresh copy from the sheet once the page has settled
  /* ---------- Password lock ----------
     The password itself is never stored: only a SHA-256 hash (shared via the Settings tab, so every device asks for
     the same one). This browser remembers that hash once unlocked. Default password: niki. */
  const DEFAULT_PASS_HASH = 'ad3aa75e336455b60f1a2bc390bf22367e52b2cde5b70a353697e8ad6ffff09a';
  const passHash = async (pw) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('wk:' + pw)))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const wantHash = () => settings.passHash || DEFAULT_PASS_HASH;
  const isUnlocked = () => { try { return localStorage.getItem('wk.unlock') === wantHash(); } catch (e) { return false; } };
  function relock() { if (!isUnlocked()) { document.documentElement.classList.add('locked'); setTimeout(() => $('#lockPass').focus(), 50); } }
  $('#lockForm').addEventListener('submit', async (e) => {
    e.preventDefault(); const pw = $('#lockPass').value;
    if (await passHash(pw) === wantHash()) { try { localStorage.setItem('wk.unlock', wantHash()); } catch (err) {} document.documentElement.classList.remove('locked'); $('#lockPass').value = ''; $('#lockMsg').textContent = ''; }
    else { $('#lockMsg').textContent = 'That password isn\'t right.'; $('#lockMsg').className = 'status err'; $('#lockPass').select(); }
  });
  $('#btnSetPass').addEventListener('click', async () => {
    const a1 = $('#newPass').value, a2 = $('#newPass2').value; const st = $('#passStatus');
    if (a1.length < 4) { st.textContent = 'Use at least 4 characters.'; st.className = 'status err'; return; }
    if (a1 !== a2) { st.textContent = "The two don't match."; st.className = 'status err'; return; }
    settings.passHash = await passHash(a1); writeJSON(LS_SETTINGS, settings); try { localStorage.setItem('wk.unlock', settings.passHash); } catch (err) {}
    if (settings.url) { try { await pushShared(['passHash']); } catch (err) { st.textContent = "Changed here; couldn't reach the sheet, so other devices keep the old one for now."; st.className = 'status err'; return; } }
    $('#newPass').value = ''; $('#newPass2').value = ''; st.textContent = 'Password changed. Other devices will ask for it next time.'; st.className = 'status ok';
  });
  { const lg = $('#brand svg, #brand img'); if (lg) $('#lockLogo').appendChild(lg.cloneNode(true)); }
  if (document.documentElement.classList.contains('locked')) setTimeout(() => $('#lockPass').focus(), 50);
  // Phones: Build | Preview (and the paper dots) move out of the header to sit right above the quote ("who & what").
  { const mq = matchMedia('(max-width: 600px)'); const tabs = $('#viewTabs');
    const place = () => { if (mq.matches) { if (tabs.parentElement.classList.contains('top')) $('#startbar').after(tabs); tabs.classList.add('in-page'); } else if (!tabs.parentElement.classList.contains('top')) { $('#brand').after(tabs); tabs.classList.remove('in-page'); } };
    place(); mq.addEventListener('change', place); }
  // Show / Hide on secret fields.
  document.addEventListener('click', (e) => { const b = e.target.closest('[data-show]'); if (!b) return; e.preventDefault(); const inp = $('#' + b.dataset.show); const show = inp.type === 'password'; inp.type = show ? 'text' : 'password'; b.textContent = show ? 'Hide' : 'Show'; b.setAttribute('aria-pressed', show); });
  $('#dlgSettings').addEventListener('close', () => { const inp = $('#sheetKey'); if (inp && inp.type === 'text') { inp.type = 'password'; const b = $('[data-show="sheetKey"]'); b.textContent = 'Show'; b.setAttribute('aria-pressed', 'false'); } }); // hidden again next time
  // P-Chan / the name in the header: back to home (the quote in progress stays; Continue picks it up).
  $('#brand').setAttribute('role', 'link'); $('#brand').setAttribute('tabindex', '0'); $('#brand').setAttribute('aria-label', 'Home');
  const goHome = () => { if ($('#dlgSettings').open) $('#dlgSettings').close(); closeSaved(); setView('home'); };
  $('#brand').addEventListener('click', goHome);
  $('#brand').addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); goHome(); } });
  /* ---------- New version available ----------
     Browsers can keep an older copy of the app for a while. version.json is fetched fresh (never cached); when it names a
     newer build than the one running, a bar offers to reload. Checked at start and when she comes back to the tab. */
  const BUILD = (document.querySelector('script[src*="app.js"]') || {}).src?.match(/[?&]v=([^&]+)/)?.[1] || '';
  let updateShown = false;
  async function checkForUpdate() {
    if (updateShown || !BUILD || location.protocol === 'file:') return;
    try {
      const r = await fetch('version.json?t=' + Date.now(), { cache: 'no-store' }); if (!r.ok) return;
      const v = String((await r.json()).v || '');
      if (v && v !== BUILD) {
        updateShown = true;
        const bar = document.createElement('div'); bar.className = 'update-bar'; bar.setAttribute('role', 'status');
        bar.innerHTML = 'A newer version of the app is ready. <button type="button" class="pill sm">Reload</button>';
        bar.querySelector('button').onclick = () => { if (isDirty() && !confirm('Reload now? Your unsaved changes stay in this browser as a draft.')) return; saveDraft(); location.reload(); };
        document.body.appendChild(bar);
      }
    } catch (e) { /* offline: try again later */ }
  }
  checkForUpdate();
  let lastUpdCheck = Date.now();
  window.addEventListener('focus', () => { if (Date.now() - lastUpdCheck > 5 * 60000) { lastUpdCheck = Date.now(); checkForUpdate(); } });
  route(); // open whatever the link points at (home if nothing)
  window.addEventListener('popstate', () => route());
  // Coming back to the tab (perhaps after editing the sheet) re-checks this quote against the sheet.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) syncStatus(); });
  // Photos come from Drive one by one, so they wait until a quote is actually on screen (see setView).
})();
