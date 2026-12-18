// Dane dla widżetów na ekranie głównym (Android). Czyste funkcje, bez DOM.
// Widżet nie widzi bazy aplikacji, więc po każdym zapisie dostaje gotowe teksty na dziś i kolejne dni.
// Kolejne dni liczone tak, jak policzyłaby je aplikacja tego dnia (zużycie mieszanki według stada),
// więc po północy widżet pokazuje aktualny zapas, nawet gdy aplikacja nie była otwierana.
import {addDays, dateOf, nowPoint} from './calc/index.js';
import {live} from './db.js';
import {derive} from './model.js';
import * as fmt from '../ui/format.js';
import {t} from '../ui/texts.js';

export const WIDGET_DAYS = 14;

// „62 kg” → liczba i jednostka osobno (2×2 pokazuje je w dwóch liniach).
const splitMass = text => {
  const at = text.lastIndexOf(' ');
  return at > 0 ? [text.slice(0, at), text.slice(at + 1)] : [text, ''];
};

export function widgetDay(data, date) {
  const derived = derive(data, date);
  const {active, mixed, openMass, runsOutAt} = derived;
  const entry = live(data.eggs ?? []).find(row => row.date === date);
  const eggs = entry ? fmt.number(entry.count) : '–';
  const eggsLabel = entry ? t.widget.eggsToday + ' ' + eggs : t.widget.noEggs;
  if (!active) {
    return {date, mix:'—', mixNum:'—', mixUnit:'', of:'', level:0, until:t.noMixInUse, untilShort:t.widget.noMix, days:'', low:false, eggs,
      label:'Kurnik. ' + t.noMixInUse + '. ' + eggsLabel + '.'};
  }
  const remaining = Math.max(0, mixed);
  const gone = mixed <= 0;
  const days = runsOutAt != null && Number.isFinite(runsOutAt) ? Math.max(0, runsOutAt - nowPoint(date)) : null;
  const end = days == null ? null : dateOf(runsOutAt);
  const mix = fmt.mass(remaining);
  const [mixNum, mixUnit] = splitMass(mix);
  const until = gone ? t.widget.mixNow : end ? t.widget.lastsUntil(fmt.shortDate(end, date)) : '';
  // 2×2: data liczbowa („do 27.12”), żeby zmieściła się w wąskiej kolumnie.
  const untilShort = gone ? t.widget.mixNow : end ? t.widget.until(fmt.listDate(end, date)) : '';
  const daysText = gone || days == null ? '' : days < .5 ? t.today : fmt.days(days);
  return {
    date, mix, mixNum, mixUnit, of:t.of(fmt.mass(openMass)), level:openMass ? Math.min(1, remaining / openMass) : 0,
    until, untilShort, days:daysText, low:gone || (days != null && days <= 3), eggs,
    label:['Kurnik', t.remainingMix + ' ' + mix + ' ' + t.of(fmt.mass(openMass)), until, eggsLabel].filter(Boolean).join('. ') + '.',
  };
}

export function widgetSnapshot(data, today) {
  return {v:1, days:Array.from({length:WIDGET_DAYS}, (_, i) => widgetDay(data, addDays(today, i)))};
}
