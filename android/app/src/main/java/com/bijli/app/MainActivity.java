package com.bijli.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        // The bill copy's "Print / Save PDF" button.
        registerPlugin(BillPrintPlugin.class);
    }
}
