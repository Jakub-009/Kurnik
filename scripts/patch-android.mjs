// Dostosowuje wygenerowany projekt Androida (folder android/):
//  - numer i nazwa wersji (z package.json i numeru budowania),
//  - podpis wydania kluczem z sekretów GitHuba,
//  - ikonka powiadomień na pasku stanu (wypełniona kura) i ikona aplikacji jako wektor,
//  - uprawnienia do zapisu kopii w Dokumentach (Android 10 i starsze),
//  - widżety na ekranie głównym (pliki z android-extra/, wpisy w manifeście, most w MainActivity).
// Można uruchamiać wiele razy – zmiany nie dublują się.
import { cpSync, readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const versionName = pkg.version;
const versionCode = parseInt(process.env.VERSION_CODE || process.env.GITHUB_RUN_NUMBER || '1', 10);

const gradlePath = 'android/app/build.gradle';
if (!existsSync(gradlePath)) throw new Error('Brak android/app/build.gradle – najpierw „npx cap add android”.');
let g = readFileSync(gradlePath, 'utf8');

// wersja
g = g.replace(/versionCode\s+\d+/, `versionCode ${versionCode}`);
g = g.replace(/versionName\s+"[^"]*"/, `versionName "${versionName}"`);

// bez zaciemniania kodu – mniejsze ryzyko, że coś z wtyczek zniknie
g = g.replace(/minifyEnabled\s+true/, 'minifyEnabled false');

// podpis wydania (dane z zmiennych środowiskowych ustawianych przez GitHub Actions)
if (!g.includes('signingConfigs {')) {
  g = g.replace(/(\n\s*buildTypes\s*\{)/, `
    signingConfigs {
        release {
            if (System.getenv("KEYSTORE_PATH")) {
                storeFile = file(System.getenv("KEYSTORE_PATH"))
                storePassword = System.getenv("KEYSTORE_PASSWORD")
                keyAlias = System.getenv("KEY_ALIAS")
                keyPassword = System.getenv("KEY_PASSWORD")
            }
        }
    }$1`);
  g = g.replace(/(release\s*\{\s*\n)(\s*minifyEnabled)/, `$1            if (System.getenv("KEYSTORE_PATH")) {
                signingConfig = signingConfigs.release
            }
$2`);
}
if (!g.includes('signingConfig = signingConfigs.release')) throw new Error('Nie udało się dodać podpisu do build.gradle.');
writeFileSync(gradlePath, g);

// ikonka powiadomień (biała, rysowana wektorowo – wypełniona kura, jak na ikonie aplikacji)
const drawable = 'android/app/src/main/res/drawable';
mkdirSync(drawable, { recursive: true });
writeFileSync(`${drawable}/ic_stat_kurnik.xml`, `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp" android:height="24dp"
    android:viewportWidth="24" android:viewportHeight="24">
    <!-- wypełniona kura; oko jako otwór (evenOdd) -->
    <path android:fillColor="#FFFFFF" android:fillType="evenOdd" android:pathData="M6.5 8.5c-1 4 .5 8 4.5 9.5 3.5 1.2 7-.5 8.5-3.5 1-2 1-5 .5-9l-4 3.5c-1.5 1-3 .5-4-1V6.5a3 3 0 0 0-5.5-1.5Z M9.45 6.3a0.85 0.85 0 1 0-1.7 0a0.85 0.85 0 1 0 1.7 0Z"/>
    <path android:strokeColor="#FFFFFF" android:strokeLineCap="round" android:strokeLineJoin="round" android:strokeWidth="2" android:fillColor="#00000000" android:pathData="M6.5 8.5c-1 4 .5 8 4.5 9.5 3.5 1.2 7-.5 8.5-3.5 1-2 1-5 .5-9l-4 3.5c-1.5 1-3 .5-4-1V6.5a3 3 0 0 0-5.5-1.5Z"/>
    <path android:strokeColor="#FFFFFF" android:strokeLineCap="round" android:strokeLineJoin="round" android:strokeWidth="1.6" android:fillColor="#FFFFFF" android:pathData="M6.5 6 4 7.5l2.5.5Z"/>
    <path android:strokeColor="#FFFFFF" android:strokeLineCap="round" android:strokeLineJoin="round" android:strokeWidth="2" android:fillColor="#00000000" android:pathData="M8.5 3.5l1-1.5 1 1.5 1-1.5"/>
    <path android:strokeColor="#FFFFFF" android:strokeLineCap="round" android:strokeLineJoin="round" android:strokeWidth="2" android:fillColor="#00000000" android:pathData="M10.5 18.5V21H9M15 18.5V21h-1.5"/>
</vector>
`);

// Ikona aplikacji: wektor zamiast obrazków z capacitor-assets (te są małe i rozmyte). Jedna wypełniona kura na zielonym
// tle, z marginesem wewnątrz bezpiecznej strefy (koło 66 dp), żeby nie wyglądała na ściśniętą w masce telefonu.
writeFileSync(`${drawable}/ic_kurnik_foreground.xml`, `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="108dp" android:height="108dp"
    android:viewportWidth="108" android:viewportHeight="108">
    <group android:translateX="24.36" android:translateY="25.82" android:scaleX="2.45" android:scaleY="2.45">
        <path android:fillColor="#FFDEA6" android:strokeColor="#FFDEA6" android:strokeWidth="2" android:strokeLineCap="round" android:strokeLineJoin="round" android:pathData="M6.5 8.5c-1 4 .5 8 4.5 9.5 3.5 1.2 7-.5 8.5-3.5 1-2 1-5 .5-9l-4 3.5c-1.5 1-3 .5-4-1V6.5a3 3 0 0 0-5.5-1.5Z"/>
        <path android:fillColor="#FFDEA6" android:strokeColor="#FFDEA6" android:strokeWidth="1.6" android:strokeLineCap="round" android:strokeLineJoin="round" android:pathData="M6.5 6 4 7.5l2.5.5Z"/>
        <path android:fillColor="#00000000" android:strokeColor="#FFDEA6" android:strokeWidth="2" android:strokeLineCap="round" android:strokeLineJoin="round" android:pathData="M8.5 3.5l1-1.5 1 1.5 1-1.5"/>
        <path android:fillColor="#00000000" android:strokeColor="#FFDEA6" android:strokeWidth="2" android:strokeLineCap="round" android:strokeLineJoin="round" android:pathData="M10.5 18.5V21H9M15 18.5V21h-1.5"/>
        <path android:fillColor="#2E6B36" android:pathData="M9.45 6.3a0.85 0.85 0 1 0-1.7 0a0.85 0.85 0 1 0 1.7 0Z"/>
        <path android:fillColor="#00000000" android:strokeColor="#2E6B36" android:strokeWidth="1.1" android:strokeLineCap="round" android:strokeLineJoin="round" android:pathData="M12.2 11.6c1.2 1.6 3 2.1 4.6 1.2"/>
    </group>
</vector>
`);
writeFileSync(`${drawable}/ic_kurnik_background.xml`, `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">
    <solid android:color="#2E6B36"/>
</shape>
`);
const adaptive = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@drawable/ic_kurnik_background"/>
    <foreground android:drawable="@drawable/ic_kurnik_foreground"/>
</adaptive-icon>
`;
mkdirSync('android/app/src/main/res/mipmap-anydpi-v26', { recursive: true });
writeFileSync('android/app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml', adaptive);
writeFileSync('android/app/src/main/res/mipmap-anydpi-v26/ic_launcher_round.xml', adaptive);

// Kopia do Dokumentów: na Androidzie 10 i starszych potrzebne uprawnienie do pamięci
const manifestPath = 'android/app/src/main/AndroidManifest.xml';
let m = readFileSync(manifestPath, 'utf8');
if (!m.includes('WRITE_EXTERNAL_STORAGE')) {
  m = m.replace('<uses-permission android:name="android.permission.INTERNET" />', `<uses-permission android:name="android.permission.INTERNET" />
    <uses-permission android:name="android.permission.READ_EXTERNAL_STORAGE" android:maxSdkVersion="32" />
    <uses-permission android:name="android.permission.WRITE_EXTERNAL_STORAGE" android:maxSdkVersion="29" />`);
}
if (!m.includes('requestLegacyExternalStorage')) {
  m = m.replace('<application', '<application\n        android:requestLegacyExternalStorage="true"');
}
if (!m.includes('WRITE_EXTERNAL_STORAGE') || !m.includes('requestLegacyExternalStorage')) throw new Error('Nie udało się dopisać uprawnień do AndroidManifest.xml.');
// Widżety: klasy Javy i zasoby z android-extra/ (nazwy ku_*, Kurnik*Widget* – nie nadpisują plików Capacitora).
if (!existsSync('android-extra')) throw new Error('Brak folderu android-extra/ (widżety).');
cpSync('android-extra/java', 'android/app/src/main/java', { recursive: true });
cpSync('android-extra/res', 'android/app/src/main/res', { recursive: true });
// Układy dla trybu ciemnego: te same, tylko obrazy trafiają do *_night (KurnikWidgets.java rysuje obie wersje).
mkdirSync('android/app/src/main/res/layout-night', { recursive: true });
for (const name of ['kurnik_widget_large', 'kurnik_widget_small']) {
  const day = readFileSync(`android-extra/res/layout/${name}.xml`, 'utf8');
  if (!day.includes('_day"')) throw new Error(`Brak obrazów *_day w ${name}.xml.`);
  writeFileSync(`android/app/src/main/res/layout-night/${name}.xml`, day.replace(/@\+id\/(ku_\w+)_day"/g, '@+id/$1_night"'));
}
const receivers = `
        <receiver android:name=".KurnikWidgetLarge" android:exported="true" android:label="@string/ku_large_label">
            <intent-filter>
                <action android:name="android.appwidget.action.APPWIDGET_UPDATE" />
                <action android:name="android.intent.action.TIME_SET" />
                <action android:name="android.intent.action.TIMEZONE_CHANGED" />
            </intent-filter>
            <meta-data android:name="android.appwidget.provider" android:resource="@xml/ku_widget_large" />
        </receiver>
        <receiver android:name=".KurnikWidgetSmall" android:exported="true" android:label="@string/ku_small_label">
            <intent-filter>
                <action android:name="android.appwidget.action.APPWIDGET_UPDATE" />
            </intent-filter>
            <meta-data android:name="android.appwidget.provider" android:resource="@xml/ku_widget_small" />
        </receiver>
`;
if (!m.includes('KurnikWidgetLarge')) m = m.replace(/(\n\s*<\/application>)/, receivers.trimEnd() + '$1');
if (!m.includes('KurnikWidgetSmall')) throw new Error('Nie udało się dopisać widżetów do AndroidManifest.xml.');
writeFileSync(manifestPath, m);

// Most aplikacja → widżet: wtyczka KurnikWidget musi być zarejestrowana przed super.onCreate.
const activityPath = 'android/app/src/main/java/pl/jakub009/kurnik/MainActivity.java';
if (!existsSync(activityPath)) throw new Error('Brak MainActivity.java – sprawdź appId w capacitor.config.json.');
let activity = readFileSync(activityPath, 'utf8');
if (!activity.includes('registerPlugin(KurnikWidgetPlugin.class)')) {
  if (/super\.onCreate\(savedInstanceState\);/.test(activity)) {
    activity = activity.replace(/(\n(\s*)super\.onCreate\(savedInstanceState\);)/, '\n$2registerPlugin(KurnikWidgetPlugin.class);$1');
  } else {
    activity = activity.replace(/public class MainActivity extends BridgeActivity \{\s*\}/, `public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(android.os.Bundle savedInstanceState) {
        registerPlugin(KurnikWidgetPlugin.class);
        super.onCreate(savedInstanceState);
    }
}`);
  }
}
if (!activity.includes('registerPlugin(KurnikWidgetPlugin.class)')) throw new Error('Nie udało się dopisać widżetu do MainActivity.java.');
writeFileSync(activityPath, activity);

console.log(`Android: wersja ${versionName} (${versionCode}), podpis, ikona, ikonka powiadomień i widżety gotowe.`);
