import {isoDate} from './calc/index.js';
import {decodeBackup, encodeBackup} from './backup.js';
import {loadData, openDatabase, refreshPrices, saveData, stores} from './db.js';
import {derive, setCurrent} from './model.js';
import * as native from './native.js';
import {notifyConfig, reminderPlan} from './reminders.js';
import {widgetSnapshot} from './widget.js';
import * as views from './views.js';
import * as forms from './forms.js';
import {FieldError, haptic, html, showFormError} from '../ui/components.js';
import {t} from '../ui/texts.js';

const version = '2.3.0';

const app = document.getElementById('app');
const snackbar = document.getElementById('snackbar');
const status = document.getElementById('status');
const undo = document.getElementById('undo');
const dialog = document.getElementById('dialog');
const routes = {
  start:views.start, feed:views.feed, stock:views.warehouse, flock:views.coopView,
  recipe:views.recipeView, batch:views.batchView, ingredient:views.ingredientView, cohort:views.cohortView,
  'recipe-form':forms.recipeForm, 'ingredient-form':forms.ingredientForm, movement:forms.movementForm,
  'movement-detail':views.movementDetail, 'recipe-order':forms.recipeOrderForm,
  mix:(ctx,id) => forms.mixForm(ctx,'mix',id,history.state?.origin),
  'batch-form':(ctx,id) => forms.mixForm(ctx,'batch-form',id),
  finish:forms.finishForm, check:forms.checkForm, 'cohort-form':forms.cohortForm, change:forms.changeForm, settings:forms.settingsForm,
  eggs:views.eggsView, 'egg-form':forms.eggForm, year:views.yearView,
  'rearing-form':forms.rearingForm, hatch:forms.hatchForm, 'feed-switch':forms.feedSwitchForm, transfer:forms.transferForm,
};

let db;
let data;
let screen;
let route;
let historyIndex = 0;
let dirty = false;
let busy = false;
let saving = false;
let timer;
let undoAction;
let displayedDate;
let pendingPop = false;
let restoreDone;
let pendingRoute;

function readRoute() {
  return location.hash.slice(1) || 'start';
}

function notify(message, action, duration = 5000) {
  clearTimeout(timer);
  status.textContent = message;
  snackbar.hidden = false;
  undo.hidden = !action;
  undoAction = action;
  timer = setTimeout(() => {
    undoAction = undefined;
    snackbar.hidden = true;
  },duration);
}

function confirm(title, message, yes, no = t.cancel) {
  return new Promise(resolve => {
    dialog.innerHTML = `<h2 id="dialog-title">${html(title)}</h2><p>${html(message)}</p>
      <form class="dialog-actions" method="dialog"><button class="button" value="no" autofocus>${html(no)}</button>
        <button class="button" value="yes">${html(yes)}</button></form>`;
    dialog.setAttribute('aria-labelledby','dialog-title');
    dialog.returnValue = 'no';
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'yes'), {once:true});
    dialog.showModal();
  });
}

function render(focus = true, resetScroll = true) {
  displayedDate = isoDate();
  const [name,...args] = route.split('/');
  const context = {
    data, derived:derive(data,displayedDate), today:displayedDate, version,
    commit, confirm, go, done:complete, setCurrent, importBackup, exportBackup, notify,
    dirty:(value = true) => { dirty = value; },
    // Zmiana adresu w obrębie jednego ekranu (części zakładki Kurnik) – bez rysowania i bez kroku w historii.
    route:() => route,
    setRoute:target => {
      if (target === route) return;
      route = target;
      history.replaceState({...history.state, route}, '', '#' + route);
    },
    native:nativeTools
  };
  screen?.unmount?.();
  screen = Object.hasOwn(routes,name) ? routes[name](context,...args) : views.missing();
  app.innerHTML = views.frame(screen,route);
  screen.mount?.();
  document.title = route === 'start' || screen.title === t.appName ? t.appName : screen.title + ' · ' + t.appName;
  if (resetScroll) window.scrollTo(0,0);
  if (focus) app.querySelector('h1').focus({preventScroll:true});
}

function enter(target, replace = false) {
  if (!replace && target === route) return;
  const previous = replace ? history.state?.origin : route;
  route = target;
  dirty = false;
  if (!replace) historyIndex += 1;
  history[replace ? 'replaceState' : 'pushState']({kurnik:historyIndex,route,origin:previous},'', '#' + route);
  render();
}

async function discard() {
  return !dirty || await confirm(t.discardTitle, t.discardText, t.discardYes, t.discardNo);
}

