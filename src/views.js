import {addDays, defaultLayingWeeks, layingHens, morningLight, sunTimes, batchAdditives, batchBaseMass, batchOil, batchResult, cohortAge, cohortCounts, cohortEvents, cohortStage, dailyHistory,
  dateOf, dayNumber, daysBetween, eggMonths, flockEventKind, hatchRate, incubation, isAdditive, isOwn, weeksOld, lastBatchMass, mixtureCost, nowPoint, purchaseNeed,
  recipeComposition, roundPurchase, savings, scaleBatch} from './calc/index.js';
import {live} from './db.js';
import {batchStats, eggPeriod, find, isFinished, latestFirst, mergeCandidates, mergeBatches, showAmount, yearSummary} from './model.js';
import {badge, button, details, eggButton, eggGlyph, empty, figure, headLink, hero, html, line, link, listCard, side, sideCount, strip, textLink, tile} from '../ui/components.js';
import * as fmt from '../ui/format.js';
import {icon} from '../ui/icons.js';
import {t} from '../ui/texts.js';

// Zasady ekranów: etykieta, liczba, krótki podpis. Bez „około” – prognozę oznacza tylko „≈” na Starcie.

const symbol = {start:'home', feed:'sack', stock:'warehouse', flock:'hen'};

// 2.4: kolor modułu dla ekranów pobocznych i formularzy (zieleń mieszanki jest domyślna).
const toneOf = root => ({eggs:'egg', 'egg-form':'egg', cohort:'hen', 'cohort-form':'hen', change:'hen', 'rearing-form':'hen',
  hatch:'hen', 'feed-switch':'hen', transfer:'hen'})[root] ?? '';

// Partie w kolejce (zmieszane, ale jeszcze nieruszone): „w kolejce: 1 partia, 50 kg”.
function queuedText(openStatus) {
  const queued = openStatus.filter(row => row.queued);
  if (!queued.length) return '';
  return t.queuedLine(fmt.batchCount(queued.length), fmt.mass(queued.reduce((sum, row) => sum + batchBaseMass(row.batch), 0)));
}

export function frame(screen, route) {
  const {title, subtitle = '', parent, form = false, body, floating = '', edit = '', large = false} = screen;
  const root = route.split('/')[0];
  const main = !parent;
  const navigation = main ? `<nav class="navigation" aria-label="${t.mainNavigation}"><div class="tabs">${Object.entries(t.tabs)
    .map(([key, label]) => `<a href="#${key}"${root === key ? ' aria-current="page"' : ''}><span>${icon(symbol[key])}</span><span>${label}</span></a>`).join('')}</div></nav>` : '';
  const end = main ? `<a class="icon-button" aria-label="${t.settings}" href="#settings/${root}">${icon('settings')}</a>`
    : edit ? `<a class="icon-button" aria-label="${t.edit}" href="#${html(edit)}">${icon('edit')}</a>` : '';
  return `<header class="app-bar">${parent ? `<button class="icon-button" type="button" data-action="back"
    aria-label="${form ? t.close : t.back}">${icon(form ? 'close' : 'back')}</button>` : ''}
    <div class="app-bar-text${large ? ' app-bar-text--large' : ''}"><h1 tabindex="-1">${html(title)}</h1>${subtitle ? '<p class="eyebrow">' + html(subtitle) + '</p>' : ''}</div>
    ${end}</header>
    <main class="page ${main ? 'page--main' : ''} ${form ? 'page--form' : ''}${toneOf(root) ? ' tone-' + toneOf(root) : ''}" id="content">${body}</main>${floating}${navigation}`;
}

// Stan składnika zawsze dokładnie (do grama, bez zbędnych zer): 1,25 kg, 22,5 kg, 187 kg.
const quantity = (grams, ingredient, signed = false) =>
  fmt.stockQuantity(showAmount(grams, ingredient), ingredient.unit, signed);
const amount = (grams, ingredient) => quantity(grams, ingredient);
const signedAmount = (grams, ingredient) => quantity(grams, ingredient, true);
const zloty = cents => fmt.number(Math.round(cents / 100));
const perKg = cents => fmt.money(cents) + t.perKgSuffix;

function firstUnknown(stocks) {
  return stocks.find(row => !row.known)?.ingredient;
}

// „ + 2,2 l oleju” albo „ + dodatki”; pusto, gdy partia nie ma dodatków.
// „dodano 2,2 l oleju” albo „z dodatkami”; pusto, gdy partia nie ma dodatków.
function additivesText(batch) {
  const additives = batchAdditives(batch);
  if (!additives.length) return '';
  const oil = batchOil(batch) ?? additives[0];
  if (additives.length === 1 && /^olej/iu.test(oil.name) && oil.millilitres != null) return t.addedOil(fmt.number(oil.millilitres / 1000, 1) + ' l');
  return t.withAdditivesShort;
}

function additivesLabel(batch) {
  const additives = batchAdditives(batch);
  if (!additives.length) return '';
  const oil = batchOil(batch);
  if (additives.length === 1 && (oil || additives[0].unit === 'l')) {
    const item = oil ?? additives[0];
    if (/^olej/iu.test(item.name)) return t.withOil(fmt.number(item.millilitres / 1000, 1) + ' l');
  }
  return t.withAdditives;
}

const batchLabel = batch => fmt.mass(batchBaseMass(batch)) + additivesLabel(batch);
const feedingDay = (batch, today) => Math.floor(nowPoint(today) - dayNumber(batch.start)) + 1;
const batchRange = (batch, today) => fmt.listDate(batch.start, today) + ' – ' + fmt.listDate(addDays(batch.end, -1), today);

function runOut(ctx) {
  const {runsOutAt} = ctx.derived;
  if (runsOutAt == null || !Number.isFinite(runsOutAt)) return null;
  const days = Math.max(0, runsOutAt - nowPoint(ctx.today));
  return {days, date:dateOf(runsOutAt)};
}

// ───────────── Start ─────────────

// Ile da się zmieszać z magazynu według aktualnej receptury. Ograniczają tylko składniki liczone w proporcjach
// z wpisanym stanem; dodatki (np. olej) i składniki bez stanu są podawane osobno, bo bez nich też da się mieszać.
export function mixCapacity(ctx) {
  const {composition, batches, stocks} = ctx.derived;
  if (!composition) return null;
  const last = lastBatchMass(batches);
  const byId = new Map(stocks.map(row => [row.ingredient.id, row]));
  let max = Infinity, least = null;
  const unknown = [], none = [], low = [];
  for (const item of composition.items) {
    const entry = byId.get(item.ingredientId);
    if (!entry) continue;
    if (!entry.known) { unknown.push(item.name); continue; }
    const possible = Math.max(0, entry.grams) / item.share;
    if (possible < max) { max = possible; least = item.name; }
  }
  for (const item of composition.additives) {
    const entry = byId.get(item.ingredientId);
    if (!entry) continue;
    if (!entry.known) unknown.push(item.name);
    else if (entry.grams <= 0) none.push(item.name);
    else if (entry.grams < item.share * last) low.push(item.name);
  }
  return {last, max:Number.isFinite(max) ? Math.floor(max / 1000) * 1000 : null, least, unknown, none, low};
}

