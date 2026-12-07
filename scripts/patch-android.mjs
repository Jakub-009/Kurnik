// Dostosowuje wygenerowany projekt Androida (folder android/):
//  - numer i nazwa wersji (z package.json i numeru budowania),
//  - podpis wydania kluczem z sekretów GitHuba,
//  - ikonka powiadomień na pasku stanu (wypełniona kura) i ikona aplikacji jako wektor,
//  - uprawnienia do zapisu kopii w Dokumentach (Android 10 i starsze).
// Można uruchamiać wiele razy – zmiany nie dublują się.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';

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

// Ikona aplikacji: wektor zamiast obrazków z capacitor-assets. Te ostatnie są małe (192 px) i dodatkowo pomniejszone
// o 16,7%, przez co ikona na ekranie była mała i rozmyta. Wektor jest ostry przy każdej rozdzielczości;
// kurnik zajmuje tyle miejsca co na ikonie wersji z przeglądarki.
writeFileSync(`${drawable}/ic_kurnik_foreground.xml`, `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="108dp" android:height="108dp"
    android:viewportWidth="108" android:viewportHeight="108">
    <group android:translateX="10.890" android:translateY="10.890" android:scaleX="0.1684" android:scaleY="0.1684">
        <path android:fillColor="#00000000" android:strokeColor="#FAF7F0" android:strokeWidth="20" android:strokeLineCap="round" android:strokeLineJoin="round" android:pathData="M120,230 L256,132 L392,230"/>
        <path android:fillColor="#00000000" android:strokeColor="#FAF7F0" android:strokeWidth="20" android:strokeLineCap="round" android:strokeLineJoin="round" android:pathData="M166,230 L166,352 L346,352 L346,230"/>
        <group android:translateX="176.8" android:translateY="204.4" android:scaleX="6.6" android:scaleY="6.6">
            <path android:fillColor="#FFDEA6" android:strokeColor="#FFDEA6" android:strokeWidth="2" android:strokeLineCap="round" android:strokeLineJoin="round" android:pathData="M6.5 8.5c-1 4 .5 8 4.5 9.5 3.5 1.2 7-.5 8.5-3.5 1-2 1-5 .5-9l-4 3.5c-1.5 1-3 .5-4-1V6.5a3 3 0 0 0-5.5-1.5Z"/>
            <path android:fillColor="#FFDEA6" android:strokeColor="#FFDEA6" android:strokeWidth="1.6" android:strokeLineCap="round" android:strokeLineJoin="round" android:pathData="M6.5 6 4 7.5l2.5.5Z"/>
            <path android:fillColor="#00000000" android:strokeColor="#FFDEA6" android:strokeWidth="2" android:strokeLineCap="round" android:strokeLineJoin="round" android:pathData="M8.5 3.5l1-1.5 1 1.5 1-1.5"/>
            <path android:fillColor="#00000000" android:strokeColor="#FFDEA6" android:strokeWidth="2" android:strokeLineCap="round" android:strokeLineJoin="round" android:pathData="M10.5 18.5V21H9M15 18.5V21h-1.5"/>
            <path android:fillColor="#2E6B36" android:pathData="M9.45 6.3a0.85 0.85 0 1 0-1.7 0a0.85 0.85 0 1 0 1.7 0Z"/>
            <path android:fillColor="#00000000" android:strokeColor="#2E6B36" android:strokeWidth="1.1" android:strokeLineCap="round" android:strokeLineJoin="round" android:pathData="M12.2 11.6c1.2 1.6 3 2.1 4.6 1.2"/>
        </group>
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
writeFileSync(manifestPath, m);

console.log(`Android: wersja ${versionName} (${versionCode}), podpis, ikona i ikonka powiadomień gotowe.`);
