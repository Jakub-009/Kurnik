package pl.jakub009.kurnik;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RectF;
import android.graphics.Typeface;
import android.net.Uri;
import android.widget.RemoteViews;
import java.time.LocalDate;
import java.time.ZoneId;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Widżety Kurnika (wariant A): „silos” z poziomem mieszanki, ile zostało, do kiedy wystarczy i jaja dziś.
 * 4×2: silos | mieszanka, linia, jaja dziś + przycisk-jajko (wpis jaj na dziś). 2×2: silos | mieszanka.
 * Zieleń = mieszanka, bursztyn = jaja.
 *
 * Silos i teksty są rysowane jako obrazy (Google Sans jak w aplikacji), osobno dla trybu jasnego (*_day, layout/)
 * i ciemnego (*_night, layout-night/ tworzony przy budowaniu przez scripts/patch-android.mjs). Launcher sam
 * wybiera układ według trybu telefonu. Aplikacja po każdym zapisie przysyła gotowe teksty na dziś i kolejne dni
 * (src/widget.js). Podgląd projektu: ten sam rysunek w Skia, obrazki ku_preview_* w wyborze widżetów.
 */
final class KurnikWidgets {
    static final String ACTION_TICK = "pl.jakub009.kurnik.WIDGET_TICK";
    private static final String PREFS = "kurnik_widget";
    private static final String KEY = "snapshot";

    // Kolory: [jasny, ciemny] – jak w styles/tokens.css aplikacji.
    private static final int[] INK = {0xFF1C1C17, 0xFFECEBE3};
    private static final int[] MUTED = {0xFF6B6A60, 0xFFA4A598};
    private static final int[] GREEN = {0xFF2E6B36, 0xFF8FD18F};
    private static final int[] TRACK = {0xFFD5E4CE, 0xFF2C3B2B};
    private static final int[] AMBER = {0xFFC9772B, 0xFFF2A96B};
    private static final int[] LOW = {0xFFBA1A1A, 0xFFFFB4AB};
    private static final int[] BG = {0xFFF3EFE6, 0xFF1E211D};

    private KurnikWidgets() {}

    /** Dzień do pokazania. */
    static final class Day {
        String mix = "—";
        String mixNum = "—";
        String mixUnit = "";
        String of = "";
        String until = "Otwórz Kurnik";
        String untilShort = "Otwórz Kurnik";
        String days = "";
        String eggs = "–";
        String label = "Kurnik";
        float level = 0f;
        boolean low = false;
    }

