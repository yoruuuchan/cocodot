package dev.yoruandakari.urbexroute;

import android.content.ComponentName;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Dynamic Android launcher icon switcher backed by manifest <activity-alias> entries.
 *
 * <p>Disabling the alias a running task was started through finishes that task, and the launcher
 * only re-reads the package state as it resumes. So a switch is recorded at once and committed in
 * {@link #handleOnStop()}: by the time the old alias is disabled the task is already leaving, the
 * app is not killed, and the launcher redraws its entry with the new icon as it comes back. No app
 * data is touched.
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

        // Recorded now, committed as the app leaves the foreground: disabling the alias this task
        // was started through would finish it, and the launcher only re-reads the package state
        // when it resumes — which is exactly when onStop() runs.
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
        if (setAlias(context, icon, true)) {
            setAlias(context, icon, false);
        }
    }

    /**
     * Turns the alias for {@code requested} on, or the other one off. The caller orders the two so
     * a launcher entry always exists.
     */
    private boolean setAlias(Context context, String requested, boolean enableWanted) {
        PackageManager pm = context.getPackageManager();
        String pkg = context.getPackageName();
        String wanted = ICON_FLAT.equals(requested) ? ALIAS_FLAT : ALIAS_GLASS;
        String other = ICON_FLAT.equals(requested) ? ALIAS_GLASS : ALIAS_FLAT;
        String target = enableWanted ? wanted : other;
        int state = enableWanted
            ? PackageManager.COMPONENT_ENABLED_STATE_ENABLED
            : PackageManager.COMPONENT_ENABLED_STATE_DISABLED;
        try {
            pm.setComponentEnabledSetting(new ComponentName(pkg, pkg + target), state, PackageManager.DONT_KILL_APP);
            return true;
        } catch (Throwable ignored) {
            return false;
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
