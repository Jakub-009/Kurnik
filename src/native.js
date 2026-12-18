// Rzeczy zależne od urządzenia: motyw oraz funkcje dostępne tylko w aplikacji na Androida (Capacitor).
// W przeglądarce funkcje aplikacji nic nie robią. Stan urządzenia (kopia automatyczna, sprawdzanie wersji, motyw)
// jest w localStorage – to nie są dane kur, więc nie trafiają do kopii.
import {t} from '../ui/texts.js';

const capacitor = () => globalThis.Capacitor;
export const isNative = () => Boolean(capacitor()?.isNativePlatform?.());
const plugin = name => capacitor()?.Plugins?.[name] ?? null;

// Uzupełniane przy budowaniu APK (scripts/build-web.mjs): repozytorium GitHuba i numer budowania.
const REPO = '__GITHUB_REPO__';
export const BUILD = /^\d+$/.test('__BUILD__') ? '__BUILD__' : '';

// ───────────── stan urządzenia ─────────────
const KEY = 'kurnik-device';

function readState() {
  try { return JSON.parse(localStorage.getItem(KEY)) ?? {}; }
  catch { return {}; }
}

function writeState(change) {
  const state = {...readState(), ...change};
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* brak miejsca – nic ważnego */ }
  return state;
}

export const deviceState = readState;

// ───────────── motyw: Auto / Jasny / Ciemny ─────────────
const darkQuery = globalThis.matchMedia?.('(prefers-color-scheme: dark)');

export function theme() {
  const value = readState().theme;
  return ['light', 'dark'].includes(value) ? value : 'auto';
}

export function applyTheme() {
  const value = theme();
  const root = document.documentElement;
  if (value === 'auto') delete root.dataset.theme;
  else root.dataset.theme = value;
  const dark = value === 'dark' || (value === 'auto' && Boolean(darkQuery?.matches));
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#141613' : '#F3EFE6');
  const bars = plugin('SystemBars');
  // DARK = jasne ikony na ciemnym tle.
  bars?.setStyle?.({style:dark ? 'DARK' : 'LIGHT'})?.catch?.(() => {});
}

export function setTheme(value) {
  writeState({theme:value});
  applyTheme();
}

darkQuery?.addEventListener?.('change', applyTheme);

// ───────────── przycisk wstecz, powrót do aplikacji, klawiatura ─────────────
export function setupApp({onBack, onResume}) {
  const app = plugin('App');
  if (!app) return;
  app.addListener('backButton', () => onBack(() => app.exitApp()));
  app.addListener('resume', onResume);
}

export function showKeyboard() {
  plugin('Keyboard')?.show?.()?.catch?.(() => {});
}

export function vibrate(kind) {
  const haptics = plugin('Haptics');
  if (!haptics) return false;
  const call = kind === 'error' ? haptics.notification?.({type:'ERROR'}) : haptics.impact?.({style:'LIGHT'});
  call?.catch?.(() => {});
  return true;
}

// ───────────── kopia: systemowe „Udostępnij” ─────────────
export async function shareBackup(name, json) {
  const files = plugin('Filesystem');
  const share = plugin('Share');
  if (!files || !share) throw new Error(t.shareFailed);
  const saved = await files.writeFile({path:name, data:json, directory:'CACHE', encoding:'utf8'});
  try {
    await share.share({title:t.backup, dialogTitle:t.makeBackup, files:[saved.uri]});
  } catch (error) {
    // Zamknięcie okna udostępniania to nie błąd – kopia po prostu nie powstała.
    if (/cancel/i.test(error?.message ?? '')) return false;
    throw new Error(t.shareFailed);
  }
  return true;
}

// ───────────── kopia automatyczna do Dokumenty/Kurnik ─────────────
// Plik zostaje nawet po odinstalowaniu aplikacji. Robi się przy otwarciu, gdy od poprzedniej minęło 7 dni.
// Trzymamy 4 ostatnie pliki. Nie chroni przed zgubieniem telefonu – od tego jest „Zrób kopię”.
export const AUTO_FOLDER = 'Kurnik';
const AUTO_KEEP = 4;
const AUTO_EVERY = 7;