// Historia jak w aplikacjach na Androida: zakładki z dolnego paska nie zbierają kroków.
// Start ma zawsze indeks 0, zakładka indeks 1, a głębiej są tylko podstrony otwarte z tej zakładki.
// „Wstecz” z zakładki wraca na Start, a ze Startu zamyka aplikację.
const tabs = new Set(Object.keys(t.tabs));

function rewind(steps) {
  if (steps <= 0) return Promise.resolve();
  return new Promise(resolve => {
    const fallback = setTimeout(() => { restoreDone = undefined; resolve(); }, 1000);
    restoreDone = () => { clearTimeout(fallback); resolve(); };
    history.go(-steps);
  });
}

async function switchTab(target) {
  dirty = false;
  await rewind(target === 'start' ? historyIndex : historyIndex - 1);
  if (target === 'start' || historyIndex === 0) {
    historyIndex = 0;
    history.replaceState({kurnik:0,route:'start'},'','#start');
  }
  if (target !== 'start') {
    historyIndex = 1;
    history[history.state?.kurnik === 1 ? 'replaceState' : 'pushState']({kurnik:1,route:target,origin:'start'},'','#' + target);
  }
  route = target;
  render();
}

async function go(target) {
  if (target === route || (screen?.form && !await discard())) return;
  if (tabs.has(target)) await switchTab(target);
  else enter(target);
}

function complete(target) {
  if (!target || target === route) {
    dirty = false;
    render(false,false);
    return;
  }
  dirty = false;
  if (historyIndex > 0 && history.state?.origin === target) history.back();
  else enter(target,true);
}

function previousVersion(before, after) {
  const restored = structuredClone(before);
  for (const key of stores.filter(key => key !== 'settings')) {
    const originalIds = new Set(before[key].map(row => row.id));
    for (const row of after[key]) {
      if (!originalIds.has(row.id)) restored[key].push({...row,deleted:true});
    }
  }
  return restored;
}

async function write(update) {
  if (saving) return null;
  saving = true;
  const before = data;
  const after = structuredClone(before);
  try {
    const result = update(after);
    refreshPrices(after);
    await saveData(db,before,after);
    data = after;
    rescheduleSoon();
    return {before,after,result};
  } catch (error) {
    if (error.conflict) data = await loadData(db);
    throw error.conflict ? error : new Error(t.saveFailed);
  } finally {
    saving = false;
  }
}

async function commit(update,target,message = t.saved) {
  const saved = await write(update);
  if (!saved) return false;
  const {before,after} = saved;
  complete(target);
  haptic();
  notify(message,async () => {
    if (data !== after) return;
    if (screen.form && !await discard()) return;
    try {
      const restored = previousVersion(before,after);
      await saveData(db,after,restored);
      data = restored;
      rescheduleSoon();
      dirty = false;
      render(false,false);
      haptic();
      notify(t.undone);
    } catch (error) {
      if (error.conflict) {
        data = await loadData(db);
        dirty = false;
        render(false,false);
      }
      notify(error.message || t.somethingWrong);
    }
  });
  return true;
}

async function exportBackup(share) {
  if (dirty && !await discard()) return;
  const today = isoDate();
  const name = 'kurnik-kopia-' + today + '.json';
  if (native.isNative()) {
    // W aplikacji Android nie ma pobierania plików z przeglądarki – tylko systemowe „Udostępnij”.
    if (!await native.shareBackup(name,encodeBackup(data,today))) return;
  } else {
  const file = new File([encodeBackup(data,today)],name,{type:'application/json'});
  if (share && navigator.canShare?.({files:[file]})) {
    try { await navigator.share({files:[file]}); }
    catch (error) {
      if (error.name === 'AbortError') return;
      throw new Error(t.shareFailed);
    }
  } else {
    const url = URL.createObjectURL(file);
    const anchor = Object.assign(document.createElement('a'),{href:url,download:name});
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url),30000);
  }
  }
  const saved = await write(next => { next.settings[0].lastExport = today; });
  if (!saved) return;
  dirty = false;
  render(false,false);
  notify(t.backupSaved);
}

async function importBackup(file) {
  if (file.size > 50000000) throw new FieldError('', t.backupTooBig);
  let imported;
  try { imported = decodeBackup(await file.text()); }
  catch (error) { throw new FieldError('',error.message); }
  const accepted = await confirm(t.replaceTitle, t.replaceText, t.replaceYes);
  if (!accepted) return;
  const saved = await write(next => {
    for (const key of stores) next[key] = imported[key];
  });
  if (!saved) return;
  dirty = false;
  render(false,false);
  notify(t.backupLoaded);
}

