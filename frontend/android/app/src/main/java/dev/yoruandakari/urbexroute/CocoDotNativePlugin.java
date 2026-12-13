package dev.yoruandakari.urbexroute;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.ParcelFileDescriptor;
import android.provider.MediaStore;
import android.provider.Settings;
import android.util.Base64;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * CocoDot Android native bridge plugin:
 * - saveImageToGallery: writes images into Pictures/CocoDot/ via MediaStore (API 29+) or
 *   checked external storage fallback (API 26-28), resolving only after verified disk commit.
 * - openAppSettings: opens Android system application details settings for this package.
 * - openExternalUrl: launches allowlisted external URLs via system ACTION_VIEW without
 *   navigating or hijacking the Capacitor WebView.
 */
@CapacitorPlugin(
    name = "CocoDotNative",
    permissions = {
        @Permission(
            alias = "legacyStorage",
            strings = { Manifest.permission.WRITE_EXTERNAL_STORAGE }
        )
    }
)
public class CocoDotNativePlugin extends Plugin {

    private static final String GALLERY_ALBUM_DIR = "CocoDot";
    private static final int MAX_IMAGE_BYTES = 32 * 1024 * 1024;
    private static final int MAX_FILENAME_LENGTH = 120;
    private static final int MAX_URL_LENGTH = 2048;

    private static final Set<String> ALLOWED_IMAGE_MIMES = new HashSet<>(
        Arrays.asList("image/png", "image/jpeg", "image/webp")
    );

    private static final Set<String> ALLOWED_EXTERNAL_SCHEMES = new HashSet<>(
        Arrays.asList(
            "http",
            "https",
            "amapuri",
            "androidamap",
            "baidumap",
            "qqmap",
            "geo",
            "mailto"
        )
    );

    private final ExecutorService ioExecutor = Executors.newSingleThreadExecutor();

    @Override
    protected void handleOnDestroy() {
        super.handleOnDestroy();
        ioExecutor.shutdownNow();
    }

    @PluginMethod
    public void saveImageToGallery(PluginCall call) {
        Context context = getContext();
        if (context == null) {
            call.reject("Context unavailable");
            return;
        }
        String rawBase64 = call.getString("base64");
        if (rawBase64 == null || rawBase64.trim().isEmpty()) {
            call.reject("Image data is required");
            return;
        }

        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            if (
                ContextCompat.checkSelfPermission(
                    context,
                    Manifest.permission.WRITE_EXTERNAL_STORAGE
                ) != PackageManager.PERMISSION_GRANTED
            ) {
                requestPermissionForAlias("legacyStorage", call, "legacyStoragePermissionCallback");
                return;
            }
        }

