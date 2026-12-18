# Kurnik jako aplikacja Android (APK)

Ta sama aplikacja co w przeglądarce, spakowana jako plik APK – z powiadomieniami, kopią automatyczną w Dokumentach
i sprawdzaniem nowej wersji. Plik APK buduje automat na GitHubie (GitHub Actions), tak samo jak w Garażu.
Nie trzeba instalować Android Studio.

## Jednorazowe przygotowanie

### 1. Pliki w repozytorium
Wgraj do repozytorium nowe i zmienione pliki z paczki (te same ścieżki).

Foldery i pliki zaczynające się od kropki GitHub w przeglądarce czasem pomija, więc dwa pliki dodaj ręcznie:
**Add file → Create new file**, wpisz nazwę i wklej zawartość:

- `.github/workflows/android.yml`
- `.gitignore`

### 2. Sekrety (klucz do podpisywania)
Możesz użyć tego samego klucza co w Garażu – wtedy skopiuj te same cztery sekrety.
W repozytorium Kurnika: **Settings → Secrets and variables → Actions → New repository secret**:

| Nazwa | Co to jest |
|---|---|
| `KEYSTORE_BASE64` | klucz podpisu zapisany jako tekst (ten sam co w Garażu) |
| `KEYSTORE_PASSWORD` | hasło do klucza |
| `KEY_ALIAS` | `garaz` – nazwa z klucza Garażu, nie zmieniaj jej |
| `KEY_PASSWORD` | to samo hasło co wyżej |

Sekretów GitHub nie pokazuje po zapisaniu – wartości weź z pliku `SEKRETY-GitHub.txt` z Garażu.
Każda kolejna wersja Kurnika musi być podpisana tym samym kluczem – bez niego nowej wersji nie da się
zainstalować na starą, a odinstalowanie usuwa dane. Nie wgrywaj klucza do repozytorium.

## Budowanie APK

1. Zakładka **Actions → Android APK → Run workflow → Run workflow**.
2. Po ok. 5–10 minutach zielony znaczek = gotowe. Najpierw przechodzą testy obliczeń – jeśli któryś nie przejdzie, APK nie powstanie.
3. Plik jest w zakładce **Releases** jako `Kurnik-2.0.0-N.apk`.

Jeśli coś pójdzie nie tak (czerwony znaczek), otwórz przebieg, kliknij czerwony krok i skopiuj ostatnie linijki błędu.

## Instalacja na telefonie (Samsung)

1. Na telefonie otwórz stronę **Releases** repozytorium i pobierz plik `.apk`.
2. Otwórz pobrany plik. Telefon zapyta o zgodę na instalację z Chrome – zezwól.
3. Jeśli Samsung zablokuje instalację: **Ustawienia → Bezpieczeństwo i prywatność → Blokada automatyczna** – wyłącz na czas instalacji.
4. Jeśli Play Protect ostrzeże o nieznanej aplikacji: **Więcej szczegółów → Zainstaluj mimo to**.
5. Przy pierwszym uruchomieniu zgódź się na powiadomienia.

## Przeniesienie danych z wersji w przeglądarce

Aplikacja ma osobną pamięć niż Chrome, więc dane przenosisz raz:

1. W Kurniku w Chrome: **Ustawienia → Zrób kopię** (albo „Pobierz plik kopii”).
2. W aplikacji: **Ustawienia → Wczytaj kopię** → wybierz ten plik.

Potem wpisuj już tylko w aplikacji. Wersja w przeglądarce działa dalej, ale to druga, osobna kopia danych.

## Powiadomienia

Ustawienia → Powiadomienia. Przychodzi **najwyżej jedno dziennie** (o wybranej godzinie, domyślnie 8:00),
ze wszystkimi sprawami z tego dnia. Dotknięcie otwiera właściwy ekran.

- **Mieszanka się kończy** – 2 dni wcześniej i w dniu, w którym według Kurnika powinna się skończyć.
- **Zapasy składników** – gdy zapasu zostanie na mniej dni niż próg z Ustawień (domyślnie 30) i w dniu, gdy się skończy.
- **Inkubacja** – 18. dzień (mogą się zacząć klucie) i 21. dzień.
- **Kopia poza telefonem** – gdy przez 30 dni nie było kopii na Dysk, mailem itp.
- **Wpisz jajka** – codziennie o osobnej godzinie (domyślnie 19:00), tylko gdy dzień nie jest wpisany. **Domyślnie wyłączone.**

Prognozy zmieniają się z każdym wpisem, więc po każdym zapisie i otwarciu aplikacji lista przypomnień układa się od nowa.
Przypomnienia mogą przyjść kilkanaście minut po ustawionej godzinie – Android grupuje je, żeby oszczędzać baterię.

## Widżety (od wersji 2.3.0)

Przytrzymaj puste miejsce na ekranie głównym → **Widżety → Kurnik**:

- **Mieszanka i jaja** (4×2): „silos” z poziomem mieszanki, ile zostało, do kiedy wystarczy, jaja dziś;
  bursztynowe jajko z plusem otwiera wpis jaj na dziś, reszta widżetu – Start.
- **Mieszanka** (2×2): silos, ile zostało i do kiedy wystarczy; dotknięcie otwiera Mieszankę.

Widżet liczy zapas na kolejne dni tak jak aplikacja, więc po północy pokazuje aktualny stan, nawet gdy Kurnik nie był
otwierany. Po zainstalowaniu nowej wersji otwórz raz aplikację – do tego czasu widżet pokazuje „Otwórz Kurnik”.
Kolory zmieniają się razem z trybem ciemnym telefonu (nie z ustawieniem motywu w aplikacji).

Kod: `src/widget.js` (teksty dla widżetu), `android-extra/` (część Androida, kopiowana przy budowaniu przez
`scripts/patch-android.mjs`; czcionka to podzbiór Google Sans z `fonts/`).

## Kopia automatyczna

Przy otwarciu aplikacji, jeśli od poprzedniej minęło 7 dni, zapisuje się plik w **Dokumenty/Kurnik**
(4 ostatnie pliki). Ten plik zostaje nawet po odinstalowaniu aplikacji – po ponownej instalacji
wczytasz go przez **Ustawienia → Wczytaj kopię**. Nie chroni przed zgubieniem telefonu – od tego jest
„Zrób kopię” (Dysk Google, mail).

## Sprawdzanie aktualizacji

Aplikacja raz na 12 godzin sprawdza na GitHubie (zakładka Releases), czy jest nowszy APK.
Jeśli tak – na Starcie pojawia się „Jest Kurnik …” z odnośnikiem Pobierz. Można też sprawdzić ręcznie
na dole Ustawień. Repozytorium musi być publiczne.

## Aktualizacja aplikacji

1. Wgraj zmienione pliki do repozytorium.
2. Zmień numer wersji w trzech miejscach na ten sam, np. `2.0.1`: `package.json` (`"version"`),
   `src/app.js` (`const version`) i `sw.js` (`VERSION`). Budowanie sprawdza, czy są równe.
3. **Actions → Android APK → Run workflow**.
4. Pobierz nowy APK i zainstaluj na starą wersję – dane zostają.

Poprawki samych tekstów (`ui/texts.js`) w aplikacji też wymagają nowego APK – najlepiej zbierać je do większej wersji.