function report(error) {
  if (error.conflict) {
    dirty = false;
    render(false,false);
    notify(error.message);
    return;
  }
  if (error.fieldName) {
    const parent = document.getElementById(error.fieldName)?.closest('[hidden]');
    if (parent) parent.hidden = false;
  }
  haptic('error');
  if (screen?.form) showFormError(error);
  else notify(error.message || t.somethingWrong);
}

function clearErrors() {
  for (const field of app.querySelectorAll('[aria-invalid]')) field.removeAttribute('aria-invalid');
  for (const message of app.querySelectorAll('.field-error')) message.textContent = '';
  const output = app.querySelector('[data-form-error]');
  if (output) output.hidden = true;
}

async function run(callback) {
  if (busy || dialog.open) return;
  busy = true;
  try { await callback(); }
  catch (error) { report(error); }
  finally { busy = false; }
}

app.addEventListener('click', event => {
  const anchor = event.target.closest('a[href^="#"]');
  if (anchor && !(event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)) {
    event.preventDefault();
    run(() => go(anchor.hash.slice(1)));
    return;
  }
  const target = event.target.closest('button');
  if (!target || dialog.open || busy) return;
  const action = target.dataset.action;
  if (!action) return;
  if (action === 'back') {
    run(async () => {
      if (!await discard()) return;
      complete(screen.parent);
    });
  } else {
    run(async () => {
      clearErrors();
      await screen.action?.(action);
    });
  }
});

app.addEventListener('submit', event => {
  event.preventDefault();
  run(async () => {
    clearErrors();
    await screen.submit?.();
  });
});

function inputChanged(event) {
  const target = event.target;
  if (!target.closest('form') || target.type === 'file') {
    if (target.type === 'file' && event.type === 'change') run(async () => {
      try { await screen.change?.(target); }
      finally { target.value = ''; }
    });
    return;
  }
  dirty = true;
  target.removeAttribute('aria-invalid');
  const error = document.getElementById(target.id + '-error');
  if (error) error.textContent = '';
  if (event.type === 'change' || !['SELECT','INPUT'].includes(target.tagName) || !['checkbox','date','select-one'].includes(target.type)) {
    try { screen.change?.(target); }
    catch (error) { report(error); }
  }
}
app.addEventListener('input', inputChanged);
app.addEventListener('change', inputChanged);
undo.addEventListener('click', () => run(async () => { await undoAction?.(); }));

window.addEventListener('popstate', async event => {
  if (!data) return;
  if (restoreDone) {
    const done = restoreDone;
    restoreDone = undefined;
    done();
    return;
  }
  const target = readRoute();
  const index = event.state?.kurnik;
  if (target === route) return;
  if (pendingPop) return;
  if (dirty && screen.form) {
    if (dialog.open) dialog.close('no');
    pendingPop = true;
    if (Number.isInteger(index) && index !== historyIndex) {
      await new Promise(resolve => {
        restoreDone = resolve;
        history.go(historyIndex - index);
      });
      if (await discard()) {
        dirty = false;
        history.go(index - historyIndex);
      }
    } else {
      history.pushState({kurnik:historyIndex,route},'','#' + route);
      if (await discard()) enter(target,true);
    }
    pendingPop = false;
    return;
  }
  route = target;
  historyIndex = Number.isInteger(index) ? index : historyIndex;
  if (!Number.isInteger(index)) history.replaceState({kurnik:historyIndex,route},'','#' + route);
  render();
});

window.addEventListener('beforeunload', event => {
  if (dirty) event.preventDefault();
});

