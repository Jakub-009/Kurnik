package pl.jakub009.kurnik;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;

/** Widżet 4×2: mieszanka i jaja dziś, przycisk-jajko. Odbiera też odświeżenie po północy. */
public class KurnikWidgetLarge extends AppWidgetProvider {
    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        KurnikWidgets.refreshAll(context);
    }

    @Override
    public void onAppWidgetOptionsChanged(Context context, AppWidgetManager manager, int id, Bundle options) {
        KurnikWidgets.refreshAll(context);
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        super.onReceive(context, intent);
        String action = intent.getAction();
        if (KurnikWidgets.ACTION_TICK.equals(action) || Intent.ACTION_TIME_CHANGED.equals(action)
                || Intent.ACTION_TIMEZONE_CHANGED.equals(action)) {
            KurnikWidgets.refreshAll(context);
        }
    }

    @Override
    public void onDisabled(Context context) {
        KurnikWidgets.refreshAll(context);
    }
}
