import {live, record} from './db.js';
import {addDays, averageFlock, batchBaseMass, batchCheck, batchResult, baseShare, checkPoint, cohortEvents, cohortStage, dayNumber, defaultLayingWeeks, eggMonths, eggStats, exhaustPoint, feedModel, flockCount, flockStart, layingHens,
  costPrice, isOwn, mixtureCost, nowPoint, recipeComposition, stock, supplyForecast} from './calc/index.js';

export const latestFirst = (a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt);
export const recipeOrder = (a, b) => Number(b.current) - Number(a.current) || a.name.localeCompare(b.name, 'pl');
export const find = (data, name, id) => data[name].find(row => row.id === id && !row.deleted);
export const remove = (data, name, id) => { find(data, name, id).deleted = true; };

// Partia z wpisanym końcem jest zakończona, gdy jej ostatni dzień karmienia (koniec − 1) już nadszedł.
export const isFinished = (batch, today) => Boolean(batch.end && batch.end <= addDays(today, 1));

export function setCurrent(data, id) {
  for (const recipe of live(data.recipes)) recipe.current = recipe.id === id;
}

export function removeRecipe(data, id) {
  const wasCurrent = find(data, 'recipes', id).current;
  remove(data, 'recipes', id);
  if (wasCurrent && live(data.recipes).length) setCurrent(data, live(data.recipes).sort(recipeOrder)[0].id);
}

export function put(data, name, old, values) {
  if (old) {
    const row = find(data, name, old.id);
    Object.assign(row, values);
    return row;
  }
  const row = record(values);
  data[name].push(row);
  return row;
}

export function putBatch(data, old, values) {
  const batch = put(data, 'batches', old, values);
  if (values.massBasis === undefined) delete batch.massBasis;
  for (const event of live(data.ingredientEvents)) {
    if (event.batchId === batch.id) event.deleted = true;
  }
  for (const item of batch.items) {
    data.ingredientEvents.push(record({ingredientId:item.ingredientId, type:'batch', date:batch.date,
      grams:-item.grams, price:null, batchId:batch.id, notes:''}));
  }
  return batch;
}

// Partie do połączenia z daną: ta sama receptura i ten sam początek karmienia, obie niezakończone, bez „Ile zostało?”,
// zapisane w obecnym formacie (masa bez dodatków). Np. dwie porcje po 50 kg zapisane jako osobne partie.
export function mergeCandidates(data, batch, today) {
  const fits = row => !isFinished(row, today) && !row.end && !row.check && row.massBasis === 'base';
  if (!fits(batch)) return [];
  return live(data.batches).filter(row => row.id !== batch.id && fits(row) &&
    row.recipeId === batch.recipeId && row.start === batch.start);
}

// Łączy dwie partie w jedną (starszą). Pozycje tego samego składnika się sumują, magazyn zmienia się tylko
// o tyle, o ile różniły się zapisy (suma zużycia zostaje ta sama).
export function mergeBatches(data, keepId, otherId) {
  const [keep, other] = [find(data, 'batches', keepId), find(data, 'batches', otherId)]
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const items = structuredClone(keep.items);
  for (const item of other.items) {
    const same = items.find(row => row.ingredientId === item.ingredientId);
    if (!same) { items.push(structuredClone(item)); continue; }
    same.grams += item.grams;
    if (same.millilitres != null || item.millilitres != null) same.millilitres = (same.millilitres ?? 0) + (item.millilitres ?? 0);
    if (!same.price && item.price) same.price = item.price;
  }
  const portions = (keep.portions ?? 1) + (other.portions ?? 1);
  removeBatch(data, other.id);
  return putBatch(data, keep, {date:keep.date < other.date ? keep.date : other.date, mass:keep.mass + other.mass, items, portions,
    massBasis:'base'});
}

export function removeBatch(data, id) {
  remove(data, 'batches', id);
  for (const event of live(data.ingredientEvents)) {
    if (event.batchId === id) event.deleted = true;
  }
}

export function showAmount(grams, ingredient) {
  return grams / 1000 / (ingredient.unit === 'l' ? ingredient.density : 1);
}

