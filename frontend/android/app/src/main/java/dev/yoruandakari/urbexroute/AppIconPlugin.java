package dev.yoruandakari.urbexroute;

import android.content.ComponentName;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.Arrays;

/**
 * Dynamic Android launcher icon switcher backed by manifest <activity-alias> entries.
 *
 * <p>The aliases enter through LauncherActivity, so switching either alias leaves the main task
 * available for incoming shares. Apply a switch in {@link #handleOnStop()} as the launcher resumes.
 */
@CapacitorPlugin(name = "AppIcon")
public class AppIconPlugin extends Plugin {

    private static final String ICON_GLASS = "glass";
    private static final String ICON_FLAT = "flat";

    private static final String ALIAS_GLASS = ".LauncherGlass";
    private static final String ALIAS_FLAT = ".LauncherFlat";

    private static final String PREFS = "app-icon";
    private static final String KEY_LAST = "last";

    /** The icon chosen in the app but not yet committed to the package manager. */
    private String pendingIcon;

    @PluginMethod
    public void getIcon(PluginCall call) {
        Context context = getContext();
        if (context == null) {
            call.reject("Context unavailable");
            return;
        }
        JSObject result = new JSObject();
        result.put("icon", pendingIcon != null ? pendingIcon : resolveActiveIcon(context));
        result.put("supported", true);
        call.resolve(result);
    }

    @PluginMethod
    public void setIcon(PluginCall call) {
        Context context = getContext();
        if (context == null) {
            call.reject("Context unavailable");
            return;
        }

        String requested = call.getString("icon", "");
        if (!ICON_GLASS.equals(requested) && !ICON_FLAT.equals(requested)) {
            call.reject("Unsupported icon id: " + requested);
            return;
        }

        String current = pendingIcon != null ? pendingIcon : resolveActiveIcon(context);
        JSObject result = new JSObject();
        result.put("icon", requested);
        result.put("changed", !current.equals(requested));
        if (current.equals(requested)) {
            pendingIcon = null;
            result.put("applied", true);
            call.resolve(result);
            return;
        }

        // Commit the selection as the app leaves the foreground and the launcher updates its entries.
        pendingIcon = requested;
        remember(context, requested);
        result.put("applied", false);
        call.resolve(result);
    }

    @Override
    protected void handleOnStop() {
        super.handleOnStop();
        String icon = pendingIcon;
        Context context = getContext();
        if (icon == null || context == null) {
            return;
        }
        pendingIcon = null;
        applyAlias(context, icon);
    }

    private void applyAlias(Context context, String requested) {
        PackageManager pm = context.getPackageManager();
        String pkg = context.getPackageName();
        boolean flat = ICON_FLAT.equals(requested);
        ComponentName wanted = new ComponentName(pkg, pkg + (flat ? ALIAS_FLAT : ALIAS_GLASS));
        ComponentName other = new ComponentName(pkg, pkg + (flat ? ALIAS_GLASS : ALIAS_FLAT));
        int enabled = PackageManager.COMPONENT_ENABLED_STATE_ENABLED;
        int disabled = PackageManager.COMPONENT_ENABLED_STATE_DISABLED;
        int flags = PackageManager.DONT_KILL_APP;
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.setComponentEnabledSettings(Arrays.asList(
                    new PackageManager.ComponentEnabledSetting(wanted, enabled, flags),
                    new PackageManager.ComponentEnabledSetting(other, disabled, flags)
                ));
            } else {
                // Enable the new alias first so older launchers always have an entry.
                pm.setComponentEnabledSetting(wanted, enabled, flags);
                pm.setComponentEnabledSetting(other, disabled, flags);
            }
        } catch (RuntimeException ignored) {
            // PackageManager can reject component state changes.
        }
    }

    private void remember(Context context, String icon) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        prefs.edit().putString(KEY_LAST, icon).apply();
    }

    private String resolveActiveIcon(Context context) {
        PackageManager pm = context.getPackageManager();
        String pkg = context.getPackageName();
        int flatState = pm.getComponentEnabledSetting(new ComponentName(pkg, pkg + ALIAS_FLAT));
        int glassState = pm.getComponentEnabledSetting(new ComponentName(pkg, pkg + ALIAS_GLASS));
        boolean flat = flatState == PackageManager.COMPONENT_ENABLED_STATE_ENABLED;
        boolean glass = glassState == PackageManager.COMPONENT_ENABLED_STATE_ENABLED;
        if (flat && !glass) {
            return ICON_FLAT;
        }
        if (glass && !flat) {
            return ICON_GLASS;
        }
        // Both (a switch in flight) or neither (fresh install): the last choice wins.
        String last = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_LAST, ICON_GLASS);
        return ICON_FLAT.equals(last) ? ICON_FLAT : ICON_GLASS;
    }
}