export async function autoBackup(json, today, {force = false} = {}) {
  const files = plugin('Filesystem');
  if (!isNative() || !files) return null;
  const previous = readState().autoBackup ?? {};
  if (!force) {
    if (previous.ok && previous.last && (Date.parse(today) - Date.parse(previous.last)) / 86400000 < AUTO_EVERY) return null;
    if (!previous.ok && previous.tried === today) return null; // po błędzie próbujemy raz dziennie
  }
  const now = new Date();
  const name = 'kurnik-auto-' + today + '-' + String(now.getHours()).padStart(2, '0') + String(now.getMinutes()).padStart(2, '0') + '.json';
  let result;
  try {
    await files.writeFile({path:AUTO_FOLDER + '/' + name, data:json, directory:'DOCUMENTS', encoding:'utf8', recursive:true});
    try {
      const listing = await files.readdir({path:AUTO_FOLDER, directory:'DOCUMENTS'});
      const names = (listing.files ?? []).map(file => typeof file === 'string' ? file : file.name)
        .filter(file => /^kurnik-auto-.*\.json$/.test(file)).sort();
      for (const old of names.slice(0, Math.max(0, names.length - AUTO_KEEP))) {
        // Pliki z poprzedniej instalacji Android może blokować – wtedy zostają.
        try { await files.deleteFile({path:AUTO_FOLDER + '/' + old, directory:'DOCUMENTS'}); } catch { /* zostaje */ }
      }
    } catch { /* sprzątanie nieobowiązkowe */ }
    result = {last:today, ok:true, tried:today, file:name};
  } catch (error) {
    result = {last:previous.last ?? null, ok:false, tried:today, file:previous.file ?? null, error:error?.message ?? ''};
  }
  writeState({autoBackup:result});
  return result;
}

// ───────────── nowa wersja na GitHubie (zakładka Releases) ─────────────
function parseVersion(text) {
  const match = String(text ?? '').match(/^v?(\d+)\.(\d+)\.(\d+)(?:-(\d+))?/);
  return match ? {parts:[1, 2, 3].map(i => Number(match[i])), build:match[4] ? Number(match[4]) : null} : null;
}

export function isNewer(tag, current, build = BUILD) {
  const remote = parseVersion(tag), mine = parseVersion(current);
  if (!remote || !mine) return false;
  for (let i = 0; i < 3; i += 1) if (remote.parts[i] !== mine.parts[i]) return remote.parts[i] > mine.parts[i];
  return remote.build != null && /^\d+$/.test(String(build)) && remote.build > Number(build);
}

export const canCheckUpdates = () => isNative() && /^[\w.-]+\/[\w.-]+$/.test(REPO);

export async function checkUpdate({force = false} = {}) {
  if (!canCheckUpdates()) return null;
  const previous = readState().update ?? {};
  if (!force && previous.checked && Date.now() - Date.parse(previous.checked) < 12 * 3600000) return previous;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch('https://api.github.com/repos/' + REPO + '/releases/latest',
      {headers:{Accept:'application/vnd.github+json'}, signal:controller.signal});
    if (!response.ok) throw new Error('GitHub ' + response.status);
    const release = await response.json();
    return writeState({update:{checked:new Date().toISOString(), tag:release.tag_name ?? '',
      url:release.html_url ?? 'https://github.com/' + REPO + '/releases/latest'}}).update;
  } finally {
    clearTimeout(timer);
  }
}

export function updateInfo(current) {
  const update = readState().update;
  if (!isNative() || !update?.tag || !isNewer(update.tag, current)) return null;
  return {version:parseVersion(update.tag).parts.join('.'), url:update.url};
}

// ───────────── powiadomienia ─────────────
const CHANNEL = 'przypomnienia';
const ICON = {smallIcon:'ic_stat_kurnik', iconColor:'#2E6B36'};

export async function permissionState() {
  const notifications = plugin('LocalNotifications');
  if (!notifications) return 'unavailable';
  try { return (await notifications.checkPermissions()).display; }
  catch { return 'unavailable'; }
}