    static void save(Context context, String json) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY, json).apply();
        refreshAll(context);
    }

    static void refreshAll(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        int[] large = manager.getAppWidgetIds(new ComponentName(context, KurnikWidgetLarge.class));
        int[] small = manager.getAppWidgetIds(new ComponentName(context, KurnikWidgetSmall.class));
        if (large.length == 0 && small.length == 0) {
            cancelTick(context);
            return;
        }
        Day day = today(context);
        Art art = new Art(context);
        if (large.length > 0) {
            RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.kurnik_widget_large);
            // W danym układzie jest tylko wersja jasna albo ciemna – brakujący widok launcher pomija.
            views.setImageViewBitmap(R.id.ku_silo_day, art.silo(day, 0, 62));
            views.setImageViewBitmap(R.id.ku_silo_night, art.silo(day, 1, 62));
            views.setImageViewBitmap(R.id.ku_text_day, art.textLarge(day, 0));
            views.setImageViewBitmap(R.id.ku_text_night, art.textLarge(day, 1));
            views.setImageViewBitmap(R.id.ku_eggs_day, art.eggsLine(day, 0));
            views.setImageViewBitmap(R.id.ku_eggs_night, art.eggsLine(day, 1));
            views.setContentDescription(android.R.id.background, day.label);
            views.setOnClickPendingIntent(android.R.id.background, open(context, "start"));
            views.setOnClickPendingIntent(R.id.ku_egg_button, open(context, "eggs"));
            for (int id : large) manager.updateAppWidget(id, views);
        }
        if (small.length > 0) {
            RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.kurnik_widget_small);
            views.setImageViewBitmap(R.id.ku_silo_day, art.silo(day, 0, 48));
            views.setImageViewBitmap(R.id.ku_silo_night, art.silo(day, 1, 48));
            views.setImageViewBitmap(R.id.ku_text_day, art.textSmall(day, 0));
            views.setImageViewBitmap(R.id.ku_text_night, art.textSmall(day, 1));
            views.setContentDescription(android.R.id.background, day.label);
            views.setOnClickPendingIntent(android.R.id.background, open(context, "feed"));
            for (int id : small) manager.updateAppWidget(id, views);
        }
        scheduleTick(context);
    }

    // ───────────── dane ─────────────

    static Day today(Context context) {
        Day day = new Day();
        SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String json = prefs.getString(KEY, null);
        if (json == null) return day;
        try {
            JSONArray days = new JSONObject(json).getJSONArray("days");
            String today = LocalDate.now().toString();
            JSONObject chosen = null;
            // Dzisiejszy dzień; gdy go nie ma – ostatni wcześniejszy.
            for (int i = 0; i < days.length(); i++) {
                JSONObject row = days.getJSONObject(i);
                String date = row.optString("date");
                if (date.compareTo(today) <= 0) chosen = row;
                if (date.equals(today)) break;
            }
            if (chosen == null && days.length() > 0) chosen = days.getJSONObject(0);
            if (chosen == null) return day;
            day.mix = text(chosen, "mix", day.mix);
            day.mixNum = text(chosen, "mixNum", day.mixNum);
            day.mixUnit = text(chosen, "mixUnit", "");
            day.of = text(chosen, "of", "");
            day.until = text(chosen, "until", "");
            day.untilShort = text(chosen, "untilShort", "");
            day.days = text(chosen, "days", "");
            day.eggs = text(chosen, "eggs", day.eggs);
            day.label = text(chosen, "label", day.label);
            day.level = (float) chosen.optDouble("level", 0);
            day.low = chosen.optBoolean("low", false);
        } catch (Exception ignored) {
            // uszkodzone dane – zostaje widok „Otwórz Kurnik”
        }
        return day;
    }

    private static String text(JSONObject row, String key, String fallback) {
        return row.optString(key, fallback).replace('\u202F', '\u00A0');
    }

    // ───────────── rysowanie ─────────────

    /** Rysunki widżetu. Rozmiary w dp, jak w projekcie (podgląd w Skia). theme: 0 jasny, 1 ciemny. */
    static final class Art {
        private final float dp;
        private final int densityDpi;
        private final Typeface regular;
        private final Typeface medium;

        Art(Context context) {
            this.dp = context.getResources().getDisplayMetrics().density;
            this.densityDpi = context.getResources().getDisplayMetrics().densityDpi;
            this.regular = font(context, R.font.ku_sans_regular, Typeface.NORMAL);
            this.medium = font(context, R.font.ku_sans_medium, Typeface.BOLD);
        }

        private static Typeface font(Context context, int id, int fallbackStyle) {
            try {
                return context.getResources().getFont(id);
            } catch (Exception e) {
                return Typeface.create(Typeface.SANS_SERIF, fallbackStyle);
            }
        }

        private Canvas canvas(Bitmap bitmap) {
            Canvas canvas = new Canvas(bitmap);
            canvas.scale(dp, dp);
            return canvas;
        }

        private Bitmap bitmap(float widthDp, float heightDp) {
            Bitmap bitmap = Bitmap.createBitmap(Math.round(widthDp * dp), Math.round(heightDp * dp), Bitmap.Config.ARGB_8888);
            bitmap.setDensity(densityDpi);
            return bitmap;
        }

        private static Paint fill(int color) {
            Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
            paint.setColor(color);
            return paint;
        }

        private Paint text(Typeface face, float sizeDp, int color, String value, float maxWidthDp) {
            Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.SUBPIXEL_TEXT_FLAG);
            paint.setTypeface(face);
            paint.setTextSize(sizeDp);
            paint.setColor(color);
            float width = paint.measureText(value);
            if (width > maxWidthDp) paint.setTextSize(sizeDp * maxWidthDp / width);
            return paint;
        }

        /** Silos 62 (lub 48) × 162 dp: zaokrąglony pojemnik, poziom mieszanki od dołu, trzy kreski podziałki. */
        Bitmap silo(Day day, int theme, float widthDp) {
            float w = widthDp, h = 162;
            Bitmap bitmap = bitmap(w, h);
            Canvas canvas = canvas(bitmap);
            Path shape = new Path();
            float r = w / 2.6f;
            shape.addRoundRect(new RectF(0, 0, w, h), r, r, Path.Direction.CW);
            canvas.clipPath(shape);
            canvas.drawRect(0, 0, w, h, fill(TRACK[theme]));
            float level = h * clamp(day.level);
            canvas.drawRect(0, h - level, w, h, fill(GREEN[theme]));
            Paint tick = fill(BG[theme]);
            tick.setAlpha(178);
            for (float q : new float[] {.25f, .5f, .75f}) {
                canvas.drawRoundRect(new RectF(w - 12, h * q, w - 5, h * q + 2), 1, 1, tick);
            }
            return bitmap;
        }

        /** Blok mieszanki 4×2 (240 × 92 dp): etykieta, ile zostało „z …”, do kiedy wystarczy. */
        Bitmap textLarge(Day day, int theme) {
            Bitmap bitmap = bitmap(240, 92);
            Canvas canvas = canvas(bitmap);
            canvas.drawText("Pozostała mieszanka", 0, 15, text(regular, 13, MUTED[theme], "Pozostała mieszanka", 240));
            Paint big = text(medium, 40, INK[theme], day.mix, 160);
            canvas.drawText(day.mix, -1.5f, 58, big);
            if (!day.of.isEmpty()) {
                canvas.drawText(day.of, big.measureText(day.mix) + 8, 58, text(regular, 14, MUTED[theme], day.of, 72));
            }
            canvas.drawText(day.until, 0, 84, text(medium, 15, day.low ? LOW[theme] : GREEN[theme], day.until, 240));
            return bitmap;
        }

        /** Wiersz jaj 4×2 (150 × 44 dp): bursztynowe jajko, „Jaja dziś”, liczba (– bez wpisu). */
        Bitmap eggsLine(Day day, int theme) {
            Bitmap bitmap = bitmap(150, 44);
            Canvas canvas = canvas(bitmap);
            canvas.save();
            canvas.translate(1, 12);
            canvas.scale(18f / 24, 18f / 24);
            canvas.drawPath(egg(), fill(AMBER[theme]));
            canvas.restore();
            canvas.drawText("Jaja dziś", 26, 27, text(regular, 14, MUTED[theme], "Jaja dziś", 64));
            canvas.drawText(day.eggs, 92, 28, text(medium, 20, INK[theme], day.eggs, 56));
            return bitmap;
        }

        /** Kolumna 2×2 (84 × 140 dp): „Mieszanka”, liczba, jednostka, „do 27.12”, ile dni. */
        Bitmap textSmall(Day day, int theme) {
            Bitmap bitmap = bitmap(84, 140);
            Canvas canvas = canvas(bitmap);
            canvas.drawText("Mieszanka", 0, 14, text(regular, 12, MUTED[theme], "Mieszanka", 84));
            canvas.drawText(day.mixNum, -1, 52, text(medium, 34, INK[theme], day.mixNum, 84));
            canvas.drawText(day.mixUnit, 0, 70, text(regular, 13, MUTED[theme], day.mixUnit, 84));
            canvas.drawText(day.untilShort, 0, 118, text(medium, 12.5f, day.low ? LOW[theme] : GREEN[theme], day.untilShort, 84));
            if (!day.days.isEmpty()) canvas.drawText(day.days, 0, 135, text(regular, 12, MUTED[theme], day.days, 84));
            return bitmap;
        }

        /** Jajko w siatce 24 × 24 (to samo co res/drawable/ku_egg_button.xml). */
        private static Path egg() {
            Path path = new Path();
            path.moveTo(12, 2);
            path.cubicTo(17.5f, 2, 21, 10, 21, 15);
            path.cubicTo(21, 20.5f, 17, 23, 12, 23);
            path.cubicTo(7, 23, 3, 20.5f, 3, 15);
            path.cubicTo(3, 10, 6.5f, 2, 12, 2);
            path.close();
            return path;
        }
    }

    private static float clamp(float value) {
        return Float.isNaN(value) ? 0f : Math.max(0f, Math.min(1f, value));
    }

    // ───────────── otwieranie aplikacji ─────────────

    private static PendingIntent open(Context context, String target) {
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse("kurnik://" + target), context, MainActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        return PendingIntent.getActivity(context, target.hashCode(), intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    // ───────────── odświeżenie po północy ─────────────

    private static PendingIntent tick(Context context) {
        Intent intent = new Intent(context, KurnikWidgetLarge.class).setAction(ACTION_TICK);
        return PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static void scheduleTick(Context context) {
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        if (alarms == null) return;
        long at = LocalDate.now().plusDays(1).atStartOfDay(ZoneId.systemDefault()).toInstant().toEpochMilli() + 60_000L;
        // Bez budzenia telefonu: przy wygaszonym ekranie odświeży się, gdy ekran się włączy.
        alarms.set(AlarmManager.RTC, at, tick(context));
    }

    private static void cancelTick(Context context) {
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        if (alarms != null) alarms.cancel(tick(context));
    }
}
