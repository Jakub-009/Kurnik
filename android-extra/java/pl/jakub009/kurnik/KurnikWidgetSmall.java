package pl.jakub009.kurnik;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;

/** Widżet 2×2: mieszanka. */
public class KurnikWidgetSmall extends AppWidgetProvider {
    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        KurnikWidgets.refreshAll(context);
    }

    @Override
    public void onDisabled(Context context) {
        KurnikWidgets.refreshAll(context);
    }
}
