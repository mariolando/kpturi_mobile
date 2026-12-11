package br.com.kpturi.assistente;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.Plugin;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        for (Class<? extends Plugin> plugin : FlavorPlugins.LIST) registerPlugin(plugin);
        super.onCreate(savedInstanceState);
    }
}