export function derive(data, today) {
  const settings = data.settings[0];
  const ingredients = live(data.ingredients);
  const recipes = live(data.recipes).sort(recipeOrder);
  const batches = live(data.batches).sort(latestFirst);
  const current = recipes.find(row => row.current);
  const composition = current ? recipeComposition(current, ingredients) : null;
  const model = feedModel({batches, cohorts:data.cohorts, changes:data.cohortChanges, settings, today});
  const daily = model.daily;
  const now = nowPoint(today);
  const open = batches.filter(row => row.start <= today && !isFinished(row, today))
    .sort((a,b) => a.start.localeCompare(b.start) || a.createdAt.localeCompare(b.createdAt));
  let usedUntil = -Infinity;
  // Zużycie przypisywane od najstarszej niezakończonej partii. Masy bez dodatków.
  const openStatus = open.map(batch => {
    const mass = batchBaseMass(batch);
    const check = batchCheck(batch, today);
    if (check) {
      // Wpisany stan jest pewniejszy od wyliczenia: od niego liczymy dalej.
      const point = checkPoint(check);
      const left = Math.min(mass, Math.max(0, check.remaining * baseShare(batch)));
      const used = Math.min(mass, mass - left + model.use(point, now));
      const endsAt = exhaustPoint(model, point, left);
      usedUntil = Math.max(usedUntil, endsAt);
      return {batch, elapsed:Math.max(0, now - dayNumber(batch.start)), used, remaining:mass - used, endsAt, check};
    }
    const available = Math.max(usedUntil, dayNumber(batch.start));
    const used = Math.min(mass, model.use(available, now));
    const endsAt = exhaustPoint(model, available, mass);
    usedUntil = endsAt;
    return {batch, elapsed:Math.max(0, now - dayNumber(batch.start)), used, remaining:mass - used, endsAt};
  });
  const active = openStatus.find(row => row.remaining > 0) ?? openStatus.at(-1);
  // Partia w kolejce: otwarta, ale kury jeszcze z niej nie jedzą (czeka, aż skończy się wcześniejsza).
  for (const row of openStatus) row.queued = row !== active && row.used < 1 && openStatus.indexOf(row) > openStatus.indexOf(active);
  const runsOutAt = openStatus.length ? openStatus.at(-1).endsAt : null;
  const mixed = openStatus.reduce((sum, row) => sum + row.remaining, 0);
  const openMass = openStatus.reduce((sum, row) => sum + batchBaseMass(row.batch), 0);
  const received = new Set(live(data.ingredientEvents)
    .filter(row => ['addition','purchase','correction'].includes(row.type)).map(row => row.ingredientId));
  const rates = new Map([...(composition?.items ?? []), ...(composition?.additives ?? [])]
    .map(item => [item.ingredientId, item.share]));
  const stocks = ingredients.map(ingredient => {
    const grams = stock(data.ingredientEvents, ingredient.id);
    const known = received.has(ingredient.id);
    const rate = rates.get(ingredient.id) ?? null;
    const outlook = known ? supplyForecast(grams, rate, daily, mixed, today) : null;
    return {ingredient, grams, known, rate, outlook};
  }).sort((a,b) => (a.outlook?.days ?? Infinity) - (b.outlook?.days ?? Infinity) ||
    Number(b.known) - Number(a.known) || a.ingredient.name.localeCompare(b.ingredient.name, 'pl'));
  const flock = flockCount(data.cohorts, data.cohortChanges, today);
  const cohorts = live(data.cohorts).filter(row => cohortStage(row) === 'flock');
  const rearing = live(data.cohorts).filter(row => cohortStage(row) !== 'flock');
  const eggs = live(data.eggs ?? []).sort(latestFirst);
  return {rearing, settings, ingredients, recipes, batches, current, composition, daily, model, active, openStatus, mixed, openMass,
    runsOutAt, stocks, flock, cohorts, eggs};
}

// Pozycje partii z cenami. Partie zapisane, zanim składnik oznaczono jako własny, nie mają jego ceny – bierzemy ją ze składnika.
function pricedItems(batch, data) {
  return batch.items.map(item => {
    if (item.price) return item;
    const ingredient = data.ingredients.find(row => row.id === item.ingredientId);
    return isOwn(ingredient) ? {...item, price:costPrice(ingredient), free:!ingredient.ownPrice} : item;
  });
}

// Statystyki jaj w okresie. Nieśność liczona na nioski (kury od progu wieku z Ustawień). Pasza na dzień = zużycie na sztukę × kury i koguty w kurniku (bez piskląt),
// cena kg = partia, którą wtedy karmiono (najnowsza z początkiem nie później), a przed pierwszą partią – aktualna receptura.
// Partia zmieszana, zanim wpisano ceny, nie ma ich zapisanych – brakujące pozycje dostają ostatnią cenę składnika.
// Gdy i tak brakuje ceny (np. składnik usunięty), liczy się koszt aktualnej receptury.
export function eggPeriod(data, derived, from, to) {
  const {model, composition} = derived;
  const fallback = composition ? mixtureCost([...composition.items, ...composition.additives]) : {kind:'none'};
  const latestPrice = item => item.price ? item : {...item, price:costPrice(data.ingredients.find(row => row.id === item.ingredientId))};
  const batchCost = batch => {
    const cost = mixtureCost(pricedItems(batch, data).map(latestPrice));
    return cost.kind === 'full' ? cost : fallback;
  };
  const priced = derived.batches.slice().sort((a, b) => b.start.localeCompare(a.start) || b.createdAt.localeCompare(a.createdAt))
    .map(batch => ({start:batch.start, cost:batchCost(batch)}));
  const counts = date => flockCount(data.cohorts, data.cohortChanges, date);
  const feedCostOn = date => {
    const cost = priced.find(row => row.start <= date)?.cost ?? fallback;
    if (cost.kind !== 'full') return null;
    const grams = model.perBird != null ? model.perBird * counts(date).total : model.daily;
    return grams / 1000 * cost.perKg;
  };
  const weeks = derived.settings.layingWeeks ?? defaultLayingWeeks;
  return eggStats(derived.eggs, from, to, date => layingHens(data.cohorts, data.cohortChanges, date, weeks), feedCostOn);
}

