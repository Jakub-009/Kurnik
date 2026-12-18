import {test} from 'node:test';
import assert from 'node:assert/strict';
import {averageFlock, batchBaseMass, cohortCounts, feedModel, hatchRate, incubation, batchResult, cohortAge, cohortCount, dailyAverage, dailyHistory, flockCount, ingredientMass,
  cohortBirth, eggMonths, eggStats, isAdditive, layingHens, lastBatchMass, mixtureCost, purchaseNeed, recipeComposition, remainingMix, roundPurchase, savings, scaleBatch,
  scaleRecipe, stock, supplyForecast, validCohortHistory, sunTimes, morningLight} from '../src/calc/index.js';
import {decodeBackup, encodeBackup} from '../src/backup.js';
import {record} from '../src/db.js';
import {defaultSun, normalizeData} from '../src/migrate.js';
import {derive, eggPeriod, mergeBatches, mergeCandidates, putBatch, removeBatch} from '../src/model.js';
import {batchView, cohortView, coopView, eggsView, feed, ingredientView, movementDetail, recipeView, start, warehouse} from '../src/views.js';
import {checkForm, eggForm, mixForm, movementForm} from '../src/forms.js';
import {widgetSnapshot} from '../src/widget.js';
import * as fmt from '../ui/format.js';

const today = '2026-11-22';
const amounts = [17000, 13000, 10000, 5000, 3250, 1250, 1000];
const names = ['Pszenica', 'Kukurydza', 'Śruta sojowa', 'Groch', 'Kreda', 'Dolmix DN', 'Olej'];
// Receptura z olejem jako dodatkiem (stan po wersji 1.5).
const fixture = (oilKind = 'additive') => {
  const ingredients = names.map((name, i) => record({name, unit:i === 6 ? 'l' : 'kg', density:i === 6 ? .92 : null,
    price:null, kind:i === 6 ? oilKind : 'base', origin:'bought', ownPrice:null}));
  const recipe = record({name:'Podstawowa', items:ingredients.map((row, i) => ({ingredientId:row.id, amount:amounts[i]})),
    current:true, notes:''});
  const data = {ingredients, recipes:[recipe], batches:[], ingredientEvents:[], cohorts:[], cohortChanges:[], eggs:[],
    settings:[record({threshold:30, defaultDaily:3700, readyPrice:null, lastExport:today, revision:0, sun:{...defaultSun}})]};
  return {data, ingredients, recipe, composition:recipeComposition(recipe, ingredients)};
};
const ctxOf = (data, day = today) => ({data, derived:derive(data, day), today:day, version:'test'});
const finished = {mass:1000000, start:'2025-04-22', end:'2026-01-17', remaining:0, items:[], createdAt:'2025-04-22T12:00:00.000Z'};
const near = (value, expected, precision = 1e-8) => assert.ok(Math.abs(value - expected) <= precision, `${value} ≠ ${expected}`);
const kg = grams => fmt.number(grams / 1000, 2);

test('T1 – receptura z olejem jako dodatkiem: 49,5 kg, pszenica 34,3%, olej 2,02 l na 100 kg', () => {
  const {data, recipe, composition} = fixture();
  assert.equal(composition.mass, 49500);
  assert.equal(composition.items.length, 6);
  assert.equal(fmt.percent(composition.items[0].share), '34,3%');
  assert.equal(kg(composition.items[0].share * 100000), '34,34');
  const [oil] = composition.additives;
  assert.equal(fmt.precise(oil.amount / 1000 * 100000 / composition.mass, 'l'), '2,02 l');
  const body = recipeView(ctxOf(data), recipe.id).body;
  assert.match(body, /Skład na 100 kg/);
  assert.match(body, /dodatek<\/small>[\s\S]*2,02 l/);
  assert.match(body, /34,3%<\/small>[\s\S]*34,34 kg/);
  assert.match(feed(ctxOf(data)).body, /7 składników/);
});

test('T2 – litry bez gęstości są odrzucane', () => {
  assert.throws(() => ingredientMass(1000, 'l', null), /gęstość/);
});

test('T3 – zużycie i dni', () => {
  const {days, daily} = batchResult(finished);
  assert.equal(days, 270);
  assert.equal(fmt.number(daily / 1000, 3), '3,704');
  assert.equal(fmt.days(100000 / daily), '27 dni');
});

test('T4 – gramy na ptaka z historycznej obsady', () => {
  const cohort = record({date:'2025-04-22', dateKind:'hatch', hens:30, roosters:0, rearing:null});
  const birds = averageFlock([cohort], [], finished.start, finished.end);
  assert.equal(fmt.number(batchResult(finished).daily / birds, 1), '123,5');
  const change = record({date:'2025-09-04', cohortId:cohort.id, count:20});
  assert.equal(averageFlock([cohort], [change], finished.start, finished.end), 25);
});

test('T5–T6 – stan z wpisów i korekta', () => {
  const id = 'pszenica';
  const events = [500000, 1000000, -340000, -5000].map(grams => record({ingredientId:id, grams}));
  assert.equal(stock(events, id), 1155000);
  const difference = 1140000 - stock(events, id);
  assert.equal(difference, -15000);
  events.push(record({ingredientId:id, grams:difference}));
  assert.equal(stock(events, id), 1140000);
});

test('T7 – prognoza pszenicy: 1000 kg przy 3,704 kg dziennie ≈ 786 dni', () => {
  const {composition} = fixture();
  const forecast = supplyForecast(1000000, composition.items[0].share, batchResult(finished).daily, 0, today);
  assert.equal(Math.round(forecast.days), 786);
});

test('T8 – przeliczenie na 100 kg z olejem w litrach', () => {
  const {composition} = fixture();
  const items = scaleBatch(composition, 100000);
  const base = items.filter(item => !item.additive);
  assert.equal(base.reduce((sum, row) => sum + row.grams, 0), 100000);
  assert.deepEqual(base.map(row => kg(row.grams)), ['34,34', '26,26', '20,2', '10,1', '6,57', '2,53']);
  const oil = items.find(item => item.additive);
  assert.equal(oil.millilitres, 2020);
  assert.equal(oil.grams, 1858);
  assert.equal(items.at(-1).name, 'Olej');
});

test('T9 – pozostałość i dni prognozy', () => {
  const daily = batchResult(finished).daily;
  const remain = remainingMix({mass:100000, start:'2026-11-12'}, daily, today);
  assert.equal(fmt.mass(remain), '63 kg');
  assert.equal(fmt.days(remain / daily), '17 dni');
});

test('T10 – koszt z ceną za litr i porównanie z gotową paszą (olej liczony w proporcjach)', () => {
  const {recipe, ingredients} = fixture('base');
  const prices = [70, 65, 200, 130, 86, 560, 400];
  ingredients.forEach((row, i) => { row.price = {cents:prices[i], grams:i === 6 ? 920 : 1000}; });
  const cost = mixtureCost(recipeComposition(recipe, ingredients).items);
  near(cost.cents, 6064.5);
  assert.equal(fmt.money(cost.perKg * 100), '120,28 zł');
  assert.equal(fmt.money(savings(1352000, 200, cost.perKg)), '1 077,82 zł');
});

test('T11 – wiek w pełnych miesiącach i „co najmniej”', () => {
  const cohort = {date:'2025-04-14', dateKind:'purchase', weeks:16};
  assert.equal(fmt.age(cohortAge(cohort, today)), '1 rok 10 miesięcy');
  assert.equal(fmt.age(cohortAge({...cohort, weeks:null}, today)), 'co najmniej 1 rok 7 miesięcy');
  assert.equal(fmt.age(cohortAge({...cohort, dateKind:'initial', weeks:null}, today)), 'co najmniej 1 rok 7 miesięcy');
});

test('T12 – receptura bez cen nie pokazuje kosztu', () => {
  const {data, recipe} = fixture();
  assert.doesNotMatch(recipeView(ctxOf(data), recipe.id).body, /Koszt|zł/);
  data.ingredients[0].price = {cents:70, grams:1000};
  assert.match(recipeView(ctxOf(data), recipe.id).body, /Brakuje cen niektórych składników/);
});

test('T13 – prognoza oleju: 10 l przy 3,704 kg mieszanki dziennie ≈ 134 dni', () => {
  const {data, ingredients, composition} = fixture();
  const [oil] = composition.additives;
  const forecast = supplyForecast(9200, oil.share, batchResult(finished).daily, 0, today);
  assert.equal(Math.round(forecast.days), 134);
  data.batches.push({...finished, id:'b', recipeId:data.recipes[0].id, recipeName:'x', date:finished.start, deleted:false});
  data.ingredientEvents.push(record({ingredientId:ingredients[6].id, type:'purchase', date:today, grams:9200}));
  const row = derive(data, today).stocks.find(item => item.ingredient.id === ingredients[6].id);
  assert.equal(Math.round(row.outlook.days), 134);
  assert.equal(derive(data, today).stocks[0].ingredient.name, 'Olej');
});