// Pasek tylko wtedy, gdy ze stanu nie wyjdzie partia jak ostatnia, brakuje dodatku albo nie wszystko jest wpisane.
function needsStrip(ctx) {
  const capacity = mixCapacity(ctx);
  if (!capacity) return '';
  const {last, max, least, unknown, none, low} = capacity;
  const extras = [none.length ? t.noneOf(none.join(', ')) : '', low.length ? t.tooLittleOf(low.join(', ')) : ''];
  if (max !== null && max < last) {
    const line = [t.leastOf(least), ...extras, unknown.length ? t.withoutStock(unknown.join(', ')) : ''].filter(Boolean).join(' · ');
    return strip({title:t.canMixUpTo(fmt.mass(max)), line, route:'stock', label:t.toStock});
  }
  if (none.length || low.length) return strip({title:t.additivesLow, line:extras.filter(Boolean).join(' · '), route:'stock', label:t.toStock});
  if (unknown.length) {
    const first = ctx.derived.stocks.find(row => !row.known && unknown.includes(row.ingredient.name));
    return strip({title:t.stocksUnknown, line:unknown.join(', '), route:'movement/correction/' + first.ingredient.id,
      label:t.enterShort, tone:'info'});
  }
  return '';
}

// Karta główna Startu: kiedy następne mieszanie, ile zostało, do kiedy starczy.
function nextMixHero(ctx) {
  const {active, openStatus, mixed, openMass} = ctx.derived;
  const today = ctx.today;
  const mixButton = `<div class="hero-action">${link(t.mix, 'mix', 'filled', 'plus')}</div>`;
  if (!active) return hero({label:t.nextMix, value:figure(t.now), caption:t.noMixInUse, after:mixButton, silo:true, bar:[0, 1], tone:'mix'});
  // Zostało = wszystkie niezakończone partie razem (ta w użyciu i te w kolejce), tak samo jak „wystarczy do”.
  const base = openMass;
  const remaining = Math.max(0, mixed);
  const end = runOut(ctx);
  const gone = mixed <= 0;
  const value = gone ? figure(t.now) : !end ? '—' : end.days < .5 ? figure(t.today) : '<span class="approx">≈</span>' + figure(fmt.days(end.days));
  const sides = [end && !gone ? side(t.lastsUntil, fmt.shortDate(end.date, today)) : '', side(t.left, fmt.mass(remaining), t.of(fmt.mass(base)))].filter(Boolean);
  const daily = ctx.derived.model.daily > 0 ? t.kgPerDay(fmt.number(ctx.derived.model.daily / 1000, 1)) : '';
  const caption = [gone ? t.mixGone : '', daily, queuedText(openStatus)].filter(Boolean).join(' · ');
  const soon = gone || (end && end.days <= 3);
  return hero({label:t.nextMix, value, sides, bar:[remaining, base], caption, low:soon, route:'feed', after:soon ? mixButton : '',
    silo:true, tone:'mix'});
}

function flockParts(counts) {
  return [counts.hens ? fmt.hens(counts.hens) : '', counts.roosters ? fmt.roosters(counts.roosters) : '',
    counts.young ? fmt.chicks(counts.young) : ''].filter(Boolean);
}

// Kafelki Startu to szybki podgląd: tylko nazwa i liczba, bez podpisów (szczegóły są w modułach). Równa wysokość.
function flockTile(ctx) {
  const {flock, cohorts} = ctx.derived;
  if (!cohorts.length) return tile({label:t.birdsTile, value:'—', caption:t.addBirdsShort, route:'cohort-form', icon:'hen', tone:'hen'});
  return tile({label:t.birdsTile, value:figure(fmt.birds(flock.total)), caption:flockParts(flock).join(' · '), route:'flock', icon:'hen', tone:'hen'});
}

// „36 szt. × 106 g”, a bez stada samo źródło liczby.
function useBasis(model) {
  return [model.perBird != null ? t.basisShort(fmt.birds(model.birds), fmt.number(model.perBird, 0)) : '',
    model.fromHistory ? '' : t.fromSettingsShort].filter(Boolean).join(' · ');
}


function costTile(ctx) {
  const {model, current, composition} = ctx.derived;
  if (!current || !composition || !(model.daily > 0)) return '';
  const cost = mixtureCost([...composition.items, ...composition.additives]);
  if (cost.kind !== 'full') return '';
  // Szacunek: obecne zużycie × cena aktualnej receptury. Składniki bez ceny są opisane w recepturze.
  return tile({label:t.monthCost, value:figure(zloty(model.daily / 1000 * cost.perKg * 30), 'zł'), route:'recipe/' + current.id, icon:'coins'});
}

// Inkubacja i pisklęta jako kafelki. „Inkubacja 2026” zostaje bez powtórzenia słowa.
const stageLabel = (word, name) => name.toLowerCase().startsWith(word.toLowerCase()) ? name : word + ': ' + name;

function hatchValue(state) {
  const late = state.day > 22;
  return {late, value:late ? figure(t.hatchLate) : state.early ? figure(t.hatching) : figure(fmt.days(state.left))};
}

function rearingTile(cohort, ctx) {
  const route = 'cohort/' + cohort.id;
  if (cohortStage(cohort) === 'incubation') {
    const state = incubation(cohort, ctx.today);
    const {late, value} = hatchValue(state);
    const caption = [late || state.early ? '' : t.toHatch, t.incubationDayShort(fmt.number(state.day)), fmt.eggs(state.eggsLeft)]
      .filter(Boolean).join(' · ');
    return tile({label:stageLabel(t.incubation, cohort.name), value, caption, route, low:late, icon:'egg', tone:'hen'});
  }
  const count = cohortCounts(cohort, ctx.data.cohortChanges, ctx.today).young;
  const caption = [fmt.weeks(weeksOld(cohort, ctx.today)),
    cohort.rearing.feedFrom ? t.feedOwnShort : t.feedBoughtShort].join(' · ');
  return tile({label:stageLabel(t.chicks, cohort.name), value:figure(fmt.birds(count)), caption, route, icon:'hen', tone:'hen'});
}

// Składniki, którym zostało mniej dni niż próg z Ustawień (najwyżej trzy). Gdy żadnego – karty nie ma.
function suppliesCard(ctx) {
  const {stocks, settings} = ctx.derived;
  const rows = stocks.filter(row => row.outlook && row.grams >= 0 && row.outlook.days < settings.threshold).slice(0, 3);
  if (!rows.length) return '';
  return `<section class="list supplies"><h2 class="list-title">${t.supplies}</h2>${rows.map(({ingredient, outlook}) =>
    `<a class="supply-row supply-row--low" href="#ingredient/${html(ingredient.id)}">
      <span class="grow">${html(ingredient.name)}</span><strong>${icon('warn')}${html(fmt.days(outlook.days))}</strong></a>`).join('')}</section>`;
}

// Komunikaty aplikacji na Androida: nowa wersja, nieudana kopia automatyczna.
function nativeNotices(ctx) {
  const tools = ctx.native;
  if (!tools?.isNative()) return '';
  const notices = [];
  const update = tools.updateInfo();
  if (update) notices.push(`<aside class="strip strip--info"><span class="grow"><strong>${html(t.updateTitle(update.version))}</strong>
    <span>${html(t.updateLine)}</span></span><a class="strip-link" href="${html(update.url)}">${html(t.updateGet)}</a></aside>`);
  const auto = tools.state().autoBackup;
  if (auto && !auto.ok) notices.push(strip({title:t.autoBackupFailed, line:t.autoBackupFailedLine, route:'settings/start', label:t.settings}));
  return notices.join('');
}

// Nagłówek Startu: wschód i zachód słońca w miejscu z Ustawień, długość dnia i godziny doświetlania do docelowej długości.
export function sunLines(settings, today) {
  const sun = settings.sun;
  if (!sun?.on) return '';
  const times = sunTimes(today, sun.lat, sun.lon);
  if (!times) return '';
  return `<div class="sun"><p class="sun-times"><span>${icon('sunrise')}${html(t.sunrise)} <b>${html(fmt.time(times.sunrise))}</b></span>
    <span>${icon('sunset')}${html(t.sunset)} <b>${html(fmt.time(times.sunset))}</b></span></p>
    <p>${html(t.dayLength)} <b>${html(fmt.duration(times.dayMinutes))}</b></p></div>`;
}