        dispatchSaveImage(call);
    }

    @PermissionCallback
    private void legacyStoragePermissionCallback(PluginCall call) {
        if (getPermissionState("legacyStorage") != PermissionState.GRANTED) {
            call.reject("Storage permission denied");
            return;
        }
        dispatchSaveImage(call);
    }

    private void dispatchSaveImage(PluginCall call) {
        final Context appContext = getContext() != null ? getContext().getApplicationContext() : null;
        if (appContext == null) {
            call.reject("Context unavailable");
            return;
        }
        final String rawBase64 = call.getString("base64", "");
        final String requestedName = call.getString("filename", "cocodot-image.png");
        final String requestedMime = call.getString("mimeType", "");

        ioExecutor.execute(() -> {
            try {
                byte[] bytes = decodeImageBase64(rawBase64);
                String mimeType = resolveImageMimeType(requestedMime, requestedName);
                String displayName = sanitizeDisplayName(requestedName, mimeType);
                String savedUri =
                    Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                        ? saveViaMediaStore(appContext, bytes, displayName, mimeType)
                        : saveViaLegacyPicturesDir(appContext, bytes, displayName, mimeType);

                JSObject result = new JSObject();
                result.put("uri", savedUri);
                result.put("savedToGallery", true);
                call.resolve(result);
            } catch (Exception e) {
                String message = e.getMessage() != null ? e.getMessage() : "Failed to save image";
                call.reject(message, e);
            }
        });
    }

    @PluginMethod
    public void getDistributionFlavor(PluginCall call) {
        JSObject result = new JSObject();
        result.put("flavor", BuildConfig.DISTRIBUTION_FLAVOR);
        call.resolve(result);
    }

    @PluginMethod
    public void openLocationSettings(PluginCall call) {
        Intent intent = new Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            startActivitySafe(getContext(), intent);
            JSObject result = new JSObject();
            result.put("opened", true);
            call.resolve(result);
        } catch (ActivityNotFoundException | SecurityException e) {
            call.reject("无法打开系统定位设置，请在手机设置中打开位置信息", e);
        }
    }

    @PluginMethod
    public void openAppSettings(PluginCall call) {
        Context context = getContext();
        if (context == null) {
            call.reject("Context unavailable");
            return;
        }
        Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
        intent.setData(Uri.fromParts("package", context.getPackageName(), null));
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            startActivitySafe(context, intent);
            JSObject result = new JSObject();
            result.put("opened", true);
            call.resolve(result);
        } catch (ActivityNotFoundException | SecurityException e) {
            call.reject("Failed to open app settings", e);
        }
    }

    @PluginMethod
    public void openExternalUrl(PluginCall call) {
        Context context = getContext();
        if (context == null) {
            call.reject("Context unavailable");
            return;
        }
        String rawUrl = call.getString("url", "");
        if (rawUrl == null) {
            call.reject("URL is required");
            return;
        }
        String trimmed = rawUrl.trim();
        if (trimmed.isEmpty() || trimmed.length() > MAX_URL_LENGTH || containsUnsafeUrlChars(trimmed)) {
            call.reject("Invalid external URL");
            return;
        }

        Uri uri = Uri.parse(trimmed);
        String scheme = uri.getScheme();
        if (scheme == null) {
            call.reject("URL scheme is required");
            return;
        }
        String normalizedScheme = scheme.toLowerCase(Locale.ROOT);
        if (!ALLOWED_EXTERNAL_SCHEMES.contains(normalizedScheme)) {
            call.reject("Unsupported URL scheme: " + normalizedScheme);
            return;
        }
        boolean isHttp = "http".equals(normalizedScheme) || "https".equals(normalizedScheme);
        if (isHttp) {
            String host = uri.getHost();
            String userInfo = uri.getUserInfo();
            if (host == null || host.isEmpty() || (userInfo != null && !userInfo.isEmpty())) {
                call.reject("Invalid HTTP(S) URL");
                return;
            }
        }

        Intent browsableIntent = new Intent(Intent.ACTION_VIEW, uri);
        browsableIntent.addCategory(Intent.CATEGORY_BROWSABLE);
        browsableIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);

        try {
            startActivitySafe(context, browsableIntent);
            call.resolve();
        } catch (ActivityNotFoundException e) {
            if (!isHttp) {
                try {
                    Intent directIntent = new Intent(Intent.ACTION_VIEW, uri);
                    directIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivitySafe(context, directIntent);
                    call.resolve();
                    return;
                } catch (ActivityNotFoundException | SecurityException retryErr) {
                    call.reject("No application available to handle URL", retryErr);
                    return;
                }
            }
            call.reject("No browser available to open URL", e);
        } catch (SecurityException e) {
            call.reject("Failed to open external URL", e);
        }
    }

    private void startActivitySafe(Context context, Intent intent) {
        Activity activity = getActivity();
        if (activity != null && !activity.isFinishing()) {
            activity.startActivity(intent);
        } else {
            context.startActivity(intent);
        }
    }

    private static byte[] decodeImageBase64(String raw) {
        String payload = raw.trim();
        int comma = payload.indexOf(',');
        if (payload.startsWith("data:") && comma >= 0) {
            payload = payload.substring(comma + 1);
        }
        if (payload.isEmpty()) {
            throw new IllegalArgumentException("Empty image payload");
        }
        byte[] decoded = Base64.decode(payload, Base64.DEFAULT);
        if (decoded == null || decoded.length == 0) {
            throw new IllegalArgumentException("Decoded image payload is empty");
        }
        if (decoded.length > MAX_IMAGE_BYTES) {
            throw new IllegalArgumentException("Image exceeds 32 MiB limit");
        }
        return decoded;
    }

    private static String resolveImageMimeType(String requestedMime, String filename) {
        if (requestedMime != null) {
            String normalized = requestedMime.trim().toLowerCase(Locale.ROOT);
            if ("image/jpg".equals(normalized)) {
                return "image/jpeg";
            }
            if (ALLOWED_IMAGE_MIMES.contains(normalized)) {
                return normalized;
            }
        }
        String lowerName = filename != null ? filename.trim().toLowerCase(Locale.ROOT) : "";
        if (lowerName.endsWith(".jpg") || lowerName.endsWith(".jpeg")) {
            return "image/jpeg";
        }
        if (lowerName.endsWith(".webp")) {
            return "image/webp";
        }
        return "image/png";
    }

    private static String extensionForMime(String mimeType) {
        if ("image/jpeg".equals(mimeType)) {
            return ".jpg";
        }
        if ("image/webp".equals(mimeType)) {
            return ".webp";
        }
        return ".png";
    }

    private static String sanitizeDisplayName(String rawName, String mimeType) {
        String ext = extensionForMime(mimeType);
        String name = rawName != null ? rawName.trim() : "";
        // Strip any directory segments before sanitizing characters.
        int lastSlash = Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\'));
        if (lastSlash >= 0) {
            name = name.substring(lastSlash + 1);
        }
        name = name.replaceAll("[\\x00-\\x1f\\x7f<>:\"/\\\\|?*]", "_");
        while (name.startsWith(".")) {
            name = name.substring(1);
        }
        // Strip known image extension so we re-attach the canonical extension for mimeType.
        String lower = name.toLowerCase(Locale.ROOT);
        if (lower.endsWith(".png")) {
            name = name.substring(0, name.length() - 4);
        } else if (lower.endsWith(".jpg")) {
            name = name.substring(0, name.length() - 4);
        } else if (lower.endsWith(".jpeg") || lower.endsWith(".webp")) {
            name = name.substring(0, name.length() - 5);
        }
        name = name.trim();
        if (name.isEmpty()) {
            name = "CocoDot_" + System.currentTimeMillis();
        }
        int maxBaseLen = MAX_FILENAME_LENGTH - ext.length();
        if (name.length() > maxBaseLen) {
            name = name.substring(0, maxBaseLen);
        }
        return name + ext;
    }

    private static String saveViaMediaStore(
        Context context,
        byte[] bytes,
        String displayName,
        String mimeType
    ) throws IOException {
        ContentResolver resolver = context.getContentResolver();
        ContentValues values = new ContentValues();
        values.put(MediaStore.Images.Media.DISPLAY_NAME, displayName);
        values.put(MediaStore.Images.Media.MIME_TYPE, mimeType);
        values.put(
            MediaStore.Images.Media.RELATIVE_PATH,
            Environment.DIRECTORY_PICTURES + File.separator + GALLERY_ALBUM_DIR
        );
        values.put(MediaStore.Images.Media.IS_PENDING, 1);

        Uri uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
        if (uri == null) {
            throw new IOException("MediaStore failed to create image entry");
        }

        boolean committed = false;
        try {
            OutputStream output = resolver.openOutputStream(uri, "w");
            if (output == null) {
                throw new IOException("MediaStore failed to open output stream");
            }
            try (OutputStream out = output) {
                out.write(bytes);
                out.flush();
            }

            try (ParcelFileDescriptor pfd = resolver.openFileDescriptor(uri, "r")) {
                if (pfd == null) {
                    throw new IOException("Saved image could not be verified");
                }
                long statSize = pfd.getStatSize();
                if (statSize >= 0 && statSize < bytes.length) {
                    throw new IOException("Incomplete image write detected");
                }
            }

            ContentValues publish = new ContentValues();
            publish.put(MediaStore.Images.Media.IS_PENDING, 0);
            int updated = resolver.update(uri, publish, null, null);
            if (updated <= 0) {
                throw new IOException("MediaStore failed to publish saved image");
            }
            committed = true;
            return uri.toString();
        } finally {
            if (!committed) {
                try {
                    resolver.delete(uri, null, null);
                } catch (Throwable ignored) {
                    // Best-effort cleanup of incomplete MediaStore row.
                }
            }
        }
    }

    @SuppressWarnings("deprecation")
    private static String saveViaLegacyPicturesDir(
        Context context,
        byte[] bytes,
        String displayName,
        String mimeType
    ) throws IOException {
        File picturesRoot = Environment.getExternalStoragePublicDirectory(
            Environment.DIRECTORY_PICTURES
        );
        File albumDir = new File(picturesRoot, GALLERY_ALBUM_DIR);
        if (!albumDir.exists() && !albumDir.mkdirs()) {
            throw new IOException("Failed to create Pictures/CocoDot directory");
        }

        File target = resolveUniqueFile(albumDir, displayName);
        boolean committed = false;
        try {
            try (FileOutputStream fos = new FileOutputStream(target)) {
                fos.write(bytes);
                fos.flush();
                fos.getFD().sync();
            }
            if (!target.exists() || target.length() != bytes.length) {
                throw new IOException("Image file verification failed");
            }
            committed = true;
            MediaScannerConnection.scanFile(
                context,
                new String[] { target.getAbsolutePath() },
                new String[] { mimeType },
                null
            );
            return Uri.fromFile(target).toString();
        } finally {
            if (!committed && target.exists()) {
                //noinspection ResultOfMethodCallIgnored
                target.delete();
            }
        }
    }

    private static File resolveUniqueFile(File dir, String filename) {
        File candidate = new File(dir, filename);
        if (!candidate.exists()) {
            return candidate;
        }
        int dot = filename.lastIndexOf('.');
        String base = dot > 0 ? filename.substring(0, dot) : filename;
        String ext = dot > 0 ? filename.substring(dot) : "";
        for (int index = 1; index <= 999; index++) {
            File next = new File(dir, base + "_" + index + ext);
            if (!next.exists()) {
                return next;
            }
        }
        return new File(dir, base + "_" + System.currentTimeMillis() + ext);
    }

    private static boolean containsUnsafeUrlChars(String value) {
        for (int i = 0; i < value.length(); i++) {
            char ch = value.charAt(i);
            if (ch <= 0x1F || ch == 0x7F || Character.isWhitespace(ch) || ch == '\\') {
                return true;
            }
        }
        return false;
    }
}