test('T14 – ile dokupić: pszenica 50 kg przy 3,5 kg dziennie → 23 kg i 59 kg', () => {
  const {composition} = fixture();
  const share = composition.items[0].share;
  assert.equal(roundPurchase(purchaseNeed(50000, share, 3500, 0, 60), 'kg'), 23);
  assert.equal(roundPurchase(purchaseNeed(50000, share, 3500, 0, 90), 'kg'), 59);
  assert.equal(purchaseNeed(500000, share, 3500, 0, 90), 0);
  assert.equal(roundPurchase(1132, 'l', .92), 1.3);
  assert.equal(roundPurchase(920, 'l', .92), 1);
});

test('T15 – masa „Inna” 75 kg: pszenica 25,76 kg, olej 1,52 l', () => {
  const {composition} = fixture();
  const items = scaleBatch(composition, 75000);
  assert.equal(kg(items[0].grams), '25,76');
  assert.equal(fmt.number(items.find(item => item.additive).millilitres / 1000, 2), '1,52');
});

test('T16 – domyślna masa: ostatnia partia 75 kg → „Inna” z 75; bez partii 100 kg', () => {
  const {data, recipe, ingredients} = fixture();
  assert.equal(lastBatchMass([]), 100000);
  let body = mixForm(ctxOf(data), 'mix').body;
  assert.match(body, /aria-pressed="true" data-action="mass:100000"/);
  const items = scaleBatch(recipeComposition(recipe, ingredients), 75000);
  putBatch(data, null, {recipeId:recipe.id, recipeName:recipe.name, date:today, start:today, end:null, remaining:null,
    mass:75000, massBasis:'base', items:items.map(({position, share, amount, additive, free, ...item}) => additive ? {...item, additive} : item)});
  assert.equal(lastBatchMass(data.batches), 75000);
  body = mixForm(ctxOf(data), 'mix').body;
  assert.match(body, /aria-pressed="true" data-action="mass:other"/);
  assert.match(body, /id="other-mass"[\s\S]*?value="75"/);
  assert.match(body, /Olej <small class="tag">Dodatek<\/small>/);
  assert.doesNotMatch(body, /Rodzaj oleju|Olej dodany|Bez oleju/);
});

test('T17 – zmiana liczby: 30 szt., ubyło 1, przybyło 5 → 34 szt.', () => {
  const {data} = fixture();
  const cohort = record({name:'Kury 2025', date:'2025-04-14', dateKind:'purchase', weeks:16, hens:30, roosters:0, rearing:null, mark:'', notes:''});
  data.cohorts.push(cohort);
  data.cohortChanges.push(record({cohortId:cohort.id, type:'loss', date:'2026-10-01', count:1, notes:'padła', order:1}),
    record({cohortId:cohort.id, type:'add', date:'2026-11-01', count:5, notes:'dokupione', order:2}));
  assert.equal(cohortCount(cohort, data.cohortChanges, today), 34);
  const body = cohortView(ctxOf(data), cohort.id).body;
  assert.match(body, /padła[\s\S]*−1 kura/);
  assert.match(body, /dokupione[\s\S]*\+5 kur/);
  assert.match(body, />34<span class="unit">sztuki/);
  assert.match(body, /href="#change\/[^"]+\/loss"[\s\S]*href="#change\/[^"]+\/add"/);
  assert.equal(validCohortHistory(cohort, [...data.cohortChanges, record({cohortId:cohort.id, type:'loss', date:today, count:35})]), false);
});

test('T18 – migracja stada: ubytek 2, status, korekta na 25 → 25 szt., bez statusu', () => {
  const {data} = fixture();
  const cohort = record({name:'Nioski', category:'hens', date:'2026-03-01', dateKind:'initial', weeks:null, count:30,
    mark:'', notes:'', status:'young', origin:'initial', expectedStart:'2026-06-01'});
  data.cohorts.push(cohort);
  data.cohortChanges.push(
    record({cohortId:cohort.id, type:'loss', date:'2026-04-01', count:2, reason:'died', notes:''}),
    record({cohortId:cohort.id, type:'status', date:'2026-06-01', status:'laying', notes:''}),
    record({cohortId:cohort.id, type:'correction', date:'2026-07-01', count:25, notes:''}));
  const backup = JSON.parse(encodeBackup(data, today));
  backup.version = 3;
  const restored = decodeBackup(JSON.stringify(backup));
  const [migrated] = restored.cohorts;
  assert.equal(cohortCount(migrated, restored.cohortChanges, today), 25);
  assert.equal(flockCount(restored.cohorts, restored.cohortChanges, today).hens, 25);
  const body = cohortView(ctxOf(restored), migrated.id).body;
  assert.match(body, /Korekta: 25 sztuk/);
  assert.match(body, /padła/);
  assert.doesNotMatch(body, /Nioski<\/h2>|Młode|Wycofane|Status|nieśności/);
  assert.match(body, /co najmniej/);
});

test('T19 – migracja dodatków: stary „Olej” (oil: true) staje się dodatkiem, stare partie bez zmian', () => {
  const {data, ingredients, recipe} = fixture();
  const oil = ingredients[6];
  delete oil.kind;
  oil.oil = true;
  for (const ingredient of ingredients.slice(0, 6)) delete ingredient.kind;
  const base = scaleRecipe(recipeComposition(recipe, ingredients), 50000);
  const oldBatch = putBatch(data, null, {recipeId:recipe.id, recipeName:recipe.name, date:'2026-10-01', start:'2026-10-01',
    end:'2026-10-15', remaining:0, mass:51150, items:[...base.map(({ingredientId, name, unit, density, grams, price}) =>
      ({ingredientId, name, unit, density, grams, price})),
    {ingredientId:oil.id, name:oil.name, unit:'l', density:.92, oil:true, millilitres:1250, grams:1150, price:null}]});
  const backup = JSON.parse(encodeBackup(data, today));
  backup.version = 3;
  const restored = decodeBackup(JSON.stringify(backup));
  const migratedOil = restored.ingredients.find(row => row.id === oil.id);
  assert.equal(migratedOil.kind, 'additive');
  assert.equal(migratedOil.oil, undefined);
  assert.equal(restored.ingredients[0].kind, 'base');
  assert.equal(recipeComposition(restored.recipes[0], restored.ingredients).mass, 49500);
  assert.deepEqual(restored.batches[0], oldBatch);
  assert.equal(batchBaseMass(restored.batches[0]), 50000);
  near(batchResult(restored.batches[0]).consumed, 50000);
  const body = batchView(ctxOf(restored), oldBatch.id).body;
  assert.match(body, /<b>50 kg<\/b>[\s\S]*dodano 1,3 l oleju/);
  assert.match(body, /1,25 l/);
});

test('T20 – źródło dodania: domyślnie „Zakup”, po „Własny” zapamiętane dla składnika', () => {
  const {data, ingredients} = fixture();
  const nettle = record({name:'Pokrzywa', unit:'kg', density:null, price:null, kind:'base', lastSource:'addition'});
  data.ingredients.push(nettle);
  const checked = body => body.match(/value="(\w+)" checked/)[1];
  assert.equal(checked(movementForm(ctxOf(data), 'add', nettle.id).body), 'addition');
  assert.equal(checked(movementForm(ctxOf(data), 'add', ingredients[0].id).body), 'purchase');
  assert.doesNotMatch(movementForm(ctxOf(data), 'add', ingredients[0].id).body, /Własny lub otrzymany/);
  const restored = decodeBackup(encodeBackup(data, today));
  assert.equal(restored.ingredients.at(-1).lastSource, 'addition');
});

test('partie nachodzące na siebie mają wspólne dni liczone raz; stary olej nie zawyża zużycia', () => {
  const rows = [{...finished, mass:10000, start:'2026-01-01', end:'2026-01-11'},
    {...finished, mass:10000, start:'2026-01-06', end:'2026-01-16'}];
  near(dailyAverage(rows, 3700, today), 20000 / 15);
  const withOil = {...finished, mass:10200, start:'2026-01-01', end:'2026-01-11',
    items:[{grams:10000}, {oil:true, grams:200, millilitres:217}]};
  near(dailyAverage([withOil], 3700, today), 1000);
});

test('zapisany skład i ceny nie zmieniają się z recepturą, a usunięcie partii cofa ruchy', () => {
  const {data, recipe, ingredients} = fixture();
  ingredients[0].price = {cents:70, grams:1000};
  const items = structuredClone(recipeComposition(recipe, ingredients).items);
  const batch = putBatch(data, null, {recipeId:recipe.id, recipeName:recipe.name, date:today, start:today,
    end:null, remaining:null, mass:49500, massBasis:'base', items});
  ingredients[0].price.cents = 100;
  recipe.items[0].amount = 27000;
  assert.equal(batch.items[0].grams, 17000);
  assert.equal(batch.items[0].price.cents, 70);
  assert.equal(stock(data.ingredientEvents, ingredients[0].id), -17000);
  removeBatch(data, batch.id);
  assert.equal(stock(data.ingredientEvents, ingredients[0].id), 0);
});