// Kafelek doświetlania w części Jajka: godziny lampy rano do docelowej długości dnia (Ustawienia → Słońce i doświetlanie).
function lightTile(ctx, from) {
  const sun = ctx.derived.settings.sun;
  if (!sun?.on || !sun.hint) return '';
  const times = sunTimes(ctx.today, sun.lat, sun.lon);
  if (!times) return '';
  const light = morningLight(times, sun.target);
  const target = fmt.number(sun.target, 1);
  const route = 'settings/' + from;
  if (!light) return tile({label:t.lightTile, value:figure(t.lightNotNeeded), caption:t.lightLongDay(fmt.duration(times.dayMinutes)), route, icon:'bulb', tone:'egg'});
  return tile({label:t.lightTile, icon:'bulb', tone:'egg', value:figure(fmt.time(light.from) + '–' + fmt.time(light.to)),
    caption:t.lightFor(target), route});
}

export function start(ctx) {
  const {derived, today} = ctx;
  const {settings} = derived;
  const last = settings.lastExport;
  const due = daysBetween(last ?? settings.createdAt.slice(0, 10), today) > 30;
  const year = today.slice(0, 4);
  const used = derived.batches.length || derived.eggs.length;
  const tiles = [flockTile(ctx), ...derived.rearing.map(cohort => rearingTile(cohort, ctx)), costTile(ctx),
    used ? tile({label:t.summaryTile, value:html(year), caption:t.summaryLine, route:'year', icon:'chart'}) : ''].filter(Boolean);
  return {title:fmt.capital(fmt.headingDate(today)), large:true, body:`<div class="stack">
    ${sunLines(settings, today)}
    ${nativeNotices(ctx)}
    ${nextMixHero(ctx)}${eggCard(ctx, 'start')}${needsStrip(ctx)}
    <div class="tiles">${tiles.join('')}</div>
    ${suppliesCard(ctx)}
    ${due ? strip({title:t.backupShort, line:last ? t.backupDue : t.backupNever, action:'backup', label:t.makeBackup, tone:'info'}) : ''}</div>`,
    action(action) { if (action === 'backup') return ctx.exportBackup(true); }};
}

// ───────────── Mieszanka ─────────────

function activeHero(ctx) {
  const {active, openStatus, mixed, openMass} = ctx.derived;
  const today = ctx.today;
  const mixButton = link(t.mix, 'mix', 'filled', 'plus');
  if (!active) return hero({label:t.remainingMix, value:'—', caption:t.noMixInUse, after:`<div class="hero-buttons">${mixButton}</div>`,
    silo:true, bar:[0, 1], tone:'mix'});
  const {batch} = active;
  // Liczba i pasek: wszystkie niezakończone partie razem. Daty i dzień karmienia: partia, z której kury jedzą teraz.
  const base = openMass;
  const remaining = Math.max(0, mixed);
  const end = runOut(ctx);
  const gone = mixed <= 0;
  const sides = [end && !gone ? side(t.lastsUntil, fmt.shortDate(end.date, today)) : '', side('', fmt.number(feedingDay(batch, today)) + '.', t.feedingDayWord)]
    .filter(Boolean);
  // Etykieta mówi, czym jest liczba; receptura i data partii są w podpisie.
  const caption = [t.recipeIs(batch.recipeName), t.batchPrepared(fmt.listDate(batch.date, today)), gone ? t.mixGone : '',
    queuedText(openStatus)].filter(Boolean).join(' · ');
  return hero({label:t.remainingMix, value:figure(fmt.mass(remaining)) + '<span class="of">' + html(t.of(fmt.mass(base))) + '</span>',
    sides, bar:[remaining, base], caption, low:gone, route:'batch/' + batch.id, silo:true, tone:'mix',
    after:`<div class="hero-buttons">${mixButton}${link(t.finishBatch, 'finish/' + batch.id, 'tonal')}</div>
      <div class="hero-buttons">${link(t.checkBatch, 'check/' + batch.id, 'text', 'edit')}</div>`});
}

function usageChart(ctx) {
  const rows = dailyHistory(ctx.derived.batches, addDays(ctx.today, 1));
  if (rows.length < 3) return '';
  const max = Math.max(...rows.map(row => row.daily)) || 1;
  const bars = rows.map((row, i) => {
    const kg = fmt.number(row.daily / 1000, 1);
    return `<div class="bar-col" title="${html(fmt.monthYear(row.end) + ': ' + t.kgPerDay(kg))}"><span>${kg}</span>
      <i class="${i === rows.length - 1 ? 'last' : ''}" style="height:${Math.max(4, 64 * row.daily / max).toFixed(0)}px"></i>
      <small>${fmt.monthYear(row.end)}</small></div>`;
  }).join('');
  return `<section class="card chart-card"><h2 class="list-title">${t.chartTitle}</h2>
    <div class="bars" role="img" aria-label="${t.chartLabel}">${bars}</div></section>`;
}

function recipeRows(ctx) {
  const {recipes, ingredients} = ctx.derived;
  if (!recipes.length) return empty(t.noRecipes);
  return recipes.map(recipe => {
    const composition = recipeComposition(recipe, ingredients);
    const cost = mixtureCost([...composition.items, ...composition.additives]);
    const sub = [fmt.ingredientCount(recipe.items.length), cost.kind === 'full' ? perKg(cost.perKg) : ''].filter(Boolean).join(' · ');
    return line({title:recipe.name, sub:html(sub), route:'recipe/' + recipe.id, icon:'recipe', tone:recipe.current ? 'mix' : 'neutral',
      after:recipe.current ? '<span class="tag">' + t.currentShort + '</span>' : ''});
  }).join('');
}

function batchRows(ctx) {
  const {batches, openStatus} = ctx.derived;
  const queued = new Set(openStatus.filter(row => row.queued).map(row => row.batch.id));
  const today = ctx.today;
  if (!batches.length) return '<div class="r-row"><small>' + html(t.noBatches) + '</small></div>';
  return batches.map(batch => {
    const finished = isFinished(batch, today);
    const planned = batch.start > today;
    let title, sub, tag = '', inUse = false;
    if (finished) {
      const result = batchResult(batch);
      title = batchRange(batch, today);
      sub = [batch.recipeName, fmt.days(result.days), result.daily != null ? t.kgPerDay(fmt.number(result.daily / 1000, 1)) : ''];
    } else {
      title = t.fromDate(fmt.listDate(batch.start, today));
      const waiting = queued.has(batch.id);
      tag = planned ? t.statusPlannedShort : waiting ? t.statusQueuedShort : t.statusOpenShort;
      inUse = !planned && !waiting;
      sub = [batch.recipeName, planned || waiting ? '' : t.feedingDayN(fmt.number(feedingDay(batch, today))),
        batch.portions > 1 ? t.portionsShort(fmt.portionCount(batch.portions)) : ''];
    }
    return line({title, tag, sub:html(sub.filter(Boolean).join(' · ')), value:html(fmt.mass(batchBaseMass(batch))), route:'batch/' + batch.id,
      icon:'sack', tone:finished ? 'neutral' : 'mix', solid:inUse});
  }).join('');
}

export function feed(ctx) {
  const {model} = ctx.derived;
  const lasts = model.daily > 0 ? figure(fmt.days(100000 / model.daily)) : '—';
  return {title:t.feed, body:`<div class="stack">
    ${activeHero(ctx)}
    <div class="tiles">
      ${tile({label:t.lasts100, icon:'calendar', value:lasts, caption:model.fromHistory ? t.atCurrentUse : t.fromSettingsShort})}
      ${tile({label:t.dailyTile, icon:'sack', value:figure(fmt.number(model.daily / 1000, 1), 'kg'), caption:useBasis(model)})}
    </div>
    ${usageChart(ctx)}
    ${listCard(t.recipes, recipeRows(ctx), headLink(t.newFemale, 'recipe-form'))}
    ${listCard(t.batches, batchRows(ctx))}
    </div>`};
}