async function initialize() {
  undo.textContent = t.undo;
  try {
    db = await openDatabase();
    data = await loadData(db);
    route = pendingRoute ?? readRoute();
    pendingRoute = undefined;
    historyIndex = history.state?.kurnik ?? 0;
    if (!Number.isInteger(history.state?.kurnik) && route !== 'start') {
      // Otwarcie od razu na podstronie: pod spodem kładziemy Start, żeby „wstecz” nie zamykało aplikacji.
      history.replaceState({kurnik:0,route:'start'},'','#start');
      historyIndex = 1;
      history.pushState({kurnik:1,route,origin:'start'},'','#' + route);
    } else if (history.state?.route !== route) history.replaceState({kurnik:historyIndex,route},'','#' + route);
    render(false);
  } catch {
    app.innerHTML = '<main class="page"><section class="error-panel"><h1>' + html(t.appName) + '</h1><p>' + html(t.openFailed) + '</p></section></main>';
    return;
  }
  navigator.storage?.persist?.().catch(() => {});
  if (native.isNative()) startNative();
  if ('serviceWorker' in navigator && !native.isNative()) {
    // Po włączeniu nowej wersji strona przeładowuje się sama, chyba że w formularzu są niezapisane zmiany.
    const hadController = Boolean(navigator.serviceWorker.controller);
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || reloading) return;
      if (dirty) { notify(t.newVersion, undefined, 15000); return; }
      reloading = true;
      location.reload();
    });
    navigator.serviceWorker.register('./sw.js').then(registration => {
      registration.update().catch(() => {});
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden) registration.update().catch(() => {});
      });
      function announceWaiting() {
        if (registration.waiting && navigator.serviceWorker.controller) {
          notify(t.newVersion, undefined, 15000);
        }
      }
      announceWaiting();
      registration.addEventListener('updatefound', () => {
        registration.installing?.addEventListener('statechange', announceWaiting);
      });
    }).catch(() => {});
  }
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden && data && !dirty && !busy && displayedDate !== isoDate()) render(false,false);
});

// ───────────── aplikacja na Androida ─────────────

let rescheduleTimer;
function rescheduleSoon() {
  if (!native.isNative()) return;
  clearTimeout(rescheduleTimer);
  rescheduleTimer = setTimeout(() => {
    const today = isoDate();
    native.updateWidget(widgetSnapshot(data,today));
    const config = notifyConfig(data.settings[0]);
    native.schedule(reminderPlan(data,derive(data,today),today,config),config).catch(() => {});
  },800);
}

const hasData = () => data.batches.length > 0 || data.cohorts.length > 0 || data.eggs.length > 0 || data.ingredientEvents.length > 0;

async function runAutoBackup(force = false) {
  if (!data || (!force && !hasData())) return null;
  const today = isoDate();
  return native.autoBackup(encodeBackup(data,today,{auto:true}),today,{force});
}

const nativeTools = {
  isNative:native.isNative, showKeyboard:native.showKeyboard, theme:native.theme, setTheme:native.setTheme, state:native.deviceState, build:native.BUILD,
  folder:native.AUTO_FOLDER, permission:native.permissionState, askPermission:native.askPermission,
  test:native.testNotification, canCheckUpdates:native.canCheckUpdates, updateInfo:() => native.updateInfo(version),
  backupNow:() => runAutoBackup(true), checkUpdate:() => native.checkUpdate({force:true}), reschedule:rescheduleSoon
};

// Kopia automatyczna i sprawdzenie wersji po starcie i po powrocie do aplikacji, bez blokowania ekranu.
function background() {
  setTimeout(async () => {
    const before = JSON.stringify([native.deviceState().autoBackup?.ok, native.updateInfo(version)]);
    try { await runAutoBackup(); } catch { /* spróbujemy przy następnym otwarciu */ }
    try { await native.checkUpdate(); } catch { /* bez internetu */ }
    const after = JSON.stringify([native.deviceState().autoBackup?.ok, native.updateInfo(version)]);
    if (before !== after && route === 'start' && !dirty && !busy && !dialog.open) render(false,false);
  },2500);
}

function startNative() {
  native.setupApp({
    // Systemowy „wstecz”: zamknij okno pytania → cofnij ekran (formularz zapyta o niezapisane zmiany) → zamknij aplikację.
    onBack(exit) {
      if (dialog.open) { dialog.close('no'); return; }
      if (busy) return;
      if (historyIndex > 0) history.back();
      else exit();
    },
    onResume() {
      rescheduleSoon();
      background();
    }
  });
  const state = native.deviceState();
  if (!state.asked) {
    // Pierwsze uruchomienie: zgoda na powiadomienia (Android pyta tylko raz).
    localStorage.setItem('kurnik-device', JSON.stringify({...state, asked:true}));
    native.askPermission().then(rescheduleSoon);
  } else rescheduleSoon();
  background();
}

// Dotknięcie powiadomienia: otwiera właściwy ekran (także gdy aplikacja dopiero się uruchamia).
native.onNotificationTap(extra => {
  if (!extra.route) return;
  if (!data) { pendingRoute = extra.route; return; }
  run(() => go(extra.route));
});

// Dotknięcie widżetu: jajko z plusem – wpis jaj na dziś, 2×2 – Mieszanka, reszta – Start.
const widgetRoutes = {start:'start', feed:'feed', eggs:'egg-form/new/start'};
native.onWidgetTap(target => {
  const next = widgetRoutes[target];
  if (!data) { pendingRoute = next; return; }
  run(() => go(next));
});

native.applyTheme();
initialize();
