// Kopiuje pliki aplikacji (te same co w wersji przeglądarkowej) do folderu www/ dla Capacitora.
// sw.js nie jest potrzebny – w aplikacji pliki są w środku APK.
import {cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';

const out = 'www';
const items = ['index.html', 'manifest.webmanifest', 'styles', 'src', 'ui', 'fonts', 'icons'];

rmSync(out, {recursive:true, force:true});
mkdirSync(out);
for (const item of items) {
  if (!existsSync(item)) throw new Error(`Brak ${item} – uruchom skrypt w głównym folderze repozytorium.`);
  cpSync(item, `${out}/${item}`, {recursive:true});
}

// Jedna wersja wszędzie: package.json, src/app.js i sw.js.
const version = JSON.parse(readFileSync('package.json', 'utf8')).version;
const appVersion = readFileSync('src/app.js', 'utf8').match(/const version = '([^']+)'/)?.[1];
const swVersion = readFileSync('sw.js', 'utf8').match(/const VERSION = '([^']+)'/)?.[1];
if (appVersion !== version || swVersion !== version) {
  throw new Error(`Różne numery wersji: package.json ${version}, src/app.js ${appVersion}, sw.js ${swVersion}. Popraw je na ten sam.`);
}

// Sprawdzanie nowej wersji: repozytorium i numer budowania (w GitHub Actions ustawiane same).
const repo = process.env.GITHUB_REPOSITORY || '';
const build = process.env.VERSION_CODE || process.env.GITHUB_RUN_NUMBER || '';
const nativeJs = `${out}/src/native.js`;
writeFileSync(nativeJs, readFileSync(nativeJs, 'utf8').replaceAll('__GITHUB_REPO__', repo).replaceAll('__BUILD__', build));

console.log('www/ gotowe:', items.join(', '), `wersja ${version}`, repo ? `(aktualizacje z ${repo}, budowanie ${build})` : '(bez sprawdzania aktualizacji)');