test('kopia: zapis i odczyt bez zmian, uszkodzona kopia daje jeden prosty komunikat', () => {
  const {data, ingredients, recipe, composition} = fixture();
  const oil = ingredients[6];
  oil.price = {cents:400, grams:920};
  data.ingredientEvents.push(record({ingredientId:oil.id, type:'purchase', date:today, grams:1840, measured:null,
    price:oil.price, priceMode:'per-litre', batchId:null, notes:''}));
  const items = scaleBatch(composition, 50000).map(({position, share, amount, additive, ...item}) => additive ? {...item, additive} : item);
  putBatch(data, null, {recipeId:recipe.id, recipeName:recipe.name, date:today, start:today,
    end:null, remaining:null, mass:50000, massBasis:'base', items});
  const cohort = record({name:'Kury', date:today, dateKind:'hatch', weeks:null, hens:30, roosters:0, rearing:null, mark:'', notes:''});
  data.cohorts.push(cohort);
  data.cohortChanges.push(record({cohortId:cohort.id, type:'loss', sex:'hens', date:today, count:1, notes:'padła'}));
  const restored = decodeBackup(encodeBackup(data, today));
  assert.deepEqual(restored, {...data, settings:[{...data.settings[0], lastExport:today}]});
  assert.equal(JSON.parse(encodeBackup(data, today)).version, 6);
  data.batches[0].mass += 1;
  assert.throws(() => decodeBackup(encodeBackup(data, today)), /To nie jest kopia zapasowa Kurnika albo plik jest uszkodzony\./);
  assert.throws(() => decodeBackup('{nie json'), /To nie jest kopia zapasowa Kurnika/);
});

test('kopia z wersji 1.5 od Codexa (dodatek w kg, savedOrder, rocznik bez uwag) wczytuje się', () => {
  const {data, ingredients, recipe} = fixture();
  ingredients[5].kind = 'additive';
  ingredients[0].lastSource = 'purchase';
  const items = scaleBatch(recipeComposition(recipe, ingredients), 100000)
    .map(({position, share, amount, additive, ...item}) => additive ? {...item, additive} : item);
  putBatch(data, null, {recipeId:recipe.id, recipeName:recipe.name, date:today, start:today, end:null, remaining:null,
    mass:items.filter(item => !item.additive).reduce((sum, item) => sum + item.grams, 0), massBasis:'base', items, savedOrder:1});
  const cohort = record({name:'Kury', category:'hens', date:'2026-01-01', dateKind:'purchase', weeks:null, count:20, mark:''});
  data.cohorts.push(cohort);
  data.cohortChanges.push(record({cohortId:cohort.id, type:'add', date:'2026-02-01', count:2, notes:'', order:1}));
  const backup = JSON.parse(encodeBackup(data, today));
  backup.version = 4;
  const restored = decodeBackup(JSON.stringify(backup));
  assert.equal(restored.cohorts[0].notes, '');
  assert.equal(cohortCount(restored.cohorts[0], restored.cohortChanges, today), 22);
  assert.equal(restored.batches[0].items.filter(item => item.additive).length, 2);
  assert.equal(batchBaseMass(restored.batches[0]), 100000);
});

