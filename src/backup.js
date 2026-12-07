import {stores, live, refreshPrices} from './db.js';
import {flockEventKind,ingredientMass,recipeComposition,validCohortHistory} from './calc/index.js';
import {normalizeData} from './migrate.js';
import {validDate} from '../ui/components.js';
import {t} from '../ui/texts.js';

const format = 'kurnik-backup';
// Wersja 6: jajka. Wersja 5: rocznik z kurami i kogutami oraz klucie. Starsze kopie są wczytywane i ujednolicane.
const version = 6;
const text = (value, max = 1000) => typeof value === 'string' && value.length <= max;
const name = value => text(value,80) && value.trim().length > 0;
const int = (value,min = 0,max = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(value) && value >= min && value <= max;
const decimal = (value,min,max) => Number.isFinite(value) && value >= min && value <= max;
const id = value => typeof value === 'string' && /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(value);
const date = value => typeof value === 'string' && validDate(value);
const timestamp = value => typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const price = value => value === null || (value && int(value.cents,0) && int(value.grams,1));
const units = row => row.unit === 'kg' ? row.density === null : row.unit === 'l' && decimal(row.density,.001,100);
const optionalDate = value => value === null || date(value);
const own = (map,key) => Object.hasOwn(map,key);

function requireThat(condition) {
  if (!condition) throw new Error(t.badBackup);
}

function uniqueKeys(rows,key) {
  return new Set(rows.map(row => row[key])).size === rows.length;
}

// Kopia automatyczna (Dokumenty w telefonie) nie zmienia daty ostatniej kopii poza telefonem.
export function encodeBackup(data, today, {auto = false} = {}) {
  const saved = structuredClone(data);
  if (!auto) saved.settings[0].lastExport = today;
  return JSON.stringify({format,version,exportedAt:today,data:saved},null,2);
}

export function decodeBackup(raw) {
  try { return decodeData(JSON.parse(raw)); }
  catch { throw new Error(t.badBackup); }
}

function decodeData(source) {
  if (source?.format !== format || ![1,2,3,4,5,6].includes(source.version) || !source.data || !date(source.exportedAt)) {
    throw new Error(t.badBackup);
  }
  // Kopie sprzed wersji 6 nie mają jajek.
  if (!own(source.data,'eggs')) source.data.eggs = [];
  const data = Object.fromEntries(stores.map(key => [key,source.data[key]]));
  for (const key of stores) {
    requireThat(own(source.data,key) && Array.isArray(data[key]) && data[key].every(row =>
      row && id(row.id) && timestamp(row.createdAt) && typeof row.deleted === 'boolean') && uniqueKeys(data[key],'id'));
  }
  const ingredientIds = new Set(data.ingredients.map(row => row.id));
  const recipeIds = new Set(data.recipes.map(row => row.id));
  const batchIds = new Set(data.batches.map(row => row.id));
  const activeIngredients = new Set(live(data.ingredients).map(row => row.id));
  const activeBatches = new Set(live(data.batches).map(row => row.id));
  const cohorts = new Map(data.cohorts.map(row => [row.id,row]));
  requireThat(data.ingredients.every(row => name(row.name) && units(row) && price(row.price) && price(row.ownPrice ?? null) &&
    (row.kind === undefined || ['base','additive'].includes(row.kind)) &&
    (row.lastSource === undefined || ['purchase','addition'].includes(row.lastSource)) &&
    (row.oil == null || (typeof row.oil === 'boolean' && (!row.oil || row.unit === 'l')))));
  for (const recipe of data.recipes) {
    requireThat(name(recipe.name) && text(recipe.notes) && typeof recipe.current === 'boolean' &&
      Array.isArray(recipe.items) && recipe.items.length > 0 && recipe.items.every(row =>
        row && ingredientIds.has(row.ingredientId) && int(row.amount,1)) && uniqueKeys(recipe.items,'ingredientId'));
    if (!recipe.deleted) {
      requireThat(recipe.items.every(row => activeIngredients.has(row.ingredientId)));
      recipeComposition(recipe,data.ingredients);
    }
  }
  const activeRecipes = live(data.recipes);
  requireThat(activeRecipes.filter(row => row.current).length === Number(activeRecipes.length > 0));

  for (const batch of data.batches) {
    requireThat(recipeIds.has(batch.recipeId) && name(batch.recipeName) && date(batch.date) &&
      date(batch.start) && batch.start >= batch.date && batch.start < '9999-12-31' && optionalDate(batch.end) &&
      (batch.end ? batch.end > batch.start && int(batch.remaining,0,batch.mass) : batch.remaining === null) &&
      int(batch.mass,1) && Array.isArray(batch.items) && batch.items.length > 0 &&
      batch.items.every(row => row && ingredientIds.has(row.ingredientId) && name(row.name) && units(row) &&
        int(row.grams,1) && price(row.price)) && uniqueKeys(batch.items,'ingredientId') &&
      (batch.massBasis === undefined || batch.massBasis === 'base') &&
      // „Ile zostało?” poza zakresem partii (np. po zmianie partii) jest pomijany przy liczeniu, więc tu tylko kształt.
      (batch.check == null || (date(batch.check.date) && int(batch.check.remaining,0))) &&
      batch.items.reduce((sum,row) => sum + (batch.massBasis === 'base' && (row.additive || row.oil) ? 0 : row.grams),0) === batch.mass);
    const oilItems = batch.items.filter(item => item.oil !== undefined);
    requireThat(oilItems.length < batch.items.length && oilItems.length <= 1 && oilItems.every(item =>
      item.oil === true && item.unit === 'l' && int(item.millilitres,1) &&
      item.grams === ingredientMass(item.millilitres,'l',item.density)));
    requireThat(batch.items.every(item => (item.additive === undefined || item.additive === true) &&
      (item.millilitres === undefined || (item.unit === 'l' && int(item.millilitres,1) &&
        item.grams === ingredientMass(item.millilitres,'l',item.density)))));

  }
  const batchEvents = new Map();
  for (const event of data.ingredientEvents) {
    requireThat(ingredientIds.has(event.ingredientId) && date(event.date) && int(event.grams,-Number.MAX_SAFE_INTEGER) &&
      text(event.notes) && price(event.price) && (event.deleted || activeIngredients.has(event.ingredientId)));
    if (event.type === 'batch') {
      requireThat(batchIds.has(event.batchId) && event.grams < 0 && event.price === null);
      if (!event.deleted) {
        requireThat(activeBatches.has(event.batchId));
        if (!batchEvents.has(event.batchId)) batchEvents.set(event.batchId,[]);
        batchEvents.get(event.batchId).push(event);
      }
    } else {
      requireThat(event.batchId === null);
      if (event.type === 'purchase') requireThat(event.grams > 0 && ['per-kg','per-litre','total'].includes(event.priceMode));
      else if (event.type === 'addition') requireThat(event.grams > 0 && event.price === null);
      else if (event.type === 'withdrawal') requireThat(event.grams < 0 && event.price === null);
      else requireThat(event.type === 'correction' && event.price === null && int(event.measured,0));
    }
  }
  for (const batch of live(data.batches)) {
    const rows = batchEvents.get(batch.id) ?? [];
    requireThat(rows.length === batch.items.length && rows.every(row => row.date === batch.date) &&
      batch.items.every(item => rows.some(row => row.ingredientId === item.ingredientId && row.grams === -item.grams)));
  }
  const legacy = source.version < 5;
  for (const cohort of data.cohorts) {
    requireThat(name(cohort.name) && text(cohort.mark ?? '',80) && text(cohort.notes ?? '') &&
      ['hatch','purchase','initial'].includes(cohort.dateKind) && (cohort.weeks == null ||
        (cohort.dateKind === 'purchase' && int(cohort.weeks,0,5200))));
    if (legacy) {
      // Wersje do 1.5: jedna kategoria i jedna liczba; statusy są ignorowane.
      requireThat(['hens','roosters'].includes(cohort.category) && date(cohort.date) && int(cohort.count,0,1000000));
      continue;
    }
    const rearing = cohort.rearing;
    requireThat(int(cohort.hens,0,1000000) && int(cohort.roosters,0,1000000) &&
      (cohort.date === null ? rearing && rearing.chicks == null : date(cohort.date)) &&
      (cohort.joined === undefined || cohort.joined === null || (rearing && date(cohort.joined) && cohort.joined >= cohort.date)));
    if (rearing !== null) {
      requireThat(rearing && ['incubator','hen','bought'].includes(rearing.method) &&
        (rearing.method === 'bought' ? rearing.setDate == null && int(rearing.chicks,0,1000000) :
          date(rearing.setDate) && int(rearing.eggs,1,100000) && [rearing.infertile, rearing.dead, rearing.hatched]
            .every(value => value == null || int(value,0,rearing.eggs))) &&
        (rearing.chicks == null || int(rearing.chicks,0,1000000)) && (rearing.feedFrom == null || date(rearing.feedFrom)));
    }
  }
  for (const change of data.cohortChanges) {
    const cohort = cohorts.get(change.cohortId);
    requireThat(cohort && date(change.date) && (change.deleted || (!cohort.deleted && (!cohort.date || change.date >= cohort.date))) &&
      text(change.notes ?? ''));
    requireThat(change.order === undefined || int(change.order,1));
    requireThat(change.sex === undefined || ['hens','roosters','young'].includes(change.sex));
    const kind = flockEventKind(change);
    if (kind === 'status') continue;
    if (kind === 'add' || kind === 'loss') requireThat(int(change.count,1,1000000));
    else requireThat(kind === 'correction' && int(change.count,0,1000000));
  }
  requireThat(data.eggs.every(row => date(row.date) && int(row.count,0,100000)) &&
    uniqueKeys(live(data.eggs),'date'));
  normalizeData(data);
  requireThat(live(data.cohorts).every(cohort => validCohortHistory(cohort,data.cohortChanges)));
  const settings = data.settings[0];
  requireThat(data.settings.length === 1 && !settings.deleted && int(settings.revision) &&
    int(settings.threshold,1,3650) && int(settings.defaultDaily,1,10000000000) &&
    (settings.readyPrice === null || int(settings.readyPrice,1,10000000000)) && optionalDate(settings.lastExport) &&
    (settings.defaultPerBird === undefined || int(settings.defaultPerBird,1,1000)) &&
    (settings.layingWeeks === undefined || int(settings.layingWeeks,1,200)));
  refreshPrices(data);
  return normalizeData(data);
}
