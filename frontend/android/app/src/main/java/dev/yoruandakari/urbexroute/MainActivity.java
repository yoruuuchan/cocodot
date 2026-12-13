package dev.yoruandakari.urbexroute;

import android.content.Intent;
import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(GlassHapticsPlugin.class);
        registerPlugin(AppIconPlugin.class);
        registerPlugin(CocoDotNativePlugin.class);
        registerPlugin(AospLocationPlugin.class);
        registerPlugin(ShareInboxPlugin.class);
        captureShare(getIntent());
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        captureShare(intent);
        super.onNewIntent(intent);
    }

    private void captureShare(Intent intent) {
        if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction())) return;
        ShareInboxPlugin.capture(getApplicationContext(), new Intent(intent));
        // BridgeActivity also dispatches the launch intent, and Android can recreate this Activity.
        intent.setAction(null);
        intent.replaceExtras((Bundle) null);
        intent.setClipData(null);
    }
}