test('Start „co dalej”: następne mieszanie, składniki poniżej progu, stado; bez FAB', () => {
  const {data, ingredients, recipe} = fixture();
  let screen = start(ctxOf(data));
  assert.equal(screen.floating, undefined);
  assert.doesNotMatch(screen.body, /Magazyn w skrócie|Wpisz, ile masz</);
  assert.match(screen.body, /Brakuje stanów niektórych składników/);
  assert.match(screen.body, /Dodaj rocznik/);
  assert.match(screen.body, /Brak mieszanki w użyciu/);
  assert.match(screen.body, /href="#mix"/);
  assert.doesNotMatch(screen.body, /0 ptaków/);

  const now = '2026-11-23';
  data.batches.push(record({mass:50000, massBasis:'base', date:'2026-11-15', start:'2026-11-15', end:null, remaining:null,
    recipeName:'Podstawowa', recipeId:recipe.id, items:[{ingredientId:ingredients[0].id, grams:50000}]}));
  ingredients.forEach((row, i) => data.ingredientEvents.push(record({ingredientId:row.id, type:'purchase',
    grams:i === 2 ? 5000 : 200000, date:now})));
  data.cohorts.push(record({name:'Kury', date:'2026-01-01', dateKind:'hatch', weeks:null, hens:26, roosters:0, rearing:null, mark:'', notes:''}),
    record({name:'Koguty', date:'2026-01-01', dateKind:'hatch', weeks:null, hens:0, roosters:4, rearing:null, mark:'', notes:''}));
  screen = start(ctxOf(data, now));
  // 30 ptaków × 120 g = 3,6 kg dziennie; 8,5 dnia karmienia → zostało 50 − 30,6 = 19,4 kg; 19,4 / 3,6 ≈ 5 dni.
  assert.match(screen.body, /Następne mieszanie[\s\S]*≈<\/span>5<span class="unit">dni/);
  assert.match(screen.body, /zostało <b>19 kg<\/b>/);
  assert.doesNotMatch(screen.body, /około|ok\./);
  assert.match(screen.body, /Z zapasów zmieszasz do 24 kg[\s\S]*najmniej: Śruta sojowa/);
  assert.match(screen.body, /Kończące się zapasy[\s\S]*Śruta sojowa/);
  // Tylko składniki, którym zostało mniej dni niż próg (30): pozostałe mają zapas na ponad 100 dni.
  assert.equal((screen.body.match(/class="supply-row/g) ?? []).length, 1);
  // 2.4: kafelek kur z ikoną i podpisem (ile kur, ile kogutów).
  assert.match(screen.body, /Liczba kur<\/span>\s*<span class="tile-value">30<span class="unit">sztuk<\/span><\/span><span class="tile-caption">/);
  // 2.4: zużycie dzienne w podpisie karty mieszanki (bez osobnego kafelka).
  assert.match(screen.body, /Następne mieszanie[\s\S]*3,6 kg dziennie/);
  assert.doesNotMatch(screen.body, /Średnie dzienne zużycie mieszanki/);
  assert.doesNotMatch(screen.body, /Zrób kopię/);
  data.settings[0].lastExport = '2026-09-01';
  assert.match(start(ctxOf(data, now)).body, /Zrób kopię/);
});

test('zużycie na ptaka: uczy się z partii, a ubytek w połowie partii zmienia prognozę od tego dnia', () => {
  const {data, recipe} = fixture();
  const cohort = record({name:'Kury', date:'2026-01-01', dateKind:'hatch', weeks:null, hens:30, roosters:0, rearing:null, mark:'', notes:''});
  data.cohorts.push(cohort);
  // Zakończona partia: 30 ptaków × 10 dni zjadło 33 kg → 110 g na ptaka.
  data.batches.push(record({mass:33000, massBasis:'base', date:'2026-10-01', start:'2026-10-01', end:'2026-10-11', remaining:0,
    recipeName:'P', recipeId:recipe.id, items:[]}));
  const open = record({mass:50000, massBasis:'base', date:'2026-11-15', start:'2026-11-15', end:null, remaining:null,
    recipeName:'P', recipeId:recipe.id, items:[]});
  data.batches.push(open);
  let derived = derive(data, '2026-11-23');
  near(derived.model.perBird, 110);
  near(derived.daily, 3300);
  near(derived.active.remaining, 50000 - 8.5 * 3300);
  // 20.11 ubyło 10 kur: od tego dnia 20 × 110 g.
  data.cohortChanges.push(record({cohortId:cohort.id, type:'loss', date:'2026-11-20', count:10, notes:'sprzedana'}));
  derived = derive(data, '2026-11-23');
  near(derived.daily, 2200);
  near(derived.active.remaining, 50000 - 5 * 3300 - 3.5 * 2200);
  assert.match(feed(ctxOf(data, '2026-11-23')).body, /Średnie dzienne zużycie mieszanki[\s\S]*2,2<span class="unit">kg[\s\S]*20 sztuk × 110 g/);
});

test('bez stada prognoza liczy kg dziennie, dziś jako pół dnia; rocznik z późniejszą datą nie zeruje przeszłości', () => {
  const {data, recipe} = fixture();
  data.batches.push(record({mass:50000, massBasis:'base', date:'2026-11-15', start:'2026-11-15', end:null, remaining:null,
    recipeName:'P', recipeId:recipe.id, items:[]}));
  let derived = derive(data, '2026-11-23');
  assert.equal(derived.model.perBird, null);
  near(derived.active.remaining, 50000 - 8.5 * 3700);
  const body = feed(ctxOf(data, '2026-11-23')).body;
  assert.match(body, /Pozostała mieszanka[\s\S]*19<span class="unit">kg<\/span><span class="of">z 50 kg[\s\S]*<b>9\.<\/b> dzień karmienia/);
  assert.match(body, /3,7<span class="unit">kg[\s\S]*według ustawień/);
  assert.doesNotMatch(body, /około|ok\./);
  data.cohorts.push(record({name:'Kury', date:'2026-11-23', dateKind:'purchase', weeks:null, hens:25, roosters:0, rearing:null, mark:'', notes:''}));
  derived = derive(data, '2026-11-23');
  near(derived.active.remaining, 50000 - 8.5 * 25 * 120);
});

test('Magazyn: karta „Wpisz stany” przy pierwszym uruchomieniu, potem „Wpisz, ile masz” przy brakach', () => {
  const {data, ingredients} = fixture();
  let body = warehouse(ctxOf(data)).body;
  assert.match(body, /Wpisz stany/);
  data.ingredientEvents.push(record({ingredientId:ingredients[0].id, type:'purchase', grams:25000, date:today}));
  body = warehouse(ctxOf(data)).body;
  assert.doesNotMatch(body, /Wpisz stany/);
  assert.match(body, /wpisz stan/);
  assert.match(body, /<span class="s-val">25 kg<\/span>/);
  assert.match(body, /href="#movement\/add"[^>]*>[\s\S]*Dodaj do magazynu/);
  assert.equal(warehouse(ctxOf(data)).floating, undefined);
  assert.equal(feed(ctxOf(data)).floating, undefined);
  assert.doesNotMatch(body, /około|ok\./);
});

test('ekran składnika: 22,5 kg po zużyciu 2,5 kg z 25 kg, „Ile dokupić” i podgląd ruchów', () => {
  const {data, ingredients, recipe} = fixture();
  const ingredient = ingredients[0];
  const purchase = record({ingredientId:ingredient.id, type:'purchase', date:'2026-11-15', grams:25000,
    price:{cents:200, grams:1000}, priceMode:'per-kg', notes:'Dostawa'});
  data.ingredientEvents.push(purchase);
  const batch = putBatch(data, null, {recipeId:recipe.id, recipeName:recipe.name, mass:2500, massBasis:'base', date:today, start:today,
    end:null, remaining:null, items:[{ingredientId:ingredient.id, name:ingredient.name, unit:'kg', density:null, grams:2500, price:null}]});
  const usage = data.ingredientEvents.find(event => event.batchId === batch.id);
  const ctx = ctxOf(data);
  const page = ingredientView(ctx, ingredient.id);
  // Stan zawsze dokładny – bez zaokrąglania do pełnych kg.
  assert.match(page.body, /Stan[\s\S]*22,5<span class="unit">kg/);
  assert.match(page.body, /Zapotrzebowanie na 2 miesiące[\s\S]*kg/);
  assert.match(page.body, /Zakup[\s\S]*2,00\szł\/kg · Dostawa[\s\S]*\+25 kg/);
  assert.match(page.body, /Zużycie w partii[\s\S]*−2,5 kg/);
  assert.ok(page.body.includes('#movement-detail/' + usage.id));
  const purchased = movementDetail(ctx, purchase.id);
  assert.match(purchased.body, /Zapłacono[\s\S]*50,00/);
  const consumed = movementDetail(ctx, usage.id);
  assert.ok(consumed.body.includes('#batch/' + batch.id + '/' + usage.id));
});

test('zakończenie partii: partia z ostatnim dniem dziś nie jest już w użyciu', () => {
  const {data, recipe, ingredients} = fixture();
  const batch = record({mass:100000, massBasis:'base', date:'2026-11-01', start:'2026-11-01', end:null, remaining:null,
    recipeName:'Podstawowa', recipeId:recipe.id, items:[{ingredientId:ingredients[0].id, grams:100000}]});
  data.batches.push(batch);
  assert.equal(derive(data, today).active.batch.id, batch.id);
  assert.match(feed(ctxOf(data)).body, /href="#finish\/[^"]+"[^>]*>Zakończ partię/);
  Object.assign(batch, {end:'2026-11-23', remaining:0});
  assert.equal(derive(data, today).active, undefined);
  assert.match(batchView(ctxOf(data), batch.id).body, /Zakończona · 01\.11 – 22\.11[\s\S]*22<span class="unit">dni/);
  near(derive(data, today).daily, 100000 / 22);
});

test('wykres zużycia pojawia się od 3 zakończonych partii, najwyżej 12', () => {
  const {data, recipe} = fixture();
  const add = i => data.batches.push(record({mass:100000, massBasis:'base', date:`2025-${String(i).padStart(2, '0')}-01`,
    start:`2025-${String(i).padStart(2, '0')}-01`, end:`2025-${String(i).padStart(2, '0')}-25`, remaining:0,
    recipeName:'P', recipeId:recipe.id, items:[]}));
  add(1); add(2);
  assert.doesNotMatch(feed(ctxOf(data)).body, /class="bars"/);
  add(3);
  assert.match(feed(ctxOf(data)).body, /Dzienne zużycie w kolejnych partiach[\s\S]*class="bars"/);
  for (let i = 4; i <= 12; i++) add(i);
  data.batches.push(record({mass:100000, massBasis:'base', date:'2024-01-01', start:'2024-01-01', end:'2024-01-20',
    remaining:0, recipeName:'P', recipeId:recipe.id, items:[]}));
  const rows = dailyHistory(data.batches, today);
  assert.equal(rows.length, 12);
  assert.equal(rows[0].end, '2025-01-25');
});

test('normalizacja jest idempotentna i nie rusza liczb', () => {
  const {data} = fixture();
  data.ingredients[6].oil = true;
  delete data.ingredients[6].kind;
  const once = normalizeData(structuredClone(data));
  assert.deepEqual(normalizeData(structuredClone(once)), once);
  assert.equal(isAdditive(once.ingredients[6]), true);
});

test('rocznik z kurami i kogutami razem: 8 kur i 2 koguty, ubył 1 kogut', () => {
  const {data} = fixture();
  const cohort = record({name:'Zakup 2026', dateKind:'purchase', date:'2026-05-01', weeks:16, hens:8, roosters:2, mark:'', notes:'', rearing:null});
  data.cohorts.push(cohort);
  data.cohortChanges.push(record({cohortId:cohort.id, type:'loss', sex:'roosters', date:'2026-10-01', count:1, notes:'ubój', order:1}));
  assert.deepEqual(cohortCounts(cohort, data.cohortChanges, today), {hens:8, roosters:1, young:0});
  assert.equal(flockCount(data.cohorts, data.cohortChanges, today).total, 9);
  const body = coopView(ctxOf(data)).body;
  assert.match(body, /W kurniku[\s\S]*9<span class="unit">sztuk[\s\S]*8 kur · 1 kogut/);
  assert.match(body, /Zakup 2026[\s\S]*8 kur · 1 kogut/);
  assert.doesNotMatch(body, /ptak|Stado/);
  assert.equal(validCohortHistory(cohort, [...data.cohortChanges,
    record({cohortId:cohort.id, type:'loss', sex:'roosters', date:today, count:2})]), false);
});

test('klucie → pisklęta → mieszanka od wybranego dnia → przeniesienie do stada', () => {
  const {data, recipe} = fixture();
  const adults = record({name:'Kury', dateKind:'hatch', date:'2025-01-01', weeks:null, hens:20, roosters:0, mark:'', notes:'', rearing:null});
  const hatch = record({name:'Klucie 2026', dateKind:'hatch', date:null, weeks:null, hens:0, roosters:0, mark:'', notes:'',
    rearing:{method:'incubator', setDate:'2026-04-01', eggs:20, infertile:3, dead:2, hatched:null, chicks:null, feedFrom:null}});
  data.cohorts.push(adults, hatch);
  const inc = incubation(hatch, '2026-04-18');
  assert.equal(inc.day, 18);
  assert.equal(inc.due, '2026-04-22');
  assert.equal(inc.eggsLeft, 15);
  assert.equal(inc.early, true);
  assert.equal(incubation(hatch, '2026-04-10').left, 12);
  assert.match(start(ctxOf(data, '2026-04-10')).body, /Inkubacja: Klucie 2026[\s\S]*12<span class="unit">dni[\s\S]*do klucia · dzień 10 z 21/);
  assert.match(coopView(ctxOf(data, '2026-04-10')).body, /Inkubacja: Klucie 2026[\s\S]*dzień 10 z 21 · 15 jaj/);
  assert.match(cohortView(ctxOf(data, '2026-04-10'), hatch.id).body, /Do klucia[\s\S]*12<span class="unit">dni[\s\S]*niezalężone: 3 · obumarłe: 2/);
  // Wyklucie 21.04: 12 piskląt. Pisklęta na paszy kupnej nie liczą się do mieszanki.
  Object.assign(hatch, {date:'2026-04-21', rearing:{...hatch.rearing, hatched:12, chicks:12}});
  assert.deepEqual(hatchRate(hatch.rearing), {ofSet:.6, ofFertile:12 / 17});
  let model = feedModel({batches:data.batches, cohorts:data.cohorts, changes:data.cohortChanges, settings:data.settings[0], today:'2026-05-10'});
  assert.equal(model.birds, 20);
  data.cohortChanges.push(record({cohortId:hatch.id, type:'loss', sex:'young', date:'2026-05-01', count:2, notes:'padła', order:1}));
  // Od 15.06 jedzą mieszankę: liczą się do zużycia.
  hatch.rearing.feedFrom = '2026-06-15';
  model = feedModel({batches:data.batches, cohorts:data.cohorts, changes:data.cohortChanges, settings:data.settings[0], today:'2026-06-20'});
  assert.equal(model.birds, 30);
  assert.match(cohortView(ctxOf(data, '2026-06-20'), hatch.id).body, /10<span class="unit">sztuk[\s\S]*<b>8<\/b> tygodni[\s\S]*mieszanka od <b>15\.06<\/b>[\s\S]*12 z 20 jaj \(60%\)/);
  // Przeniesienie 20.08: 6 kur i 4 koguty.
  Object.assign(hatch, {joined:'2026-08-20', hens:6, roosters:4});
  assert.equal(validCohortHistory(hatch, data.cohortChanges), true);
  assert.deepEqual(cohortCounts(hatch, data.cohortChanges, '2026-08-19'), {hens:0, roosters:0, young:10});
  assert.deepEqual(cohortCounts(hatch, data.cohortChanges, '2026-08-20'), {hens:6, roosters:4, young:0});
  assert.equal(flockCount(data.cohorts, data.cohortChanges, '2026-08-25').total, 30);
  assert.equal(derive(data, '2026-08-25').rearing.length, 0);
  const body = cohortView(ctxOf(data, '2026-08-25'), hatch.id).body;
  assert.match(body, /W roczniku[\s\S]*10<span class="unit">sztuk[\s\S]*<b>6<\/b> kur[\s\S]*<b>4<\/b> koguty[\s\S]*w kurniku od 20\.08 · 12 z 20 jaj/);
  const restored = decodeBackup(encodeBackup(data, today));
  assert.deepEqual(restored.cohorts, data.cohorts);
  assert.equal(JSON.parse(encodeBackup(data, today)).version, 6);
  void recipe;
});

test('składnik własny: koszt receptury liczy się (0 zł), z dopiskiem; pochodzenie z ostatniego dodania', () => {
  const {data, ingredients, recipe} = fixture();
  ingredients.forEach((row, i) => { row.price = {cents:100 + i * 10, grams:1000}; });
  const nettle = record({name:'Pokrzywa', unit:'kg', density:null, price:null, kind:'base', lastSource:'addition'});
  data.ingredients.push(nettle);
  recipe.items.push({ingredientId:nettle.id, amount:500});
  normalizeData(data);
  assert.equal(nettle.origin, 'own');
  assert.equal(ingredients[0].origin, 'bought');
  const body = recipeView(ctxOf(data), recipe.id).body;
  assert.doesNotMatch(body, /Brakuje cen niektórych składników/);
  assert.match(body, /Koszt 100 kg[\s\S]*bez kosztu: Pokrzywa/);
  nettle.ownPrice = {cents:50, grams:1000};
  assert.doesNotMatch(recipeView(ctxOf(data), recipe.id).body, /bez kosztu/);
  assert.match(ingredientView(ctxOf(data), nettle.id).body, /własny, 0,50\szł\/kg/);
});

test('pierwszy wpis stanu: bez stanu jest „Wpisz stan”, a nie „Dodaj”; ogólne „Dodaj na stan” ostrzega', () => {
  const {data, ingredients, recipe} = fixture();
  const items = scaleBatch(recipeComposition(recipe, ingredients), 50000);
  putBatch(data, null, {recipeId:recipe.id, recipeName:recipe.name, date:'2026-11-15', start:'2026-11-15', end:null, remaining:null,
    mass:50000, massBasis:'base', items:items.map(({position, share, amount, additive, free, ...item}) => additive ? {...item, additive} : item)});
  const dolmix = ingredients[5];
  const page = ingredientView(ctxOf(data), dolmix.id).body;
  assert.match(page, /href="#movement\/correction\/[^"]+"[^>]*>[\s\S]*Wpisz stan/);
  assert.doesNotMatch(page, /href="#movement\/add\//);
  const correction = movementForm(ctxOf(data), 'correction', dolmix.id);
  assert.equal(correction.title, 'Wpisz stan');
  assert.match(correction.body, /Ile masz/);
  assert.match(movementForm(ctxOf(data), 'add', dolmix.id).body, /Brak wpisanego stanu/);
  data.ingredientEvents.push(record({ingredientId:dolmix.id, type:'purchase', grams:5000, date:today, price:null, batchId:null, notes:''}));
  assert.equal(movementForm(ctxOf(data), 'correction', dolmix.id).title, 'Korekta stanu');
  assert.doesNotMatch(movementForm(ctxOf(data), 'add', dolmix.id).body, /nie ma jeszcze stanu/);
});

test('ile da się zmieszać: najmniejszy składnik ogranicza masę, olej (dodatek) i składniki bez stanu – osobno', () => {
  const {data, ingredients, recipe} = fixture();
  const composition = recipeComposition(recipe, ingredients);
  const add = (i, grams) => data.ingredientEvents.push(record({ingredientId:ingredients[i].id, type:'correction', grams, measured:grams,
    date:today, price:null, batchId:null, notes:''}));
  // Wszystkiego na 200 kg poza śrutą (na ~62 kg), olej 0 l, groch bez stanu.
  [0, 1, 4, 5].forEach(i => add(i, Math.ceil(composition.items.find(item => item.ingredientId === ingredients[i].id).share * 200000)));
  add(2, Math.round(composition.items.find(item => item.ingredientId === ingredients[2].id).share * 62500));
  add(6, 0);
  const body = start(ctxOf(data)).body;
  assert.match(body, /Z zapasów zmieszasz do 62 kg[\s\S]*najmniej: Śruta sojowa · brak: Olej · brak wpisanego stanu: Groch/);
  assert.doesNotMatch(body, /Brakuje na/);
  // W formularzu mieszania przy 100 kg: dopisek przy śrucie i oleju.
  const mix = mixForm(ctxOf(data), 'mix').body;
  assert.match(mix, /Śruta sojowa<small class="short-note">[\s\S]*?brakuje 7,\d+ kg/);
  assert.match(mix, /Olej <small class="tag">Dodatek<\/small><small class="short-note">[\s\S]*?brak w magazynie/);
  assert.doesNotMatch(mix, /Pszenica<small class="short-note">/);
});

test('lista partii: daty w tytule, status jako znacznik, receptura zawsze na początku', () => {
  const {data, ingredients, recipe} = fixture();
  const items = scaleBatch(recipeComposition(recipe, ingredients), 50000)
    .map(({position, share, amount, additive, free, ...item}) => additive ? {...item, additive} : item);
  putBatch(data, null, {recipeId:recipe.id, recipeName:recipe.name, date:'2026-10-01', start:'2026-10-01', end:'2026-10-21', remaining:0,
    mass:50000, massBasis:'base', items});
  putBatch(data, null, {recipeId:recipe.id, recipeName:recipe.name, date:'2026-11-12', start:'2026-11-12', end:null, remaining:null,
    mass:50000, massBasis:'base', items});
  const body = feed(ctxOf(data)).body;
  assert.match(body, /od 12\.11 <span class="tag">w użyciu<\/span>[\s\S]*Podstawowa · 11\. dzień karmienia/);
  assert.match(body, /01\.10 – 20\.10<\/b>[\s\S]*Podstawowa · 20 dni/);
  assert.match(body, /wystarczy do <b>/);
  assert.match(body, /Receptura: Podstawowa · zmieszana 12\.11</);
  assert.doesNotMatch(body.slice(0, body.indexOf('hero-buttons')), /oleju/);
});

test('jajka: liczone tylko wpisane dni, nieśność na kury bez kogutów, mieszanka na jajo z ceny partii', () => {
  const {data, ingredients, composition} = fixture();
  data.cohorts.push(record({name:'2025', hens:20, roosters:5, dateKind:'purchase', date:'2025-04-01', weeks:20, mark:'', notes:'', rearing:null}));
  data.cohortChanges.push(record({cohortId:data.cohorts[0].id, type:'loss', sex:'hens', date:'2026-11-21', count:4, notes:'', order:1}));
  // Każdy składnik po 1 zł/kg, olej też – 100 kg mieszanki bez oleju kosztuje 100 zł plus olej.
  const batch = {recipeId:data.recipes[0].id, recipeName:'Podstawowa', date:'2026-11-01', start:'2026-11-01', end:null, remaining:null,
    items:scaleBatch(composition, 100000).map(item => ({...item, price:{cents:100, grams:1000}})), massBasis:'base', mass:100000};
  putBatch(data, null, batch);
  data.eggs.push(record({date:'2026-11-19', count:12}), record({date:'2026-11-20', count:10}), record({date:'2026-11-22', count:8}),
    record({date:'2026-10-15', count:15}), {...record({date:'2026-11-18', count:99}), deleted:true});
  const derived = derive(data, today);
  const stats = eggPeriod(data, derived, '2026-11-01', '2026-11-30');
  assert.equal(stats.days, 3);
  assert.equal(stats.eggs, 30);
  near(stats.perDay, 10);
  // 20 + 20 + 16 kuro-dni → 30 / 56
  near(stats.rate, 30 / 56);
  near(stats.hens, 56 / 3);
  // Pasza dziennie = g na sztukę × kury i koguty; koszt kg z partii.
  const perKg = mixtureCost(batch.items).perKg;
  const feedCents = [25, 25, 21].reduce((sum, birds) => sum + derived.model.perBird * birds / 1000 * perKg, 0);
  near(stats.perEgg, feedCents / 30, 1e-6);
  // Październik: przed pierwszą partią – cena z aktualnej receptury (bez cen) → brak kosztu.
  const october = eggPeriod(data, derived, '2026-10-01', '2026-10-31');
  assert.equal(october.perEgg, null);
  assert.deepEqual(eggMonths(data.eggs).map(row => row.month), ['2026-11', '2026-10']);
  assert.equal(eggMonths(data.eggs)[0].to, '2026-11-30');
  // Pusty okres nie dzieli przez zero.
  assert.deepEqual(eggStats([], '2026-01-01', '2026-01-31', () => 20, () => 100),
    {days:0, eggs:0, perDay:null, hens:null, rate:null, perEgg:null});
  // Ekrany: karta jaj na Starcie (2.4), ekran Jajka z miesiącami, formularz z dzisiejszym wpisem.
  const ctx = {...ctxOf(data), commit:() => true};
  assert.match(start(ctx).body, /Jaja dziś[\s\S]*średnio \d+ dziennie/);
  const body = eggsView(ctx, 'start').body;
  assert.match(body, /Nieśność/);
  assert.match(body, /Listopad 2026/);
  assert.match(body, /Koszt mieszanki na 1 jajo/);
  const form = eggForm(ctx, 'new', 'start');
  assert.match(form.body, /value="8"/);
  assert.match(form.body, /Usuń/);
});

test('jajka: kopia z jajkami i stara kopia bez jajek', () => {
  const {data} = fixture();
  data.eggs.push(record({date:'2026-11-20', count:11}));
  const restored = decodeBackup(encodeBackup(data, today));
  assert.equal(restored.eggs.length, 1);
  assert.equal(restored.eggs[0].count, 11);
  const old = JSON.parse(encodeBackup(data, today));
  old.version = 5;
  delete old.data.eggs;
  assert.deepEqual(decodeBackup(JSON.stringify(old)).eggs, []);
  const twice = JSON.parse(encodeBackup(data, today));
  twice.data.eggs.push(record({date:'2026-11-20', count:3}));
  assert.throws(() => decodeBackup(JSON.stringify(twice)), /kopia zapasowa/);
});

test('nioski: młode kury liczą się od progu wieku z Ustawień, dorosłe bez wieku od razu', () => {
  const {data} = fixture();
  const adults = record({name:'Stare', hens:20, roosters:3, dateKind:'initial', date:'2024-01-01', weeks:null, mark:'', notes:'', rearing:null});
  // Wyklute 1.05, przeniesione w 18. tygodniu (4.09): 6 kur, 4 koguty.
  const young = record({name:'Klucie', hens:6, roosters:4, dateKind:'hatch', date:'2026-05-01', weeks:null, mark:'', notes:'', joined:'2026-09-04',
    rearing:{method:'incubator', setDate:'2026-04-10', eggs:15, infertile:null, dead:null, hatched:10, chicks:10, feedFrom:'2026-06-15'}});
  const bought = record({name:'Kupione', hens:5, roosters:0, dateKind:'purchase', date:'2026-09-01', weeks:16, mark:'', notes:'', rearing:null});
  data.cohorts.push(adults, young, bought);
  assert.equal(cohortBirth(adults), null);
  assert.equal(cohortBirth(young), '2026-05-01');
  assert.equal(cohortBirth(bought), '2026-05-12');
  // 22 tyg. od 1.05 = 2.10; od 12.05 = 13.10.
  assert.equal(layingHens(data.cohorts, data.cohortChanges, '2026-09-10'), 20);
  assert.equal(layingHens(data.cohorts, data.cohortChanges, '2026-10-01'), 20);
  assert.equal(layingHens(data.cohorts, data.cohortChanges, '2026-10-02'), 26);
  assert.equal(layingHens(data.cohorts, data.cohortChanges, '2026-10-13'), 31);
  assert.equal(layingHens(data.cohorts, data.cohortChanges, '2026-09-10', 18), 26);
  // Nieśność w danym dniu: 13 jaj na 20 niosek, a od progu 26 → 65% i 50%.
  data.eggs.push(record({date:'2026-09-20', count:13}), record({date:'2026-10-05', count:13}));
  data.settings[0].layingWeeks = 22;
  const derived = derive(data, '2026-10-10');
  near(eggPeriod(data, derived, '2026-09-20', '2026-09-20').rate, .65);
  near(eggPeriod(data, derived, '2026-10-05', '2026-10-05').rate, .5);
  assert.match(eggsView({...ctxOf(data, '2026-10-10')}, 'flock').body, /średnio 23 kury w wieku od 22 tygodni/);
  // Kopia z progiem.
  assert.equal(decodeBackup(encodeBackup(data, today)).settings[0].layingWeeks, 22);
});

test('jajka: partia zmieszana przed wpisaniem cen bierze ostatnie ceny składników', () => {
  const {data, composition} = fixture();
  data.cohorts.push(record({name:'2025', hens:20, roosters:2, dateKind:'purchase', date:'2025-04-01', weeks:20, mark:'', notes:'', rearing:null}));
  const batch = {recipeId:data.recipes[0].id, recipeName:'Podstawowa', date:'2026-11-01', start:'2026-11-01', end:null, remaining:null,
    items:scaleBatch(composition, 100000), massBasis:'base', mass:100000};
  putBatch(data, null, batch);
  data.eggs.push(record({date:'2026-11-20', count:11}));
  assert.equal(eggPeriod(data, derive(data, today), '2026-11-01', '2026-11-30').perEgg, null);
  // Ceny wpisane później (zakupy) – partia nadal ich nie ma, ale koszt jajka już się liczy.
  for (const ingredient of data.ingredients) ingredient.price = {cents:150, grams:1000};
  const derived = derive(data, today);
  const stats = eggPeriod(data, derived, '2026-11-01', '2026-11-30');
  const perKg = mixtureCost(batch.items.map(item => ({...item, price:{cents:150, grams:1000}}))).perKg;
  near(stats.perEgg, derived.model.perBird * 22 / 1000 * perKg / 11, 1e-6);
});

test('ile zostało: stan partii liczy się od wpisu, a zużycie na sztukę uczy się z pomiaru', () => {
  const {data, composition} = fixture();
  data.cohorts.push(record({name:'Stado', hens:20, roosters:5, dateKind:'initial', date:'2024-01-01', weeks:null, mark:'', notes:'', rearing:null}));
  data.settings[0].defaultPerBird = 120;
  const batch = putBatch(data, null, {recipeId:data.recipes[0].id, recipeName:'Podstawowa', date:'2026-11-10', start:'2026-11-10',
    end:null, remaining:null, items:scaleBatch(composition, 100000).map(({additive, oil, ...item}) => ({...item, price:null, ...(additive ? {additive} : {}), ...(oil ? {oil} : {})})), massBasis:'base', mass:100000});
  const day = '2026-11-20';
  // Bez pomiaru: 120 g × 25 × 10,5 dnia = 31,5 kg zjedzone.
  let derived = derive(data, day);
  near(derived.model.perBird, 120);
  near(derived.openStatus[0].remaining, 100000 - 120 * 25 * 10.5, 1);
  // Pomiar 18.11: zostało 80 kg → zjedzone 20 kg w 8,5 dnia × 25 sztuk.
  batch.check = {date:'2026-11-18', remaining:80000};
  derived = derive(data, day);
  const perBird = 20000 / (8.5 * 25);
  near(derived.model.perBird, perBird, 1e-6);
  near(derived.openStatus[0].remaining, 80000 - perBird * 25 * 2, 1);
  assert.ok(derived.openStatus[0].remaining > 60000);
  // Pomiar po 1 dniu nie uczy zużycia (za krótki), ale nadal ustawia stan.
  batch.check = {date:'2026-11-11', remaining:98000};
  derived = derive(data, day);
  near(derived.model.perBird, 120);
  near(derived.openStatus[0].remaining, 98000 - 120 * 25 * 9, 1);
  // Pomiar z przyszłości albo sprzed początku partii jest pomijany.
  batch.check = {date:'2026-11-25', remaining:10000};
  near(derive(data, day).openStatus[0].remaining, 100000 - 120 * 25 * 10.5, 1);
  // Po zakończeniu partii liczy się zakończenie, nie pomiar.
  batch.check = {date:'2026-11-18', remaining:80000};
  Object.assign(batch, {end:'2026-11-30', remaining:0});
  near(derive(data, '2026-12-01').model.perBird, 100000 / (20 * 25), 1e-6);
  // Kopia zachowuje pomiar.
  assert.deepEqual(decodeBackup(encodeBackup(data, today)).batches[0].check, {date:'2026-11-18', remaining:80000});
  // Ekran partii i formularz.
  Object.assign(batch, {end:null, remaining:null});
  const ctx = {...ctxOf(data, day), commit:() => true};
  assert.match(batchView(ctx, batch.id).body, /sprawdzono/);
  assert.match(batchView(ctx, batch.id).body, /Ile zostało\?/);
  assert.match(feed(ctx).body, /check\//);
  const form = checkForm(ctx, batch.id, 'batch');
  assert.match(form.body, /Według prognozy zostało/);
  assert.match(form.body, /value="80"/);
});

// ───────────── 2.0: przypomnienia, podsumowanie roku, wersja ─────────────
import {notifyConfig, reminderPlan} from '../src/reminders.js';
import {yearSummary} from '../src/model.js';
import {yearView} from '../src/views.js';
import {isNewer} from '../src/native.js';
import {readFileSync} from 'node:fs';
import {addDays} from '../src/calc/index.js';
import {t} from '../ui/texts.js';

test('2.0 – jeden numer wersji w package.json, src/app.js i sw.js', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
  const app = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8').match(/const version = '([^']+)'/)[1];
  const sw = readFileSync(new URL('../sw.js', import.meta.url), 'utf8').match(/const VERSION = '([^']+)'/)[1];
  assert.equal(app, pkg);
  assert.equal(sw, pkg);
});

test('2.0 – nowa wersja z GitHuba: numer, potem numer budowania', () => {
  assert.equal(isNewer('v2.0.1-3', '2.0.0', '9'), true);
  assert.equal(isNewer('v2.0.0-9', '2.0.0', '9'), false);
  assert.equal(isNewer('v2.0.0-10', '2.0.0', '9'), true);
  assert.equal(isNewer('v1.9.9-50', '2.0.0', '9'), false);
});

test('2.0 – ustawienia powiadomień: domyślne, jajka wyłączone, złe wartości poprawione', () => {
  assert.deepEqual(notifyConfig({}), {on:true, hour:8, mix:true, stock:true, hatch:true, backup:true, eggs:false, eggHour:19});
  const config = notifyConfig({notify:{hour:30, eggs:true, mix:'tak'}});
  assert.equal(config.hour, 8);
  assert.equal(config.eggs, true);
  assert.equal(config.mix, true);
});

test('2.0 – przypomnienia: mieszanka, składnik poniżej progu, inkubacja, kopia, jajka', () => {
  const {data, ingredients, recipe} = fixture();
  const now = '2026-11-23';
  data.batches.push(record({mass:50000, massBasis:'base', date:'2026-11-15', start:'2026-11-15', end:null, remaining:null,
    recipeName:'Podstawowa', recipeId:recipe.id, items:[{ingredientId:ingredients[0].id, grams:50000}]}));
  ingredients.forEach((row, i) => data.ingredientEvents.push(record({ingredientId:row.id, type:'purchase',
    grams:i === 2 ? 50000 : 2000000, date:now})));
  data.cohorts.push(record({name:'Kury', date:'2026-01-01', dateKind:'hatch', weeks:null, hens:26, roosters:4, rearing:null, mark:'', notes:''}),
    record({name:'Inkubacja 2026', date:null, dateKind:'hatch', weeks:null, hens:0, roosters:0, mark:'', notes:'',
      rearing:{method:'incubator', setDate:'2026-11-20', eggs:12, infertile:null, dead:null, hatched:null, chicks:null, feedFrom:null}}));
  data.eggs.push(record({date:now, count:11}));
  data.settings[0].lastExport = '2026-11-01';
  const derived = derive(data, now);
  const plan = reminderPlan(data, derived, now, notifyConfig({notify:{eggs:true}}));
  const lines = date => plan.main.find(day => day.date === date)?.lines ?? [];
  // Mieszanka: 19,4 kg przy 3,6 kg dziennie → koniec 28.11; przypomnienie 26.11 i 28.11.
  const end = plan.main.find(day => day.title === t.remindMixToday.title);
  assert.ok(end, 'brak przypomnienia o końcu mieszanki');
  assert.ok(lines(addDays(end.date, -2)).some(text => text.startsWith('Mieszanka na 2 dni. Powinna wystarczyć do')));
  assert.equal(end.route, 'feed');
  // Inkubacja: 18. dzień = wstawienie + 17 dni, 21. dzień = data z ekranu inkubacji (wstawienie + 21).
  assert.ok(lines('2026-12-07').some(text => text.includes('18. dzień')));
  assert.ok(lines('2026-12-11').some(text => text.includes('21. dzień')));
  assert.equal(plan.main.find(day => day.date === '2026-12-07').route.startsWith('cohort/'), true);
  // Śruta (50 kg): przypomnienie w dniu, gdy zapasu zostanie na 30 dni; reszta (2 t) poza 60 dniami – bez przypomnień.
  const soy = plan.main.find(day => day.lines.includes('Śruta sojowa: niski zapas. Powinno wystarczyć na 30 dni.'));
  assert.ok(soy);
  assert.equal(soy.route, 'ingredient/' + ingredients[2].id);
  assert.equal(plan.main.filter(day => day.lines.some(text => /: niski zapas|: zapas się kończy/.test(text))).length, 1);
  // Składnik, który już ma mniej niż próg: bez przypomnienia o progu (widać go na Starcie), tylko w dniu końca.
  data.ingredientEvents.push(record({ingredientId:ingredients[2].id, type:'withdrawal', grams:-40000, date:now, price:null, batchId:null, notes:''}));
  const low = reminderPlan(data, derive(data, now), now, notifyConfig({}));
  assert.ok(!low.main.some(day => day.lines.includes('Śruta sojowa: niski zapas. Powinno wystarczyć na 30 dni.')));
  assert.ok(low.main.some(day => day.title === 'Śruta sojowa: zapas się kończy'));
  // Kopia: 30 dni od ostatniej.
  assert.ok(lines('2026-12-01').some(text => text.startsWith('Zrób kopię zapasową')));
  // Jajka: dziś wpisane, więc od jutra, 13 dni.
  assert.equal(plan.eggs[0], '2026-11-24');
  assert.equal(plan.eggs.length, 13);
  // Wyłączone wszystko → pusto.
  const none = reminderPlan(data, derived, now, {...notifyConfig({}), mix:false, stock:false, hatch:false, backup:false, eggs:false});
  assert.deepEqual(none, {main:[], eggs:[]});
});

test('2.0 – podsumowanie roku: zmieszano, koszt, zakupy, jajka, kury', () => {
  const {data, ingredients, recipe, composition} = fixture();
  const now = '2026-11-23';
  ingredients.forEach(row => data.ingredientEvents.push(record({ingredientId:row.id, type:'purchase', grams:100000,
    price:{cents:10000, grams:100000}, priceMode:'per-kg', date:'2026-03-01', batchId:null, notes:''})));
  ingredients.forEach(row => { row.price = {cents:10000, grams:100000}; });
  const items = scaleBatch(composition, 100000).map(item => ({ingredientId:item.ingredientId, name:item.name, unit:item.unit,
    density:item.density, grams:item.grams, price:{cents:10000, grams:100000}, ...(item.additive ? {additive:true, millilitres:item.millilitres} : {})}));
  putBatch(data, null, {recipeId:recipe.id, recipeName:recipe.name, date:'2026-10-01', start:'2026-10-01', end:'2026-10-27', remaining:0,
    mass:100000, items, massBasis:'base'});
  putBatch(data, null, {recipeId:recipe.id, recipeName:recipe.name, date:'2025-12-20', start:'2025-12-20', end:'2026-01-15', remaining:0,
    mass:100000, items, massBasis:'base'});
  data.cohorts.push(record({name:'Kury', date:'2025-04-01', dateKind:'hatch', weeks:null, hens:20, roosters:2, rearing:null, mark:'', notes:''}));
  data.cohortChanges.push(record({cohortId:data.cohorts[0].id, type:'loss', sex:'hens', count:2, date:'2026-06-01', notes:''}));
  data.eggs.push(record({date:'2026-10-10', count:12}), record({date:'2026-10-11', count:10}), record({date:'2025-10-11', count:9}));
  const sum = yearSummary(data, derive(data, now), 2026, now);
  assert.equal(sum.batches, 1);
  assert.equal(sum.mixed, 100000);
  near(sum.cents, items.reduce((total, item) => total + item.grams / 10, 0), 1e-6);
  assert.equal(sum.purchases, 7);
  assert.equal(sum.bought, 70000);
  assert.equal(sum.eggs.eggs, 22);
  assert.equal(sum.eggs.days, 2);
  assert.equal(sum.lost, 2);
  assert.equal(sum.added, 0);
  assert.equal(sum.flock.total, 20);
  assert.deepEqual(sum.years, [2025, 2026]);
  const body = yearView(ctxOf(data, now)).body;
  assert.match(body, /Zmieszano[\s\S]*100<span class="unit">kg/);
  assert.match(body, /‹ 2025/);
  assert.match(body, /Październik 2026/);
  assert.doesNotMatch(body, /około|ok\./);
  const previous = yearSummary(data, derive(data, now), 2025, now);
  assert.equal(previous.batches, 1);
  assert.equal(previous.added, 22);
});

// ───────────── 2.1 ─────────────
const batchOf = (data, composition, {date, start = date, mass}) => putBatch(data, null, {recipeId:data.recipes[0].id,
  recipeName:'Podstawowa', date, start, end:null, remaining:null, mass, massBasis:'base',
  items:scaleBatch(composition, mass).map(({additive, oil, position, share, amount, free, ...item}) => ({...item, ...(additive ? {additive} : {})}))});

test('2.1 – dwie partie po 50 kg z tego samego dnia: jedna w użyciu, druga w kolejce, karta pokazuje razem', () => {
  const {data, composition} = fixture();
  data.cohorts.push(record({name:'Stado', hens:31, roosters:5, dateKind:'initial', date:'2024-01-01', weeks:null, mark:'', notes:'', rearing:null}));
  data.settings[0].defaultPerBird = 111;
  // Stałe czasy zapisu: kolejność nie może zależeć od tego, czy obie partie zapisały się w tej samej milisekundzie.
  batchOf(data, composition, {date:'2026-12-09', start:'2026-12-10', mass:50000}).createdAt = '2026-12-09T10:00:00.000Z';
  batchOf(data, composition, {date:'2026-12-09', start:'2026-12-10', mass:50000}).createdAt = '2026-12-09T11:00:00.000Z';
  const derived = derive(data, '2026-12-10');
  assert.deepEqual(derived.openStatus.map(row => Boolean(row.queued)), [false, true]);
  near(derived.openMass, 100000);
  near(derived.mixed, 100000 - 111 * 36 * .5, 1);
  const feedBody = feed(ctxOf(data, '2026-12-10')).body;
  assert.match(feedBody, /98<span class="unit">kg<\/span><span class="of">z 100 kg/);
  assert.match(feedBody, /w kolejce: 1 partia, 50 kg/);
  // Lista partii: najnowsza na górze, więc partia w kolejce (zapisana później) jest nad tą w użyciu.
  assert.match(feedBody, /tag">w kolejce[\s\S]*tag">w użyciu/);
  assert.match(start(ctxOf(data, '2026-12-10')).body, /zostało <b>98 kg<\/b>[\s\S]*w kolejce: 1 partia, 50 kg/);
});

test('2.1 – łączenie partii: jedna partia 100 kg, 2 porcje, magazyn bez zmian', () => {
  const {data, composition, ingredients} = fixture();
  const first = batchOf(data, composition, {date:'2026-12-09', start:'2026-12-10', mass:50000});
  const second = batchOf(data, composition, {date:'2026-12-09', start:'2026-12-10', mass:50000});
  first.createdAt = '2026-12-09T10:00:00.000Z';
  second.createdAt = '2026-12-09T11:00:00.000Z';
  const before = ingredients.map(row => stock(data.ingredientEvents, row.id));
  assert.equal(mergeCandidates(data, first, '2026-12-10').length, 1);
  assert.match(batchView(ctxOf(data, '2026-12-10'), first.id).body, /Połącz z partią z 09\.12 \(50 kg\)/);
  mergeBatches(data, second.id, first.id);
  const left = data.batches.filter(row => !row.deleted);
  assert.equal(left.length, 1);
  assert.equal(left[0].id, first.id);
  assert.equal(left[0].mass, 100000);
  assert.equal(left[0].portions, 2);
  assert.deepEqual(ingredients.map(row => stock(data.ingredientEvents, row.id)), before);
  assert.equal(mergeCandidates(data, left[0], '2026-12-10').length, 0);
  // Następne mieszanie proponuje 2 porcje po 50 kg.
  const body = mixForm(ctxOf(data, '2026-12-10'), 'mix').body;
  assert.match(body, /aria-pressed="true" data-action="mass:50000"/);
  assert.match(body, /2 porcje/);
  assert.match(body, /Partia: 100 kg \(2 porcje po 50 kg\)/);
});

test('2.1 – wschód i zachód słońca w Kępnie, doświetlanie do 14 h', () => {
  const times = sunTimes('2026-12-10', 51.2786, 17.9897);
  const local = date => date.toLocaleTimeString('pl-PL', {timeZone:'Europe/Warsaw', hour:'numeric', minute:'2-digit'});
  // Wzorzec (inny algorytm): 7:41 i 15:39. Dopuszczamy kilka minut różnicy.
  const minutes = text => text.split(':').reduce((h, m) => h * 60 + Number(m));
  assert.ok(Math.abs(minutes(local(times.sunrise)) - (7 * 60 + 41)) <= 3);
  assert.ok(Math.abs(minutes(local(times.sunset)) - (15 * 60 + 39)) <= 3);
  const light = morningLight(times, 14);
  assert.equal(local(light.from), '1:30');
  assert.equal(local(light.to), '7:45');
  assert.equal(morningLight(sunTimes('2026-06-21', 51.2786, 17.9897), 14), null);
  assert.equal(fmt.duration(478), '7 godz. 58 min');
});

test('2.1 – jajka w pełnych sztukach; kafelek prowadzi do Kurnik › Jajka; doświetlanie w Jajkach', () => {
  const {data} = fixture();
  data.cohorts.push(record({name:'Stado', hens:31, roosters:5, dateKind:'initial', date:'2024-01-01', weeks:null, mark:'', notes:'', rearing:null}));
  data.eggs.push(record({date:'2026-11-20', count:10}), record({date:'2026-11-21', count:11}), record({date:'2026-11-22', count:12}),
    record({date:'2026-11-19', count:11}), record({date:'2026-11-18', count:10}));
  const body = start(ctxOf(data)).body;
  // 2.4: karta jaj prowadzi do Kurnik › Jajka, średnia w pełnych sztukach, jajko z plusem otwiera dzisiejszy wpis.
  assert.match(body, /href="#flock\/eggs"[\s\S]*Jaja dziś[\s\S]*12[\s\S]*średnio 11 dziennie[\s\S]*href="#egg-form\/[^"]+\/start"/);
  assert.doesNotMatch(body, /10,8|Doświetlanie/);
  assert.match(body, /Długość dnia: <b>8 godz\. 3\d min/); // 22 listopada w Kępnie
  const coop = coopView(ctxOf(data), 'eggs').body;
  assert.match(coop, /Edytuj dzisiejszy wpis/);
  assert.match(coop, /Doświetlanie[\s\S]*\d:\d\d–\d:\d\d[\s\S]*aby dzień miał 14 godz\./);
  assert.match(coop, /Nioski[\s\S]*Mieszanka na sztukę dziennie/);
  assert.doesNotMatch(coop, /wpisane dni/);
  assert.match(coopView(ctxOf(data), 'eggs').body, /role="tablist"[\s\S]*Kury[\s\S]*Jajka/);
});

test('2.2 – powiadomienia: tytuł mówi, co się dzieje; kilka spraw jednego dnia w treści', () => {
  const day = {title:'x'};
  assert.equal(t.remindMixToday.title, 'Dziś może skończyć się mieszanka');
  assert.equal(t.remindBackup('').body, 'Nie masz jeszcze kopii zapasowej.');
  assert.equal(t.remindBackup('3 listopada').body, 'Ostatnia kopia: 3 listopada.');
  assert.equal(t.needFor(fmt.monthsCount(1)), 'Zapotrzebowanie na 1 miesiąc');
  assert.equal(t.needFor(fmt.monthsCount(5)), 'Zapotrzebowanie na 5 miesięcy');
  assert.ok(day);
});

test('2.3 – widżet: zapas mieszanki, data końca i jaja na dziś i kolejne dni', () => {
  const {data, composition} = fixture();
  assert.equal(widgetSnapshot(data, today).days[0].until, 'Brak mieszanki w użyciu');
  data.cohorts.push(record({name:'Stado', hens:31, roosters:5, dateKind:'initial', date:'2024-01-01', weeks:null, mark:'', notes:'', rearing:null}));
  batchOf(data, composition, {date:'2026-11-20', mass:100000});
  data.eggs.push(record({date:today, count:12}));
  const {days} = widgetSnapshot(data, today);
  assert.equal(days.length, 14);
  const [first, second] = days;
  const ctx = ctxOf(data);
  const end = ctx.derived.runsOutAt;
  assert.equal(first.date, today);
  assert.equal(first.mix, fmt.mass(ctx.derived.mixed));
  assert.equal(first.of, 'z 100 kg');
  assert.match(first.until, /^Wystarczy do \d/);
  assert.ok(first.level > 0 && first.level < 1);
  assert.equal(first.eggs, '12');
  assert.equal(second.eggs, '–');
  assert.ok(second.level < first.level, 'zapas maleje z dnia na dzień');
  assert.ok(Number.isFinite(end));
  const empty = widgetSnapshot(data, '2027-03-01').days[0];
  assert.equal(empty.until, 'Czas mieszać');
  assert.equal(empty.low, true);
});
