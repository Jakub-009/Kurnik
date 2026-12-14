// Plan przypomnień (tylko aplikacja na Androida). Czyste obliczenia – bez telefonu, łatwe do testów.
// Wynik: dni z listą spraw (najwyżej jedno powiadomienie dziennie o wybranej godzinie) i osobno dni do wpisania jajek.
// Plan układa się od nowa po każdym zapisie i otwarciu aplikacji, więc wystarczy patrzeć na obecną prognozę.
import {addDays, cohortStage, dateOf, daysBetween, HATCH_DAYS, HATCH_EARLY} from './calc/index.js';
import {live} from './db.js';
import * as fmt from '../ui/format.js';
import {t} from '../ui/texts.js';

export const notifyDefaults = {on:true, hour:8, mix:true, stock:true, hatch:true, backup:true, eggs:false, eggHour:19};

// Ustawienia z danych uzupełnione domyślnymi (stare dane i kopie ich nie mają).
export function notifyConfig(settings) {
  const saved = settings?.notify && typeof settings.notify === 'object' ? settings.notify : {};
  const config = {...notifyDefaults};
  for (const key of Object.keys(notifyDefaults)) {
    if (typeof saved[key] === typeof notifyDefaults[key]) config[key] = saved[key];
  }
  for (const key of ['hour', 'eggHour']) {
    if (!Number.isInteger(config[key]) || config[key] < 0 || config[key] > 23) config[key] = notifyDefaults[key];
  }
  return config;
}

const HORIZON = 60; // dni do przodu
const BACKUP_EVERY = 30;

// prio: mniejsze = ważniejsze. Najważniejsza sprawa daje tytuł powiadomienia i to, co otworzy dotknięcie;
// pozostałe sprawy tego dnia idą jako kolejne linie treści („tytuł. treść”).
export function reminderPlan(data, derived, today, config = notifyConfig(data.settings[0])) {
  const days = new Map();
  const last = addDays(today, HORIZON);
  const add = (date, message, prio, route) => {
    if (!date || date < today || date > last) return;
    if (!days.has(date)) days.set(date, []);
    const items = days.get(date);
    const line = message.title + '. ' + message.body;
    if (!items.some(item => item.line === line)) items.push({...message, line, prio, route});
  };

  if (config.mix && derived.active && derived.runsOutAt != null && Number.isFinite(derived.runsOutAt)) {
    const end = dateOf(derived.runsOutAt);
    add(addDays(end, -2), t.remindMixSoon(fmt.shortDate(end, today)), 2, 'feed');
    add(end, t.remindMixToday, 1, 'feed');
  }

  if (config.stock) {
    const threshold = derived.settings.threshold;
    for (const {ingredient, grams, outlook} of derived.stocks) {
      // Ujemny stan to błąd wpisu – na ekranie jest „sprawdź stan”, bez prognozy, więc i bez przypomnień.
      if (!outlook || grams < 0) continue;
      const route = 'ingredient/' + ingredient.id;
      // Dzień, w którym zapasu zostanie na „próg” dni – tylko gdy jeszcze nie minął (już niski widać na Starcie).
      if (outlook.days > threshold) add(addDays(outlook.date, -threshold), t.remindStockLow(ingredient.name, fmt.days(threshold)), 3, route);
      if (outlook.days >= 1) add(outlook.date, t.remindStockOut(ingredient.name), 3, route);
    }
  }

  if (config.hatch) {
    for (const cohort of live(data.cohorts)) {
      if (cohortStage(cohort) !== 'incubation') continue;
      const route = 'cohort/' + cohort.id;
      add(addDays(cohort.rearing.setDate, HATCH_EARLY - 1), t.remindHatchStart(cohort.name), 0, route);
      // Ten sam dzień co „21. dzień” na ekranie inkubacji.
      add(addDays(cohort.rearing.setDate, HATCH_DAYS), t.remindHatchDue(cohort.name), 0, route);
    }
  }

  const used = data.batches.length || data.cohorts.length || data.eggs.length;
  if (config.backup && used) {
    const settings = derived.settings;
    const base = settings.lastExport ?? settings.createdAt.slice(0, 10);
    const passed = Math.max(0, daysBetween(base, today));
    let step = Math.max(1, Math.floor(passed / BACKUP_EVERY));
    const message = t.remindBackup(settings.lastExport ? fmt.shortDate(settings.lastExport, today) : '');
    for (let found = 0; found < 2 && step < 100; step += 1) {
      const date = addDays(base, step * BACKUP_EVERY);
      if (date < today) continue;
      add(date, message, 6, 'settings/start');
      found += 1;
    }
  }

  const main = [...days.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, items]) => {
    const sorted = items.slice().sort((a, b) => a.prio - b.prio);
    const [top, ...rest] = sorted;
    return {date, title:top.title, body:[top.body, ...rest.map(item => item.line)].join('\n'),
      lines:sorted.map(item => item.line), route:top.route};
  });

  // Jajka: kolejne dni bez wpisu (dzisiejszy odpada, gdy już wpisany).
  const eggs = [];
  if (config.eggs) {
    const entered = new Set(live(data.eggs).map(row => row.date));
    for (let i = 0; i < 14; i += 1) {
      const date = addDays(today, i);
      if (!entered.has(date)) eggs.push(date);
    }
  }
  return {main, eggs};
}