// Kafelki kosztu: partia albo receptura (na 100 kg).
const freeNote = names => names.length ? ' · ' + t.freeOf(names.join(', ')) : '';

function costTiles(cost, settings, {batch = false, consumed = 0, free = []} = {}) {
  if (cost.kind === 'none') return '';
  if (cost.kind === 'partial') return strip({title:t.cost, line:t.costPartial, tone:'info'});
  const tiles = [];
  const ready = settings.readyPrice;
  if (batch) tiles.push(tile({label:t.costBatch, icon:'coins', value:figure(zloty(cost.cents), 'zł'), caption:perKg(cost.perKg) + freeNote(free)}));
  else tiles.push(tile({label:t.cost100, icon:'coins', value:figure(zloty(cost.perKg * 100), 'zł'), caption:perKg(cost.perKg) + freeNote(free)}));
  if (ready !== null) {
    const mass = batch ? consumed : 100000;
    if (mass > 0) {
      const difference = savings(mass, ready, cost.perKg);
      tiles.push(tile({label:batch ? (difference >= 0 ? t.cheaperBy : t.dearerBy) : (difference >= 0 ? t.cheaper100 : t.dearer100),
        value:figure(zloty(Math.abs(difference)), 'zł'), caption:t.readyAt(perKg(ready))}));
    }
  }
  return '<div class="tiles">' + tiles.join('') + '</div>';
}

export function recipeView(ctx, id) {
  const recipe = find(ctx.data, 'recipes', id);
  if (!recipe) return missing('feed');
  const composition = recipeComposition(recipe, ctx.derived.ingredients);
  const byId = new Map([...composition.items, ...composition.additives].map(item => [item.ingredientId, item]));
  const rows = recipe.items.map(({ingredientId}) => {
    const item = byId.get(ingredientId);
    const per100 = fmt.precise(item.amount / 1000 * 100000 / composition.mass, item.unit);
    return line({title:item.name, strong:false, sub:html(item.additive ? t.additiveShort : fmt.percent(item.share)), value:html(per100)});
  }).join('');
  const cost = mixtureCost([...composition.items, ...composition.additives]);
  const extra = [recipe.items.length > 1 ? textLink(t.reorder, 'recipe-order/' + id) : '',
    recipe.current ? '' : button(t.setCurrent, 'current', 'text', 'check')].filter(Boolean).join('');
  return {title:recipe.name, parent:'feed', edit:'recipe-form/' + id, body:`<div class="stack">
    ${hero({media:icon('recipe'), tone:recipe.current ? 'mix' : 'neutral', label:recipe.current ? t.recipe + ' · ' + t.currentShort : t.recipe, value:figure(fmt.ingredientCount(recipe.items.length)),
      sides:cost.kind === 'full' ? [side('', perKg(cost.perKg))] : [], after:`<div class="hero-action">${link(t.mix, 'mix/' + id, 'filled', 'plus')}</div>`})}
    ${recipe.notes ? '<section class="card"><p class="notes">' + html(recipe.notes) + '</p></section>' : ''}
    ${listCard(t.composition100, rows)}
    ${costTiles(cost, ctx.derived.settings, {free:[...composition.items, ...composition.additives].filter(item => item.free).map(item => item.name)})}
    ${extra ? '<div class="actions">' + extra + '</div>' : ''}</div>`,
    action: action => { if (action === 'current') return ctx.commit(data => ctx.setCurrent(data, id)); }};
}

export function batchView(ctx, id, fromEventId) {
  const batch = find(ctx.data, 'batches', id);
  if (!batch) return missing('feed');
  const today = ctx.today;
  const event = fromEventId && find(ctx.data, 'ingredientEvents', fromEventId);
  const parent = event && event.batchId === id ? 'movement-detail/' + event.id : fromEventId === 'start' ? 'start' : 'feed';
  const result = batchStats(batch, ctx.data, ctx.derived, today);
  const planned = batch.start > today;
  const waiting = Boolean(ctx.derived.openStatus.find(row => row.batch.id === id)?.queued);
  const mergeWith = mergeCandidates(ctx.data, batch, today);
  const base = batchBaseMass(batch);
  let label, value, sides, bar = null;
  if (result.finished) {
    label = t.statusFinished + ' · ' + batchRange(batch, today);
    value = figure(fmt.days(result.days));
    sides = [side('', fmt.mass(base)), additivesText(batch) ? '<span>' + html(additivesText(batch)) + '</span>' : ''];
  } else {
    const left = Math.max(0, result.remaining ?? base);
    label = (planned ? t.statusPlanned : waiting ? t.statusQueued : t.statusOpen) + ' · ' + t.fromDate(fmt.listDate(batch.start, today));
    value = figure(fmt.mass(left)) + '<span class="of">' + html(t.of(fmt.mass(base))) + '</span>';
    sides = planned || waiting ? [] : [side('', fmt.number(feedingDay(batch, today)) + '.', t.feedingDayWord)];
    bar = [left, base];
  }
  const leftover = result.finished && result.remaining > 0 ? t.leftoverShort(fmt.mass(result.remaining)) : '';
  const check = !result.finished && batch.check && batch.check.date <= today
    ? t.checkedShort(fmt.listDate(batch.check.date, today), fmt.mass(batch.check.remaining)) : '';
  const caption = [t.mixedShort(fmt.listDate(batch.date, today)), batch.portions > 1 ? t.portionsShort(fmt.portionCount(batch.portions)) : '',
    result.finished ? '' : additivesText(batch), leftover, check].filter(Boolean).join(' · ');
  const merge = mergeWith.map(row => button(t.mergeWith(fmt.listDate(row.date, today), fmt.mass(batchBaseMass(row))), 'merge:' + row.id, 'tonal')).join('');
  const tiles = result.daily != null ? tile({label:t.dailyTile, icon:'sack', value:figure(fmt.number(result.daily / 1000, 1), 'kg'),
    caption:result.birds > 0 ? t.perBirdShort(fmt.number(result.daily / result.birds, 0)) : ''}) : '';
  const items = batch.items.map(item => {
    const extra = item.additive || item.oil;
    const shown = item.millilitres != null ? fmt.stockQuantity(item.millilitres / 1000, 'l')
      : fmt.stockQuantity(showAmount(item.grams, item), item.unit);
    return line({title:item.name, strong:false, sub:extra ? html(t.additiveShort) : '', value:html(shown)});
  }).join('');
  return {title:t.batch, subtitle:batch.recipeName, parent, edit:'batch-form/' + id, body:`<div class="stack">
    ${hero({label, value, sides:sides.filter(Boolean), bar, caption, silo:Boolean(bar), media:bar ? '' : icon('sack'),
      tone:result.finished ? 'neutral' : 'mix'})}
    ${tiles ? '<div class="tiles">' + tiles + '</div>' : ''}
    ${costTiles(result.cost, ctx.derived.settings, {batch:true, consumed:result.consumed, free:result.freeItems})}
    ${listCard(t.batchContent, items)}
    <div class="actions">${!result.finished && !planned && !waiting ? link(t.checkBatch, 'check/' + id + '/batch', 'tonal') : ''}
      ${link(result.finished ? t.changeFinish : t.finishBatch, 'finish/' + id + '/batch', 'tonal')}</div>
    ${merge ? '<section class="card stack tight"><p class="muted">' + html(t.mergeHelp) + '</p><div class="actions">' + merge + '</div></section>' : ''}
    </div>`,
    async action(action) {
      if (!action.startsWith('merge:')) return;
      const other = find(ctx.data, 'batches', action.slice(6));
      if (!other) return;
      const total = fmt.mass(batchBaseMass(batch) + batchBaseMass(other));
      if (!await ctx.confirm(t.mergeTitle, t.mergeText(total), t.mergeYes)) return;
      await ctx.commit(data => { mergeBatches(data, id, other.id); }, 'feed', t.merged);
    }};
}

