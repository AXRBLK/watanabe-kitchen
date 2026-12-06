const assert = require('assert');
const { calc } = require('./calc.js');
const base = { people:2, mealsPerDay:3, daysPerWeek:5, weeks:2, costScope:'week', detail:false,
  groceries:300, prepHours:6, cookHours:9, items:[], rate:75, extras:[{amount:120}], markupPct:20,
  taxPct:9.5, taxOn:{service:true,groceries:false,extras:false} };
let c = calc(base);
assert.deepStrictEqual([c.servings,c.hours,c.groceries,c.labor,c.markup,c.service,c.extras,c.subtotal,c.tax,c.total],
  [60,30,600,2250,450,2700,120,3420,256.5,3676.5]);
assert.deepStrictEqual(c.views,{total:3420,week:1710,day:342,person:1710,meal:57});
assert.strictEqual(c.effectiveHourly,90);
// user's own example: $1000 labor at 20% => $1200
c = calc({...base,costScope:'engagement',groceries:0,prepHours:4,cookHours:6,rate:100,extras:[],taxPct:0});
assert.strictEqual(c.service,1200); assert.strictEqual(c.total,1200);
// scope: day multiplies by service days
c = calc({...base,costScope:'day',taxPct:0,extras:[]});
assert.strictEqual(c.groceries,3000); assert.strictEqual(c.hours,150);
// per-dish detail: totals come from dishes, a la carte prices sum to service+groceries
c = calc({...base,costScope:'engagement',detail:true,taxPct:0,extras:[],groceries:999,
  items:[{id:'a',groceries:40,prep:1,cook:2},{id:'b',groceries:25.5,prep:0.5,cook:1}]});
assert.strictEqual(c.groceries,65.5); assert.strictEqual(c.hours,4.5); assert.strictEqual(c.service,405);
assert.deepStrictEqual(c.itemPrices.map(i=>i.price),[310,160.5]);
assert.strictEqual(c.itemPrices.reduce((s,i)=>s+i.price,0), c.service+c.groceries);
// empty / zero / junk inputs never produce NaN
c = calc({people:0,mealsPerDay:'',weeks:null,items:null,extras:null});
assert.ok(Object.values(c.views).every(v=>v===0)); assert.strictEqual(c.total,0);
// tax on everything
c = calc({...base,taxOn:{service:true,groceries:true,extras:true},taxPct:10});
assert.strictEqual(c.tax,342); assert.strictEqual(c.total,3762);
console.log('calc: all assertions passed');
