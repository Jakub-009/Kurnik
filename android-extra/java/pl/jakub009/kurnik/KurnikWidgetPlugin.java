package pl.jakub009.kurnik;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Most aplikacja → widżet: zapisuje dane dnia (src/widget.js) i odświeża widżety. */
@CapacitorPlugin(name = "KurnikWidget")
public class KurnikWidgetPlugin extends Plugin {
    @PluginMethod
    public void update(PluginCall call) {
        String snapshot = call.getString("snapshot");
        if (snapshot == null) {
            call.reject("Brak danych widżetu");
            return;
        }
        KurnikWidgets.save(getContext(), snapshot);
        call.resolve();
    }
}