// ───────────── Magazyn ─────────────

const HORIZON = 90; // pełny pasek = zapas na 3 miesiące i więcej

function stockLine(ctx, {ingredient, grams, known, outlook}) {
  const {settings} = ctx.derived;
  const low = (known && grams < 0) || (outlook && outlook.days < settings.threshold);
  const notes = [];
  // Ujemny stan: liczba jest pewnie źle wpisana, więc bez prognozy – tylko „sprawdź stan”.
  if (outlook && grams >= 0) notes.push(`${low ? icon('warn') : ''}<em>${html(fmt.days(outlook.days))}</em> · ${html(t.lastsUntil + ' ' + fmt.shortDate(outlook.date, ctx.today))}`);
  if (!known) notes.push(html(t.enterStockShort));
  else if (grams < 0) notes.push(html(t.checkStockShort));
  else if (!outlook) notes.push(html(t.outsideRecipe));
  if (isAdditive(ingredient)) notes.push(html(t.additiveShort));
  return `<a class="s-row${low ? ' s-row--low' : ''}" href="#ingredient/${html(ingredient.id)}">
    ${badge(low ? 'warn' : 'package', low ? 'low' : 'neutral')}<span class="s-body"><span class="s-top"><b class="grow">${html(ingredient.name)}</b>
      <span class="s-val">${known ? html(amount(grams, ingredient)) : '—'}</span>${icon('next')}</span>
    <small>${notes.join(' · ')}</small>
    ${outlook && grams >= 0 ? `<progress class="s-bar" aria-hidden="true" value="${Math.min(outlook.days, HORIZON)}" max="${HORIZON}"></progress>` : ''}</span></a>`;
}

export function warehouse(ctx) {
  const {stocks} = ctx.derived;
  const first = firstUnknown(stocks);
  const none = stocks.length && !stocks.some(row => row.known);
  return {title:t.stock, body:`<div class="stack">
    ${none && first ? strip({title:t.enterStocks, line:t.enterStocksLine, route:'movement/correction/' + first.id, label:t.enterShort, tone:'info'}) : ''}
    ${listCard(t.stockList, stocks.length ? stocks.map(item => stockLine(ctx, item)).join('')
      : '<div class="r-row"><small>' + html(t.noIngredients) + '</small></div>', headLink(t.newMale, 'ingredient-form'))}
    ${stocks.length ? '<div>' + textLink(t.addToStockShort, 'movement/add', 'plus') + '</div>' : ''}</div>`};
}

const formatRate = (price, ingredient) => fmt.money(price.cents * 1000 / price.grams) + t.perKgSuffix +
  (ingredient.unit === 'l' ? ' · ' + fmt.money(price.cents * 1000 * ingredient.density / price.grams) + t.perLitreSuffix : '');

// Ile potrzeba na 2 i 3 miesiące ponad obecny stan. Gdy obecny stan wystarczy na 3 miesiące – jedna linijka zamiast kafelków.
function needTiles(ctx, {ingredient, grams, rate}) {
  const {daily, mixed} = ctx.derived;
  const needs = [2, 3].map(months => ({months,
    need:roundPurchase(purchaseNeed(grams, rate, daily, mixed, months * 30), ingredient.unit, ingredient.density)}));
  if (needs.every(row => !(row.need > 0))) return '<p class="muted center">' + html(t.needFor(fmt.monthsCount(3)) + ': ' + t.stockEnough) + '</p>';
  return '<div class="tiles">' + needs.map(({months, need}) => tile({label:t.needFor(fmt.monthsCount(months)),
    value:need > 0 ? figure(fmt.quantity(need, ingredient.unit)) : '—', caption:need > 0 ? t.overStock : t.stockEnough})).join('') + '</div>';
}

export function ingredientView(ctx, id) {
  const item = ctx.derived.stocks.find(entry => entry.ingredient.id === id);
  if (!item) return missing('stock');
  const {ingredient, grams, known, rate, outlook} = item;
  const low = (known && grams < 0) || (outlook && outlook.days < ctx.derived.settings.threshold);
  const events = live(ctx.data.ingredientEvents).filter(row => row.ingredientId === id).sort(latestFirst);
  const caption = [!known ? t.enterStockShort : grams < 0 ? t.checkStockShort : '',
    rate != null ? t.inEvery100(fmt.precise(showAmount(rate * 100000, ingredient), ingredient.unit)) : t.outsideRecipe,
    isAdditive(ingredient) ? t.additiveShort : '',
    isOwn(ingredient) ? (ingredient.ownPrice ? t.ownWorth(formatRate(ingredient.ownPrice, ingredient)) : t.ownFree)
      : ingredient.price ? t.lastPriceShort(formatRate(ingredient.price, ingredient)) : ''].filter(Boolean).join(' · ');
  const forecast = outlook && grams >= 0;
  const sides = forecast ? [side('', fmt.days(outlook.days)), side(t.lastsUntil, fmt.shortDate(outlook.date, ctx.today))] : [];
  const history = events.map(event => {
    const batch = event.batchId && find(ctx.data, 'batches', event.batchId);
    const price = event.price && event.priceMode !== 'total' ? fmt.money(event.price.cents * 1000 / event.price.grams) + t.perKgSuffix : '';
    const sub = [fmt.listDate(event.date, ctx.today), batch ? batch.recipeName : price, event.type === 'batch' ? '' : event.notes]
      .filter(Boolean).join(' · ');
    return line({title:t.movementNames[event.type], strong:false, sub:html(sub), value:html(signedAmount(event.grams, ingredient)),
      plus:event.grams > 0, route:'movement-detail/' + event.id,
      icon:event.type === 'batch' ? 'sack' : event.type === 'correction' ? 'edit' : event.grams > 0 ? 'plus' : 'minus',
      tone:event.type === 'batch' ? 'mix' : 'neutral'});
  }).join('');
  return {title:ingredient.name, parent:'stock', edit:'ingredient-form/' + id, body:`<div class="stack">
    ${hero({label:t.stockLabel, value:known ? figure(amount(grams, ingredient)) : '—', sides, low,
      bar:forecast ? [Math.min(outlook.days, HORIZON), HORIZON] : null, caption, media:icon(low ? 'warn' : 'package'), tone:low ? 'low' : 'neutral'})}
    <div class="chip-row">${known ? link(t.add, 'movement/add/' + id, 'tonal', 'plus') + link(t.correctionShort, 'movement/correction/' + id, 'chip') +
      link(t.withdrawalShort, 'movement/withdrawal/' + id, 'chip') : link(t.enterState, 'movement/correction/' + id, 'tonal', 'plus')}</div>
    ${forecast ? needTiles(ctx, item) : ''}
    ${listCard(t.history, history || '<div class="r-row"><small>' + html(t.noHistory) + '</small></div>')}</div>`};
}

