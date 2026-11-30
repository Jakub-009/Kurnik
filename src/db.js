import {normalizeData} from './migrate.js';
import {t} from '../ui/texts.js';

export const stores = ['ingredients', 'ingredientEvents', 'recipes', 'batches', 'cohorts', 'cohortChanges', 'eggs', 'settings'];

export const live = rows => rows.filter(row => !row.deleted);
export const record = fields => ({
  id: crypto.randomUUID(), createdAt: new Date().toISOString(), deleted: false, ...fields
});

function initialData() {
  const ingredients = t.starterIngredients
    .map((name, i) => record({name, unit: i === 6 ? 'l' : 'kg', density: i === 6 ? 0.92 : null, price: null,
      kind: i === 6 ? 'additive' : 'base', origin: 'bought', ownPrice: null}));
  const amounts = [17000, 13000, 10000, 5000, 3250, 1250, 1000];
  return {
    ingredients, ingredientEvents: [], batches: [], cohorts: [], cohortChanges: [], eggs: [],
    recipes: [record({name: t.starterRecipe, current: true, notes: '',
      items: ingredients.map(({id}, i) => ({ingredientId: id, amount: amounts[i]}))})],
    settings: [record({revision: 0, threshold: 30, defaultDaily: 3700, readyPrice: null, lastExport: null})]
  };
}

function open(version) {
  return new Promise((resolve, reject) => {
    const request = version ? indexedDB.open('kurnik', version) : indexedDB.open('kurnik');
    request.onupgradeneeded = event => {
      const db = request.result;
      // Nowa baza dostaje dane startowe. Starsza dostaje tylko brakujące magazyny (np. jajka od wersji 1.10), puste.
      const data = event.oldVersion === 0 ? initialData() : {};
      for (const name of stores) {
        if (db.objectStoreNames.contains(name)) continue;
        const store = db.createObjectStore(name, {keyPath: 'id'});
        for (const row of data[name] ?? []) store.add(row);
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => reject(request.error);
  });
}

export async function openDatabase() {
  // Najpierw bez numeru wersji: otwiera bazę także po wersji 1.5 od Codexa, która podniosła numer do 2.
  const db = await open();
  if (stores.every(name => db.objectStoreNames.contains(name))) return db;
  // Brakuje magazynu – podnosimy numer o 1. Istniejące dane zostają nietknięte.
  const version = db.version + 1;
  db.close();
  return open(version);
}

export function loadData(db) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, 'readonly');
    const data = {};
    for (const name of stores) {
      const request = tx.objectStore(name).getAll();
      request.onsuccess = () => { data[name] = request.result; };
    }
    tx.oncomplete = () => resolve(normalizeData(data));
    tx.onabort = () => reject(tx.error);
  });
}

export function saveData(db, previous, next) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, 'readwrite');
    const request = tx.objectStore('settings').getAll();
    let conflict = false;
    request.onsuccess = () => {
      const before = previous.settings[0];
      const current = request.result[0];
      if (current?.id !== before.id || current.revision !== before.revision) {
        conflict = true;
        tx.abort();
        return;
      }
      next.settings[0].revision = before.revision + 1;
      for (const name of stores) {
        const store = tx.objectStore(name);
        const old = new Map(previous[name].map(row => [row.id, row]));
        for (const row of next[name]) {
          if (JSON.stringify(old.get(row.id)) !== JSON.stringify(row)) store.put(row);
          old.delete(row.id);
        }
        for (const id of old.keys()) store.delete(id);
      }
    };
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(conflict ? Object.assign(new Error(t.otherWindow), {conflict:true}) : tx.error);
  });
}

export function refreshPrices(data) {
  const purchases = live(data.ingredientEvents).filter(row => row.type === 'purchase' && row.price)
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
  const prices = new Map();
  for (const row of purchases) {
    if (!prices.has(row.ingredientId)) prices.set(row.ingredientId, row.price);
  }
  for (const ingredient of data.ingredients) ingredient.price = prices.get(ingredient.id) ?? null;
}
