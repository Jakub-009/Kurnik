import {t} from './texts.js';

const locale = 'pl-PL';
const numberFormats = new Map();
const plural = new Intl.PluralRules(locale);
const dateFormats = {
  short: new Intl.DateTimeFormat(locale, {day:'2-digit', month:'2-digit', timeZone:'UTC'}),
  full: new Intl.DateTimeFormat(locale, {day:'2-digit', month:'2-digit', year:'numeric', timeZone:'UTC'}),
  heading: new Intl.DateTimeFormat(locale, {weekday:'long', month:'long', day:'numeric', timeZone:'UTC'}),
  month: new Intl.DateTimeFormat(locale, {month:'2-digit', year:'2-digit', timeZone:'UTC'}),
  monthName: new Intl.DateTimeFormat(locale, {month:'long', year:'numeric', timeZone:'UTC'}),
  day: new Intl.DateTimeFormat(locale, {day:'numeric', month:'long', timeZone:'UTC'}),
  dayYear: new Intl.DateTimeFormat(locale, {day:'numeric', month:'long', year:'numeric', timeZone:'UTC'}),
};
const moneyFormat = new Intl.NumberFormat(locale, {style:'currency', currency:'PLN', useGrouping:'always'});

export function number(value, digits = 0, minimum = 0) {
  const key = digits + ':' + minimum;
  if (!numberFormats.has(key)) numberFormats.set(key, new Intl.NumberFormat(locale, {
    maximumFractionDigits: digits, minimumFractionDigits: minimum, useGrouping: 'always'
  }));
  return numberFormats.get(key).format(value);
}

export function quantity(value, unit = 'kg', mixing = false) {
  const digits = mixing ? (Math.abs(value) < .01 ? 3 : 2) : Math.abs(value) < 10 ? 1 : 0;
  return number(value, digits, mixing && Math.abs(value) < 10 ? Math.min(digits, 2) : 0) + ' ' + unit;
}

// Do odważenia: od 5 kg co 100 g, od 1 kg co 50 g, poniżej co 10 g (małe dodatki waży się dokładniej).
export function mixingQuantity(value, unit = 'kg') {
  const step = value >= 5 ? 10 : value >= 1 ? 20 : value >= .05 ? 100 : 1000;
  const rounded = Math.round(value * step) / step;
  return number(rounded,3) + ' ' + unit;
}

export function stockQuantity(value, unit, signed = false) {
  const digits = number(Math.abs(value),3);
  const sign = digits === '0' ? '' : value < 0 ? '−' : signed ? '+' : '';
  return sign + digits + ' ' + unit;
}

export function editable(value, digits = 3) {
  return value == null ? '' : number(value, digits).replace(/\s/g, '');
}

export const mass = (grams, mixing = false) => quantity(grams / 1000, 'kg', mixing);
export const money = cents => moneyFormat.format(cents / 100);
export const percent = value => number(value * 100, 1) + '%';
export const headingDate = value => dateFormats.heading.format(new Date(value));
export const fullDate = value => dateFormats.full.format(new Date(value));
export const listDate = (value, today) => (value.slice(0, 4) === today.slice(0, 4)
  ? dateFormats.short : dateFormats.full).format(new Date(value));

// Data z nazwą miesiąca: „17 grudnia”.
// Rok tylko wtedy, gdy inny niż bieżący i data jest dalej niż 60 dni (np. „4 stycznia” w grudniu bez roku).
export const shortDate = (value, today) => (value.slice(0, 4) === today.slice(0, 4) ||
  Math.abs(Date.parse(value) - Date.parse(today)) <= 60 * 86400000 ? dateFormats.day : dateFormats.dayYear).format(new Date(value));

export function counted(value, forms) {
  const integer = Math.round(value);
  return number(integer) + ' ' + forms[plural.select(integer)];
}

export const days = value => counted(value, t.forms.days);
export const weeks = value => counted(value, t.forms.weeks);
export const monthsCount = value => counted(value, t.forms.monthsCount);
export const birds = value => counted(value, t.forms.birds);
export const hens = value => counted(value, t.forms.hens);
export const roosters = value => counted(value, t.forms.roosters);
export const batchCount = value => counted(value, t.forms.batches);
export const chicks = value => counted(value, t.forms.chicks);
export const eggs = value => counted(value, t.forms.eggs);
export const ingredientCount = value => counted(value, t.forms.ingredients);
export const portionCount = value => counted(value, t.forms.portions);

export function age({months, minimum}) {
  const years = Math.floor(months / 12);
  const yearLabel = years ? counted(years, t.forms.years) : '';
  const monthLabel = !years || months % 12 ? counted(months % 12, t.forms.monthsCount) : '';
  return (minimum ? t.atLeast + ' ' : '') + [yearLabel, monthLabel].filter(Boolean).join(' ');
}

// Masa receptury i inne dokładne masy: do 2 miejsc, bez zbędnych zer („49,5 kg”).
export const preciseMass = grams => number(grams / 1000, 2) + ' kg';
export const precise = (value, unit) => number(value, unit === 'l' ? 3 : 2) + ' ' + unit;
export const monthYear = value => dateFormats.month.format(new Date(value));

// Godzina w strefie telefonu: „7:41”.
const timeFormat = new Intl.DateTimeFormat(locale, {hour:'numeric', minute:'2-digit'});
export const time = date => timeFormat.format(date);
// Długość: „7 godz. 58 min”.
export function duration(minutes) {
  const total = Math.round(minutes);
  const hours = Math.floor(total / 60);
  return hours + ' godz.' + (total % 60 ? ' ' + (total % 60) + ' min' : '');
}
// Pierwsza litera wielka: „Czwartek, 10 grudnia”.
export const capital = text => text.charAt(0).toLocaleUpperCase(locale) + text.slice(1);

// „listopad 2026” z „2026-11”.
export const monthName = month => {
  const text = dateFormats.monthName.format(new Date(month + '-01'));
  return text.charAt(0).toLocaleUpperCase(locale) + text.slice(1);
};