export function movementDetail(ctx, id) {
  const event = find(ctx.data, 'ingredientEvents', id);
  if (!event) return missing('stock');
  const ingredient = find(ctx.data, 'ingredients', event.ingredientId);
  if (!ingredient) return missing('stock');
  const parent = 'ingredient/' + ingredient.id;
  const batch = event.batchId && find(ctx.data, 'batches', event.batchId);
  const info = [[t.date, fmt.fullDate(event.date)]];
  if (event.type === 'correction' && event.measured != null) info.push([t.stockAfter, quantity(event.measured, ingredient)]);
  if (event.price) {
    info.push([t.purchaseCost, fmt.money(event.price.cents * event.grams / event.price.grams)]);
    if (event.priceMode !== 'total') {
      const perLitre = event.priceMode === 'per-litre';
      const unitMass = perLitre ? Math.round(ingredient.density * 1000) : 1000;
      info.push([t.unitPrice, fmt.money(event.price.cents * unitMass / event.price.grams) + (perLitre ? t.perLitreSuffix : t.perKgSuffix)]);
    }
  }
  if (batch) info.push([t.batch, html(batch.recipeName) + ' · ' + html(batchLabel(batch))]);
  const action = batch ? link(t.showBatch, 'batch/' + batch.id + '/' + id, 'tonal') : '';
  const edit = !batch && event.type !== 'batch' ? 'movement/' + event.type + '/' + ingredient.id + '/' + id : '';
  return {title:t.movementNames[event.type], subtitle:ingredient.name, parent, edit, body:`<div class="stack">
    <section class="card stack tight"><p class="display">${quantity(event.grams, ingredient, true)}</p>${details(info)}
    ${event.notes ? '<p class="notes">' + html(event.notes) + '</p>' : ''}</section>
    ${action ? '<div class="actions">' + action + '</div>' : ''}</div>`};
}

// ───────────── Kury ─────────────

const hensRoosters = counts => {
  const parts = [counts.hens ? fmt.hens(counts.hens) : '', counts.roosters ? fmt.roosters(counts.roosters) : ''].filter(Boolean);
  return parts.length ? parts.join(' · ') : fmt.birds(0);
};

// Podpis rocznika: podział tylko w mieszanych, „koguty” gdy same koguty; potem wiek i oznaczenie.
function cohortSub(cohort, counts, today) {
  const split = counts.hens && counts.roosters ? hensRoosters(counts) : counts.roosters ? t.roosters.toLowerCase() : '';
  return [split, fmt.age(cohortAge(cohort, today)), cohort.mark].filter(Boolean).join(' · ');
}

// Zakładka Kurnik: dwie części – Kury i Jajka – obok siebie, obie gotowe od razu. Przesuwa się palcem albo przełącznikiem;
// adres zmienia się bez nowego kroku w historii, więc „wstecz” dalej wraca na Start.
const coopRoutes = ['flock', 'flock/eggs'];

