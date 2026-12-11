package br.com.kpturi.assistente;

import br.com.kpturi.assistente.call.KpturiCallPlugin;
import com.getcapacitor.Plugin;
import java.util.Collections;
import java.util.List;

/** Native plugins only this flavor has (apk: "Ligar e gravar"). */
final class FlavorPlugins {
    static final List<Class<? extends Plugin>> LIST = Collections.singletonList(KpturiCallPlugin.class);
    private FlavorPlugins() {}
}