export function batchStats(batch, data, derived, today) {
  const finished = isFinished(batch, today);
  const open = derived.openStatus.find(row => row.batch.id === batch.id);
  const age = open?.elapsed ?? 0;
  const result = finished ? batchResult(batch) : {
    days: age, consumed: open?.used ?? 0, daily: age > 0 ? (open?.used ?? 0) / age : null
  };
  const until = finished ? batch.end : today;
  const birds = result.daily == null ? 0 : averageFlock(data.cohorts, data.cohortChanges, batch.start, until);
  const items = pricedItems(batch, data);
  return {...result, finished, birds, cost:mixtureCost(items), freeItems:items.filter(item => item.free).map(item => item.name),
    remaining: finished ? batch.remaining * baseShare(batch) : open?.remaining};
}

// ───────────── Podsumowanie roku ─────────────
// Mieszanki: partie zmieszane w danym roku (masa bez dodatków) i ich koszt z cen z dnia mieszania.
// Zakupy: wpisy „Zakup” z ceną. Jajka: tylko wpisane dni (jak na ekranie Jajka). Kury: stan na koniec roku albo dziś.
export function yearSummary(data, derived, year, today) {
  const from = year + '-01-01';
  const to = String(year) === today.slice(0, 4) ? today : year + '-12-31';
  const inYear = date => date >= from && date <= to;
  const months = new Map();
  const month = key => {
    if (!months.has(key)) months.set(key, {month:key, mixed:0, cents:0, priced:true, batches:0});
    return months.get(key);
  };
  let mixed = 0, cents = 0, priced = 0, batches = 0;
  const free = new Set();
  for (const batch of derived.batches.filter(row => inYear(row.date))) {
    const items = pricedItems(batch, data);
    const cost = mixtureCost(items);
    const base = batchBaseMass(batch);
    const row = month(batch.date.slice(0, 7));
    mixed += base; batches += 1; row.mixed += base; row.batches += 1;
    if (cost.kind === 'full') {
      cents += cost.cents; priced += 1; row.cents += cost.cents;
      for (const item of items.filter(item => item.free)) free.add(item.name);
    } else row.priced = false;
  }
  const purchases = live(data.ingredientEvents).filter(row => row.type === 'purchase' && row.price && inYear(row.date));
  const bought = purchases.reduce((sum, row) => sum + row.price.cents * row.grams / row.price.grams, 0);
  const eggs = eggPeriod(data, derived, from, to);
  for (const {month: key} of eggMonths(live(data.eggs).filter(row => inYear(row.date)))) month(key);
  const monthRows = [...months.values()].sort((a, b) => b.month.localeCompare(a.month)).map(row => {
    const [y, m] = row.month.split('-').map(Number);
    const last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
    return {...row, eggs:eggPeriod(data, derived, row.month + '-01', last < to ? last : to)};
  });
  let added = 0, lost = 0;
  for (const cohort of live(data.cohorts)) {
    const start = cohortStage(cohort) === 'flock' ? flockStart(cohort) : null;
    if (start && inYear(start)) added += cohort.hens + cohort.roosters;
    for (const change of cohortEvents(cohort, data.cohortChanges, to)) {
      if (change.sex === 'young' || !inYear(change.date) || (start && change.date < start)) continue;
      if (change.type === 'add') added += change.count;
      if (change.type === 'loss') lost += change.count;
    }
  }
  const years = [...new Set([...data.batches, ...data.eggs, ...data.ingredientEvents].filter(row => !row.deleted)
    .map(row => Number(row.date.slice(0, 4))))].sort();
  return {year:Number(year), to, mixed, batches, cents, priced, free:[...free], bought, purchases:purchases.length, eggs,
    months:monthRows, flock:flockCount(data.cohorts, data.cohortChanges, to), added, lost, years};
}