export function coopView(ctx, part) {
  let index = part === 'eggs' ? 1 : 0;
  let pages, frame = 0, observer;
  // Wysokość przewijania = wysokość widocznej części (krótsze Kury nie mają pustego miejsca na wysokość Jajek).
  const fit = () => {
    const page = pages?.children[index];
    if (page) pages.style.height = page.offsetHeight + 'px';
  };
  const select = next => {
    if (next === index && ctx.route() === coopRoutes[next]) return;
    index = next;
    fit();
    for (const [i, tab] of document.querySelectorAll('.segment-tabs [role="tab"]').entries()) tab.setAttribute('aria-selected', String(i === index));
    for (const [i, page] of pages.querySelectorAll('.coop-page').entries()) page.inert = i !== index;
    ctx.setRoute(coopRoutes[index]);
  };
  const onScroll = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => select(Math.round(pages.scrollLeft / Math.max(1, pages.clientWidth))));
  };
  const tabs = ['hens', 'eggs'].map((key, i) =>
    `<button type="button" role="tab" aria-selected="${i === index}" data-action="part:${i}">${html(t[key])}</button>`).join('');
  return {title:t.coop, body:`<div class="stack">
    <div class="segment-tabs" role="tablist">${tabs}</div>
    <div class="coop-pages" id="coop-pages">
      <section class="coop-page tone-hen" aria-label="${html(t.hens)}"${index === 0 ? '' : ' inert'}>${flockBody(ctx)}</section>
      <section class="coop-page tone-egg" aria-label="${html(t.eggs)}"${index === 1 ? '' : ' inert'}>${eggsBody(ctx, 'flock')}</section>
    </div></div>`,
    mount() {
      pages = document.getElementById('coop-pages');
      pages.scrollLeft = index * pages.clientWidth;
      fit();
      pages.addEventListener('scroll', onScroll, {passive:true});
      if (typeof ResizeObserver === 'function') {
        observer = new ResizeObserver(fit);
        for (const page of pages.children) observer.observe(page);
      }
    },
    unmount() { cancelAnimationFrame(frame); observer?.disconnect(); pages?.removeEventListener('scroll', onScroll); },
    action(action) {
      if (!action.startsWith('part:')) return;
      const next = Number(action.slice(5));
      pages.scrollTo({left:next * pages.clientWidth, behavior:matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'});
      select(next);
    }};
}

// Kury: stan, dwa małe kafelki (pasza na sztukę, nioski), odchów, roczniki.
function flockBody(ctx) {
  const cohorts = ctx.derived.cohorts.slice().sort(latestFirst);
  const {flock, rearing} = ctx.derived;
  const top = cohorts.length
    ? hero({label:t.inCoop, value:figure(fmt.birds(flock.total)), sides:['<span>' + html(flockParts(flock).join(' · ')) + '</span>'],
      media:icon('hen'), tone:'hen'})
    : hero({label:t.inCoop, value:'—', caption:t.addFirstCohort, media:icon('hen'), tone:'hen',
      after:`<div class="hero-action">${link(t.addCohort, 'cohort-form', 'filled', 'plus')}</div>`});
  const rows = cohorts.map(cohort => {
    const counts = cohortCounts(cohort, ctx.data.cohortChanges, ctx.today);
    return line({title:cohort.name, sub:html(cohortSub(cohort, counts, ctx.today)),
      value:html(fmt.birds(counts.hens + counts.roosters)), route:'cohort/' + cohort.id, icon:'hen', tone:'hen'});
  }).join('');
  const {model, settings} = ctx.derived;
  const weeks = settings.layingWeeks ?? defaultLayingWeeks;
  const info = cohorts.length ? `<div class="tiles">
    ${tile({label:t.layers, icon:'egg', tone:'hen', value:figure(fmt.birds(layingHens(ctx.data.cohorts, ctx.data.cohortChanges, ctx.today, weeks)))})}
    ${tile({label:t.feedPerBird, icon:'sack', tone:'mix', value:model.perBird != null ? figure(fmt.number(model.perBird, 0), 'g') : '—', route:'feed'})}</div>` : '';
  const tiles = rearing.map(cohort => rearingTile(cohort, ctx)).join('');
  return `<div class="stack">
    ${top}${info}
    ${tiles ? '<div class="tiles">' + tiles + '</div>' : ''}
    ${cohorts.length ? listCard(t.cohorts, rows, headLink(t.newMale, 'cohort-form')) : ''}
    <div>${textLink(t.addRearing, 'rearing-form', 'plus')}</div></div>`;
}

// Wiersze zmian: data, notatka, „−1 kura”.
function historyRows(ctx, cohort) {
  const counted = {hens:fmt.hens, roosters:fmt.roosters, young:fmt.chicks};
  return cohortEvents(cohort, ctx.data.cohortChanges).reverse().map(event => {
    const kind = flockEventKind(event);
    const text = counted[event.sex ?? 'hens'](event.count);
    const value = kind === 'add' ? '+' + text : kind === 'loss' ? '−' + text : t.correctionRow(fmt.birds(event.count));
    return line({title:fmt.fullDate(event.date), strong:false, sub:html(event.notes), value:html(value), plus:kind === 'add',
      icon:kind === 'add' ? 'plus' : kind === 'loss' ? 'minus' : 'edit', tone:'hen',
      route:kind === 'correction' ? '' : 'change/' + cohort.id + '/' + event.id});
  }).join('');
}

const changeButtons = (id, both = true) => `<div class="chip-row">${link(t.lossButton, 'change/' + id + '/loss', both ? 'tonal' : 'chip')}
  ${both ? link(t.addButton, 'change/' + id + '/add', 'chip') : ''}</div>`;

function hatchInfo(rearing) {
  if (rearing.method === 'bought' || rearing.hatched == null) return '';
  const rate = hatchRate(rearing);
  return t.hatchedOf(fmt.number(rearing.hatched), fmt.eggs(rearing.eggs)) + (rate ? ' (' + fmt.number(rate.ofSet * 100) + '%)' : '');
}

export function cohortView(ctx, id) {
  const cohort = find(ctx.data, 'cohorts', id);
  if (!cohort) return missing('flock');
  const today = ctx.today;
  const stage = cohortStage(cohort);
  const rearing = cohort.rearing;
  if (stage === 'incubation') {
    const state = incubation(cohort, today);
    const {late, value} = hatchValue(state);
    const lost = [rearing.infertile ? t.infertileCount(fmt.number(rearing.infertile)) : '',
      rearing.dead ? t.deadCount(fmt.number(rearing.dead)) : ''].filter(Boolean).join(' · ');
    return {title:cohort.name, subtitle:t.methods[rearing.method], parent:'flock', edit:'rearing-form/' + id, body:`<div class="stack">
      ${hero({label:late || state.early ? t.incubation : t.toHatchLabel, value, low:late, media:icon('egg'), tone:'hen',
        sides:[side(t.dayWord, fmt.number(state.day), t.of21), side(t.day21, fmt.shortDate(state.due, today))],
        caption:t.hatchWindow})}
      <div class="tiles">
        ${tile({label:t.setShort, icon:'egg', tone:'hen', value:figure(fmt.eggs(rearing.eggs)), caption:fmt.listDate(rearing.setDate, today)})}
        ${tile({label:t.leftShort, icon:'egg', tone:'hen', value:figure(fmt.eggs(state.eggsLeft)), caption:lost})}
      </div>
      <div class="hero-action">${link(t.enterHatched, 'hatch/' + id, 'filled')}</div></div>`};
  }
  const counts = cohortCounts(cohort, ctx.data.cohortChanges, today);
  const hatched = cohort.dateKind === 'hatch';
  if (stage === 'chicks') {
    const caption = [(hatched ? t.hatchedOn : t.boughtOn)(fmt.listDate(cohort.date, today)), hatchInfo(rearing)].filter(Boolean).join(' · ');
    return {title:cohort.name, subtitle:t.chicks, parent:'flock', edit:'rearing-form/' + id, body:`<div class="stack">
      ${hero({label:t.chicks, value:figure(fmt.birds(counts.young)), caption, media:icon('hen'), tone:'hen',
        sides:[sideCount(fmt.weeks(weeksOld(cohort, today))),
          rearing.feedFrom ? side(t.mixFrom, fmt.listDate(rearing.feedFrom, today)) : side(t.feedWord, t.boughtWord)]})}
      <div class="chip-row">${rearing.feedFrom ? '' : link(t.switchFeed, 'feed-switch/' + id, 'tonal')}
        ${link(t.moveToFlock, 'transfer/' + id, 'tonal')}${link(t.lossButton, 'change/' + id + '/loss', 'chip')}</div>
      ${listCard(t.changes, historyRows(ctx, cohort) + line({title:fmt.fullDate(cohort.date), strong:false,
        sub:html((hatched ? t.hatchedRow : t.startedRow).toLowerCase()), value:html(fmt.chicks(rearing.chicks)), icon:'egg', tone:'hen'}))}</div>`};
  }
  const age = fmt.age(cohortAge(cohort, today));
  const origin = rearing
    ? [t.inCoopSince(fmt.listDate(cohort.joined, today)), hatchInfo(rearing)]
    : [(hatched ? t.hatchedOn : t.boughtOn)(fmt.fullDate(cohort.date)) + (cohort.weeks ? ' ' + t.atAgeWeeks(fmt.weeks(cohort.weeks)) : '')];
  const sides = [...[counts.hens ? fmt.hens(counts.hens) : '', counts.roosters ? fmt.roosters(counts.roosters) : ''].filter(Boolean).map(sideCount),
    cohort.mark ? side('', cohort.mark) : ''].filter(Boolean);
  const firstRow = line({title:fmt.fullDate(cohort.joined ?? cohort.date), strong:false,
    sub:html(rearing ? t.movedRow : hatched ? t.hatchedRow.toLowerCase() : t.boughtRow), value:html(hensRoosters(cohort)), plus:true,
    icon:'plus', tone:'hen'});
  return {title:cohort.name, parent:'flock', edit:'cohort-form/' + id, body:`<div class="stack">
    ${hero({label:t.inCohort, value:figure(fmt.birds(counts.hens + counts.roosters)), sides, media:icon('hen'), tone:'hen',
      caption:[...origin, t.nowAge(age)].filter(Boolean).join(' · ')})}
    ${cohort.notes ? '<section class="card"><p class="notes">' + html(cohort.notes) + '</p></section>' : ''}
    ${changeButtons(id)}
    ${listCard(t.changes, historyRows(ctx, cohort) + firstRow +
      (rearing ? line({title:fmt.fullDate(cohort.date), strong:false, sub:html((hatched ? t.hatchedRow : t.startedRow).toLowerCase()),
        value:html(fmt.chicks(rearing.chicks)), icon:'egg', tone:'hen'}) : ''))}</div>`};
}

// ───────────── Jajka ─────────────
// Liczone są tylko dni z wpisem. Nieśność = jaja ÷ kury w kurniku (bez kogutów i piskląt) w te same dni.

const eggOrigins = ['start', 'flock'];
const last30 = (ctx, today = ctx.today) => eggPeriod(ctx.data, ctx.derived, addDays(today, -29), today);
// Średnia jaj na dzień w pełnych sztukach – jaja się nie dzielą. Dokładna liczba zostaje w obliczeniach.
const perDay = stats => fmt.number(stats.perDay, 0);
const rateText = stats => fmt.number(stats.rate * 100) + '%';

// Kafelek na Starcie: średnia z 30 dni; dotknięcie otwiera Kurnik › Jajka (tam wpis i dzisiejsza liczba).
// 2.4: karta jaj (Start i Kurnik › Jajka): dzisiejsza liczba, średnia z 30 dni, jajko z plusem – wpis albo poprawka dzisiejszego.
function eggCard(ctx, from) {
  const today = ctx.derived.eggs.find(row => row.date === ctx.today);
  const stats = last30(ctx);
  const average = stats.days ? t.averageDaily(perDay(stats)) + (from === 'start' ? '' : ' · ' + t.last30Days) : '';
  return hero({label:t.widget.eggsToday, value:today ? html(fmt.number(today.count)) : '–',
    sides:average ? ['<span>' + html(average) + '</span>'] : [], caption:from !== 'start' && !stats.days ? t.eggsHelp : '',
    media:eggGlyph(), tone:'egg', route:from === 'start' ? 'flock/eggs' : '',
    aside:eggButton('egg-form/' + (today ? today.id : 'new') + '/' + from, today ? t.editTodayEggs : t.enterTodayEggs)});
}

// Osobny ekran jaj (stary adres eggs/…): ta sama treść co część Jajka w zakładce Kurnik.
export function eggsView(ctx, origin) {
  const from = eggOrigins.includes(origin) ? origin : 'start';
  return {title:t.eggs, parent:from === 'flock' ? 'flock/eggs' : 'start', body:eggsBody(ctx, from)};
}

function eggsBody(ctx, from) {
  const entries = ctx.derived.eggs;
  const stats = last30(ctx);
  const top = eggCard(ctx, from);
  const light = lightTile(ctx, from);
  const tiles = stats.days || light ? `<div class="tiles">${stats.days ? `
    ${tile({label:t.layRate, icon:'egg', tone:'egg', value:stats.rate != null ? figure(rateText(stats)) : '—',
      caption:stats.rate != null ? t.henAverage(fmt.hens(stats.hens), fmt.number(ctx.derived.settings.layingWeeks ?? defaultLayingWeeks))
        : t.addHens})}
    ${tile({label:t.mixPerEgg, icon:'coins', tone:'egg', value:stats.perEgg != null ? figure(fmt.money(stats.perEgg)) : '—',
      caption:stats.perEgg != null ? t.fromUseAndPrices : t.noPrices})}` : ''}${light}</div>` : '';
  const months = eggMonths(entries);
  const monthRows = months.map(({month, from: start, to}) => {
    const row = eggPeriod(ctx.data, ctx.derived, start, to);
    const sub = [t.daysEntered(fmt.number(row.days)), row.rate != null ? rateText(row) : '',
      row.perEgg != null ? t.perEggShort(fmt.money(row.perEgg)) : ''].filter(Boolean).join(' · ');
    return line({title:fmt.monthName(month), sub:html(sub), value:html(perDay(row) + ' ' + t.perDayUnit), icon:'calendar', tone:'egg'});
  }).join('');
  const entryRows = entries.slice(0, 10).map(row => line({title:fmt.fullDate(row.date), strong:false,
    value:html(fmt.eggs(row.count)), route:'egg-form/' + row.id + '/' + from, icon:'egg', tone:'egg'})).join('');
  return `<div class="stack">
    ${top}${tiles}
    ${months.length > 1 ? listCard(t.byMonth, monthRows) : ''}
    ${listCard(t.eggEntries, entryRows || '<div class="r-row"><small>' + html(t.noEggEntries) + '</small></div>')}</div>`;
}

// ───────────── Podsumowanie roku ─────────────

export function yearView(ctx, year) {
  const today = ctx.today;
  const current = Number(today.slice(0, 4));
  const shown = /^\d{4}$/.test(year ?? '') && Number(year) <= current ? Number(year) : current;
  const sum = yearSummary(ctx.data, ctx.derived, shown, today);
  const nav = [sum.years.some(y => y < shown) ? link(t.previousYear(shown - 1), 'year/' + (shown - 1), 'chip') : '',
    shown < current ? link(t.nextYear(shown + 1), shown + 1 === current ? 'year' : 'year/' + (shown + 1), 'chip') : ''].filter(Boolean).join('');
  const navigation = nav ? '<div class="chip-row year-nav">' + nav + '</div>' : '';
  const title = t.yearTitle(shown);
  if (!sum.batches && !sum.eggs.days && !sum.purchases) {
    return {title, parent:'start', body:`<div class="stack">${navigation}${empty(t.yearNothing)}</div>`};
  }
  const costValue = sum.priced ? figure(zloty(sum.cents), 'zł') : '—';
  const costCaption = !sum.priced ? t.yearNoPrices : [sum.priced < sum.batches ? t.yearPartial : '',
    sum.priced === sum.batches && sum.mixed > 0 ? t.yearPerKg(perKg(sum.cents / sum.mixed * 1000)) : '', sum.free.length ? t.freeOf(sum.free.join(', ')) : '']
    .filter(Boolean).join(' · ');
  const eggs = sum.eggs;
  const flockCaption = t.yearFlockLine(fmt.number(sum.added), fmt.number(sum.lost));
  const tiles = [
    eggs.days ? tile({label:t.yearEggs, icon:'egg', tone:'egg', tint:true, value:figure(fmt.eggs(eggs.eggs)),
      caption:t.yearEggsLine(fmt.number(eggs.days), fmt.number(eggs.perDay, 0))}) : '',
    eggs.days ? tile({label:t.yearLayRate, icon:'egg', tone:'egg', tint:true, value:eggs.rate != null ? figure(fmt.number(eggs.rate * 100) + '%') : '—',
      caption:eggs.hens != null ? t.henAverage(fmt.hens(eggs.hens), fmt.number(ctx.derived.settings.layingWeeks ?? defaultLayingWeeks)) : ''}) : '',
    eggs.days ? tile({label:t.yearPerEgg, icon:'coins', tone:'egg', tint:true, value:eggs.perEgg != null ? figure(fmt.money(eggs.perEgg)) : '—',
      caption:eggs.perEgg != null ? t.fromUseAndPrices : t.noPrices}) : '',
    tile({label:t.yearFlock, icon:'hen', tone:'hen', tint:true, value:figure(fmt.birds(sum.flock.total)),
      caption:(shown === current ? t.yearNow : t.yearAtEnd) + ' · ' + flockCaption}),
    tile({label:t.yearMixCost, icon:'coins', tone:'mix', tint:true, value:costValue, caption:costCaption}),
    sum.purchases ? tile({label:t.yearPurchases, icon:'package', tone:'neutral', tint:true, value:figure(zloty(sum.bought), 'zł'), caption:t.yearPurchasesLine}) : ''
  ].filter(Boolean);
  const months = sum.months.map(row => {
    const cost = row.batches && row.priced ? zloty(row.cents) + ' zł' : '';
    const sub = [row.batches ? t.yearMonthLine(fmt.mass(row.mixed), cost) : '',
      row.eggs.days ? t.daysEntered(fmt.number(row.eggs.days)) : ''].filter(Boolean).join(' · ');
    return line({title:fmt.monthName(row.month), sub:html(sub), icon:'calendar', tone:'neutral',
      value:row.eggs.days ? html(fmt.number(row.eggs.perDay, 0) + ' ' + t.perDayUnit) : ''});
  }).join('');
  return {title, parent:'start', body:`<div class="stack">
    ${navigation}
    ${hero({label:t.yearMixed, value:sum.batches ? figure(fmt.mass(sum.mixed)) : '—', media:icon('sack'), tone:'mix',
      sides:sum.batches ? [sideCount(fmt.batchCount(sum.batches))] : []})}
    <div class="tiles">${tiles.join('')}</div>
    ${yearChart(sum)}
    ${months ? listCard(t.yearMonths, months) : ''}
    <p class="muted">${html(t.yearHelp)}</p></div>`};
}

// Miesiące roku: jaja dziennie (bursztyn) i zmieszana mieszanka (zieleń) obok siebie, każde w swojej skali.
function yearChart(sum) {
  const rows = sum.months;
  if (!rows.some(row => row.eggs.days || row.batches)) return '';
  const byMonth = new Map(rows.map(row => [Number(row.month.slice(5, 7)), row]));
  const maxEggs = Math.max(1, ...rows.map(row => row.eggs.days ? row.eggs.perDay : 0));
  const maxMix = Math.max(1, ...rows.map(row => row.mixed || 0));
  const bars = Array.from({length:12}, (_, i) => {
    const row = byMonth.get(i + 1);
    const eggs = row?.eggs.days ? row.eggs.perDay / maxEggs * 100 : 0;
    const mix = row?.mixed ? row.mixed / maxMix * 100 : 0;
    return `<span><i class="e" style="height:${eggs.toFixed(0)}%"></i><i class="m" style="height:${mix.toFixed(0)}%"></i></span>`;
  }).join('');
  const letters = t.monthLetters.map(letter => `<span>${letter}</span>`).join('');
  return `<section class="card year-chart"><h2 class="list-title">${html(t.yearChartTitle)}</h2>
    <div class="year-bars" role="img" aria-label="${html(t.yearChartLabel)}">${bars}</div><div class="year-months" aria-hidden="true">${letters}</div>
    <div class="legend"><span><i style="background:var(--egg)"></i>${html(t.yearChartEggs)}</span><span><i style="background:var(--mix)"></i>${html(t.yearChartMix)}</span></div></section>`;
}

export function missing(parent = 'start') {
  return {title:t.noEntryTitle, parent, body:empty(t.noEntry, link(t.back, parent, 'tonal'))};
}
