package dev.yoruandakari.urbexroute;

import android.Manifest;
import android.annotation.SuppressLint;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.location.LocationRequest;
import android.os.Build;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.Settings;
import androidx.annotation.RequiresApi;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.TimeUnit;

@CapacitorPlugin(
    name = "AospLocation",
    permissions = {
        @Permission(
            alias = "location",
            strings = { Manifest.permission.ACCESS_COARSE_LOCATION, Manifest.permission.ACCESS_FINE_LOCATION }
        ),
        @Permission(alias = "coarseLocation", strings = { Manifest.permission.ACCESS_COARSE_LOCATION })
    }
)
public class AospLocationPlugin extends Plugin {

    private static final long DEFAULT_TIMEOUT_MS = 10_000;
    private static final long FUSED_HEAD_START_MS = 750;
    private static final float PRECISE_ACCURACY_METERS = 150;
    private static final String[] FALLBACK_PROVIDERS = { LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER };
    private static final String DENIED = "定位权限未授予，请在系统应用权限中开启位置权限，或在地图上选点";
    private static final String DISABLED = "系统定位服务未开启，请在手机设置中打开位置信息";
    private static final String TIMED_OUT = "获取当前位置超时，请到开阔处重试或在地图上选点";
    private static final String UNAVAILABLE = "设备暂时没有可用的定位来源，请在地图上选点";

    private final Handler main = new Handler(Looper.getMainLooper());
    // Requests, provider callbacks and bridge teardown are serialized on the main looper.
    private final Set<PositionRequest> requests = new HashSet<>();
    private boolean destroyed;

    // Capacitor's inherited checkPermissions/requestPermissions bridge the two aliases above.
    @PluginMethod
    public void getCurrentPosition(PluginCall call) {
        long timeout = call.getData().optLong("timeout", DEFAULT_TIMEOUT_MS);
        if (timeout <= 0) {
            call.reject(TIMED_OUT, "LOCATION_TIMEOUT");
            return;
        }
        long maximumAge = Math.max(0, call.getData().optLong("maximumAge", 0));
        long earliestFix = SystemClock.elapsedRealtimeNanos() - TimeUnit.MILLISECONDS.toNanos(maximumAge);
        long startedAt = SystemClock.uptimeMillis();
        long deadline = startedAt + Math.min(timeout, Long.MAX_VALUE - startedAt);
        boolean highAccuracy = Boolean.TRUE.equals(call.getBoolean("enableHighAccuracy", false));

        main.post(() -> {
            LocationManager manager = getContext().getSystemService(LocationManager.class);
            if (destroyed || manager == null) {
                call.reject(UNAVAILABLE, "LOCATION_UNAVAILABLE");
            } else {
                new PositionRequest(call, manager, deadline, earliestFix, highAccuracy).start();
            }
        });
    }

    @Override
    protected void handleOnDestroy() {
        destroyed = true;
        for (PositionRequest request : new ArrayList<>(requests)) {
            request.reject(UNAVAILABLE, "LOCATION_UNAVAILABLE");
        }
        super.handleOnDestroy();
    }

    private boolean hasLocationPermission() {
        return getPermissionState("coarseLocation") == PermissionState.GRANTED;
    }