export async function askPermission() {
  const notifications = plugin('LocalNotifications');
  if (!notifications) return 'unavailable';
  try { return (await notifications.requestPermissions()).display; }
  catch { return 'denied'; }
}

let channelReady = false;
async function ensureChannel(notifications) {
  if (channelReady) return;
  try {
    await notifications.createChannel({id:CHANNEL, name:t.notifications, description:t.notifyChannel, importance:4, visibility:1});
  } catch { /* kanał domyślny też zadziała */ }
  channelReady = true;
}

const at = (date, hour) => {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(year, month - 1, day, hour, 0, 0, 0);
};
const idOf = (date, offset) => Number(date.replace(/-/g, '')) * 10 + offset;

// plan z reminders.js: {main:[{date, title, body, route}], eggs:[date]}
export async function schedule(plan, config) {
  const notifications = plugin('LocalNotifications');
  if (!isNative() || !notifications) return;
  const pending = await notifications.getPending();
  if (pending.notifications?.length) await notifications.cancel({notifications:pending.notifications.map(row => ({id:row.id}))});
  if (!config.on || await permissionState() !== 'granted') return;
  await ensureChannel(notifications);
  const now = new Date();
  const list = [];
  for (const day of plan.main) {
    const when = at(day.date, config.hour);
    if (when <= now) continue;
    list.push({id:idOf(day.date, 0), title:day.title, body:day.body, largeBody:day.body,
      extra:{route:day.route}, schedule:{at:when, allowWhileIdle:true}});
  }
  for (const date of plan.eggs) {
    const when = at(date, config.eggHour);
    if (when <= now) continue;
    list.push({id:idOf(date, 1), title:t.remindEggs.title, body:t.remindEggs.body, extra:{route:'egg-form/new/start'}, schedule:{at:when, allowWhileIdle:true}});
  }
  if (!list.length) return;
  await notifications.schedule({notifications:list.slice(0, 60).map(row => ({...row, ...ICON, channelId:CHANNEL, isExactNotification:false}))});
}

export async function testNotification() {
  const notifications = plugin('LocalNotifications');
  if (!notifications) return;
  await ensureChannel(notifications);
  await notifications.schedule({notifications:[{id:1, title:t.remindTest.title, body:t.remindTest.body, channelId:CHANNEL, ...ICON,
    isExactNotification:false, extra:{route:'settings/start'}}]});
}

// ───────────── widżety na ekranie głównym ─────────────
// Natywna część: android-extra/ (kopiowana do projektu Androida przy budowaniu).
let widgetPlugin;
let lastWidget = '';
export async function updateWidget(snapshot) {
  if (!isNative()) return;
  widgetPlugin ??= plugin('KurnikWidget') ?? capacitor()?.registerPlugin?.('KurnikWidget') ?? null;
  const json = JSON.stringify(snapshot);
  if (!widgetPlugin || json === lastWidget) return;
  try {
    await widgetPlugin.update({snapshot:json});
    lastWidget = json;
  } catch { /* widżet zostaje z poprzednimi danymi */ }
}

// Dotknięcie widżetu otwiera aplikację adresem kurnik://start, kurnik://feed albo kurnik://eggs.
// Zimny start: adres z getLaunchUrl. Aplikacja w tle: zdarzenie appUrlOpen.
const widgetTarget = url => {
  const match = /^kurnik:\/\/([a-z]+)/.exec(String(url ?? ''));
  return match && ['start', 'feed', 'eggs'].includes(match[1]) ? match[1] : null;
};
export async function onWidgetTap(callback) {
  const app = plugin('App');
  if (!app) return;
  try {
    app.addListener('appUrlOpen', event => { const target = widgetTarget(event?.url); if (target) callback(target); });
    const target = widgetTarget((await app.getLaunchUrl())?.url);
    if (target) callback(target);
  } catch { /* bez widżetu */ }
}

export function onNotificationTap(callback) {
  const notifications = plugin('LocalNotifications');
  try {
    notifications?.addListener?.('localNotificationActionPerformed', action => callback(action?.notification?.extra ?? {}));
  } catch { /* bez powiadomień */ }
}