    private boolean isLocationEnabled(LocationManager manager) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            return manager.isLocationEnabled();
        }
        return Settings.Secure.getInt(getContext().getContentResolver(), Settings.Secure.LOCATION_MODE, 0) != 0;
    }

    @SuppressLint("MissingPermission")
    private final class PositionRequest implements LocationListener {
        private final PluginCall call;
        private final LocationManager manager;
        private final long deadline;
        private final long earliestFix;
        private final boolean preferAccurate;
        private final Runnable timeout = this::finishAtDeadline;
        private final Runnable fallback = this::startFallback;
        private CancellationSignal fusedSignal;
        private boolean fallbackStarted;
        private boolean listening;
        private boolean finished;
        private Location best;

        PositionRequest(PluginCall call, LocationManager manager, long deadline, long earliestFix, boolean highAccuracy) {
            this.call = call;
            this.manager = manager;
            this.deadline = deadline;
            this.earliestFix = earliestFix;
            this.preferAccurate = highAccuracy && getPermissionState("location") == PermissionState.GRANTED;
        }

        void start() {
            if (!checkLocationState()) return;
            if (deadlineReached()) {
                finishAtDeadline();
                return;
            }

            requests.add(this);
            main.postAtTime(timeout, deadline);
            boolean fusedEnabled = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
                && manager.isProviderEnabled(LocationManager.FUSED_PROVIDER);
            if (fusedEnabled) readCachedFix(LocationManager.FUSED_PROVIDER);
            for (String provider : FALLBACK_PROVIDERS) {
                if (manager.isProviderEnabled(provider)) readCachedFix(provider);
            }

            if (deadlineReached()) {
                finishAtDeadline();
            } else if (hasGoodFix()) {
                resolve();
            } else if (fusedEnabled && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && startFused()) {
                // A broken or slow fused provider only gets a short head start.
                main.postDelayed(fallback, Math.min(FUSED_HEAD_START_MS, (deadline - SystemClock.uptimeMillis()) / 2));
            } else {
                startFallback();
            }
        }

        @RequiresApi(Build.VERSION_CODES.S)
        private boolean startFused() {
            CancellationSignal signal = new CancellationSignal();
            try {
                LocationRequest request = new LocationRequest.Builder(0)
                    .setQuality(preferAccurate ? LocationRequest.QUALITY_HIGH_ACCURACY : LocationRequest.QUALITY_BALANCED_POWER_ACCURACY)
                    .setDurationMillis(Math.max(1, deadline - SystemClock.uptimeMillis()))
                    .build();
                manager.getCurrentLocation(LocationManager.FUSED_PROVIDER, request, signal, main::post, location -> {
                    fusedSignal = null;
                    onLocationChanged(location);
                    if (!finished) startFallback();
                });
                fusedSignal = signal;
                return true;
            } catch (IllegalArgumentException | SecurityException ignored) {
                return false;
            }
        }

        private void startFallback() {
            if (finished || fallbackStarted || !checkLocationState()) return;
            if (deadlineReached()) {
                finishAtDeadline();
                return;
            }
            fallbackStarted = true;
            main.removeCallbacks(fallback);
            for (String provider : FALLBACK_PROVIDERS) {
                if (!manager.isProviderEnabled(provider)) continue;
                try {
                    manager.requestLocationUpdates(provider, 0L, 0f, this, main.getLooper());
                    listening = true;
                } catch (IllegalArgumentException | SecurityException ignored) {
                    // Provider disappeared, or this ROM requires fine permission for it.
                }
            }
            if (!listening && fusedSignal == null) {
                if (best != null) resolve();
                else reject(UNAVAILABLE, "LOCATION_UNAVAILABLE");
            }
        }

        private void readCachedFix(String provider) {
            try {
                keepBetterFix(manager.getLastKnownLocation(provider));
            } catch (IllegalArgumentException | SecurityException ignored) {
                // Other providers may still be available, including with approximate permission.
            }
        }

        @Override
        public void onLocationChanged(Location location) {
            if (finished) return;
            if (deadlineReached()) {
                finishAtDeadline();
                return;
            }
            keepBetterFix(location);
            if (hasGoodFix() && checkLocationState()) resolve();
        }

        @Override
        public void onProviderDisabled(String provider) {
            if (!finished) checkLocationState();
        }

        @Override
        public void onProviderEnabled(String provider) {}

        @Override
        public void onStatusChanged(String provider, int status, Bundle extras) {}

        private void keepBetterFix(Location location) {
            if (
                location == null || location.getElapsedRealtimeNanos() < earliestFix
                || !Double.isFinite(location.getLatitude()) || Math.abs(location.getLatitude()) > 90
                || !Double.isFinite(location.getLongitude()) || Math.abs(location.getLongitude()) > 180
                || !location.hasAccuracy() || !Float.isFinite(location.getAccuracy()) || location.getAccuracy() < 0
            ) {
                return;
            }
            if (
                best == null || location.getAccuracy() < best.getAccuracy()
                || (location.getAccuracy() == best.getAccuracy() && location.getElapsedRealtimeNanos() > best.getElapsedRealtimeNanos())
            ) {
                best = location;
            }
        }

        private boolean hasGoodFix() {
            return best != null && (!preferAccurate || best.getAccuracy() <= PRECISE_ACCURACY_METERS);
        }

        private boolean deadlineReached() {
            return SystemClock.uptimeMillis() >= deadline;
        }

        private boolean checkLocationState() {
            if (!hasLocationPermission()) {
                reject(DENIED, "LOCATION_PERMISSION_DENIED");
                return false;
            }
            if (!isLocationEnabled(manager)) {
                reject(DISABLED, "LOCATION_DISABLED");
                return false;
            }
            return true;
        }

        private void finishAtDeadline() {
            if (finished || !checkLocationState()) return;
            if (best != null) resolve();
            else reject(TIMED_OUT, "LOCATION_TIMEOUT");
        }

        private void resolve() {
            finish();
            JSObject coords = new JSObject();
            coords.put("latitude", best.getLatitude());
            coords.put("longitude", best.getLongitude());
            coords.put("accuracy", best.getAccuracy());
            JSObject result = new JSObject();
            result.put("coords", coords);
            result.put("timestamp", best.getTime());
            call.resolve(result);
        }

        private void reject(String message, String code) {
            finish();
            call.reject(message, code);
        }

        private void finish() {
            finished = true;
            main.removeCallbacks(timeout);
            main.removeCallbacks(fallback);
            if (fusedSignal != null) fusedSignal.cancel();
            if (listening) manager.removeUpdates(this);
            requests.remove(this);
        }
    }
}
