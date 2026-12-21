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
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;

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
    private static final String UPDATES_CACHE_DIR = "updates";
    private static final int MAX_IMAGE_BYTES = 32 * 1024 * 1024;
    private static final long MAX_APK_BYTES = 256L * 1024L * 1024L;
    private static final int MAX_APK_REDIRECTS = 6;
    private static final int APK_CONNECT_TIMEOUT_MS = 15_000;
    private static final int APK_READ_TIMEOUT_MS = 30_000;
    private static final int MAX_FILENAME_LENGTH = 120;
    private static final int MAX_URL_LENGTH = 2048;

    private static final Set<String> ALLOWED_APK_HOSTS = new HashSet<>(
        Arrays.asList(
            "urbex.yoru-and-akari.dev",
            "github.com",
            "objects.githubusercontent.com",
            "release-assets.githubusercontent.com",
            "github-releases.githubusercontent.com"
        )
    );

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

    private static final class ActiveApkDownload {
        final AtomicBoolean cancelled = new AtomicBoolean(false);
        final AtomicReference<HttpURLConnection> connection = new AtomicReference<>(null);

        void cancel() {
            cancelled.set(true);
            HttpURLConnection conn = connection.getAndSet(null);
            if (conn != null) {
                try {
                    conn.disconnect();
                } catch (Throwable ignored) {
                    // Best-effort disconnect on cancellation.
                }
            }
        }
    }

    private final ExecutorService ioExecutor = Executors.newSingleThreadExecutor();
    private final ExecutorService updateExecutor = Executors.newSingleThreadExecutor();
    private final AtomicReference<ActiveApkDownload> activeApkDownload = new AtomicReference<>(null);

    @Override
    protected void handleOnDestroy() {
        super.handleOnDestroy();
        ActiveApkDownload active = activeApkDownload.getAndSet(null);
        if (active != null) {
            active.cancel();
        }
        ioExecutor.shutdownNow();
        updateExecutor.shutdownNow();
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
    public void getAppVersionInfo(PluginCall call) {
        JSObject result = new JSObject();
        result.put("versionName", BuildConfig.VERSION_NAME);
        result.put("versionCode", BuildConfig.VERSION_CODE);
        result.put("flavor", BuildConfig.DISTRIBUTION_FLAVOR);
        call.resolve(result);
    }

    @PluginMethod
    public void canRequestPackageInstalls(PluginCall call) {
        Context context = getContext();
        if (context == null) {
            call.reject("Context unavailable");
            return;
        }
        boolean granted = Build.VERSION.SDK_INT < Build.VERSION_CODES.O
            || context.getPackageManager().canRequestPackageInstalls();
        JSObject result = new JSObject();
        result.put("granted", granted);
        call.resolve(result);
    }

    @PluginMethod
    public void openUnknownAppSourcesSettings(PluginCall call) {
        Context context = getContext();
        if (context == null) {
            call.reject("Context unavailable");
            return;
        }
        Intent intent;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            intent = new Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.fromParts("package", context.getPackageName(), null)
            );
        } else {
            intent = new Intent(Settings.ACTION_SECURITY_SETTINGS);
        }
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            startActivitySafe(context, intent);
            JSObject result = new JSObject();
            result.put("opened", true);
            call.resolve(result);
        } catch (ActivityNotFoundException | SecurityException primaryError) {
            Intent fallback = new Intent(
                Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.fromParts("package", context.getPackageName(), null)
            );
            fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            try {
                startActivitySafe(context, fallback);
                JSObject result = new JSObject();
                result.put("opened", true);
                call.resolve(result);
            } catch (ActivityNotFoundException | SecurityException fallbackError) {
                call.reject("无法打开安装未知应用授权页面，请在系统设置中开启", fallbackError);
            }
        }
    }

    @PluginMethod
    public void cancelApkDownload(PluginCall call) {
        ActiveApkDownload active = activeApkDownload.getAndSet(null);
        boolean cancelled = false;
        if (active != null) {
            active.cancel();
            cancelled = true;
        }
        JSObject result = new JSObject();
        result.put("cancelled", cancelled);
        call.resolve(result);
    }

    @PluginMethod
    public void downloadApk(PluginCall call) {
        final Context appContext = getContext() != null ? getContext().getApplicationContext() : null;
        if (appContext == null) {
            call.reject("Context unavailable");
            return;
        }
        final String rawUrl = call.getString("url", "");
        if (!isAllowedApkUrl(rawUrl, true)) {
            call.reject("安装包下载地址不在官方安全白名单内");
            return;
        }
        final String requestedName = call.getString("fileName", "CocoDot-update.apk");
        final String rawSha256 = call.getString("sha256", "");
        final String expectedSha256 = rawSha256 != null ? rawSha256.trim().toLowerCase(Locale.ROOT) : "";
        if (!expectedSha256.isEmpty() && !expectedSha256.matches("^[a-f0-9]{64}$")) {
            call.reject("安装包校验摘要格式无效");
            return;
        }

        final ActiveApkDownload job = new ActiveApkDownload();
        ActiveApkDownload previous = activeApkDownload.getAndSet(job);
        if (previous != null) {
            previous.cancel();
        }

        updateExecutor.execute(() -> {
            File partFile = null;
            try {
                File updatesDir = ensureCleanUpdatesDir(appContext);
                String safeName = sanitizeApkFileName(requestedName);
                File targetFile = new File(updatesDir, safeName);
                partFile = new File(updatesDir, safeName + ".part");
                if (partFile.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    partFile.delete();
                }

                HttpURLConnection conn = openAllowedApkConnection(rawUrl.trim(), job);
                try {
                    long totalBytes = conn.getContentLengthLong();
                    if (totalBytes > MAX_APK_BYTES) {
                        throw new IOException("安装包体积超出安全限制");
                    }
                    emitApkProgress(0L, totalBytes, 0, "downloading");

                    MessageDigest digest = MessageDigest.getInstance("SHA-256");
                    long downloaded = 0L;
                    long lastEmitMs = 0L;
                    int lastPercent = -1;
                    byte[] buffer = new byte[16 * 1024];

                    try (
                        InputStream in = new BufferedInputStream(conn.getInputStream());
                        FileOutputStream out = new FileOutputStream(partFile)
                    ) {
                        int read;
                        while ((read = in.read(buffer)) != -1) {
                            if (job.cancelled.get()) {
                                throw new InterruptedException("CANCELLED");
                            }
                            downloaded += read;
                            if (downloaded > MAX_APK_BYTES) {
                                throw new IOException("安装包体积超出安全限制");
                            }
                            out.write(buffer, 0, read);
                            digest.update(buffer, 0, read);

                            long now = System.currentTimeMillis();
                            int percent = totalBytes > 0
                                ? (int) Math.min(100L, (downloaded * 100L) / totalBytes)
                                : -1;
                            if (now - lastEmitMs >= 120L || (percent >= 0 && percent != lastPercent && percent % 2 == 0)) {
                                lastEmitMs = now;
                                lastPercent = percent;
                                emitApkProgress(downloaded, totalBytes, percent, "downloading");
                            }
                        }
                        out.flush();
                        out.getFD().sync();
                    }

                    if (job.cancelled.get()) {
                        throw new InterruptedException("CANCELLED");
                    }
                    if (downloaded <= 0L) {
                        throw new IOException("下载的安装包为空");
                    }

                    emitApkProgress(downloaded, totalBytes > 0 ? totalBytes : downloaded, 100, "verifying");
                    String computedSha256 = toHexLower(digest.digest());
                    if (!expectedSha256.isEmpty() && !expectedSha256.equals(computedSha256)) {
                        //noinspection ResultOfMethodCallIgnored
                        partFile.delete();
                        call.reject("安装包完整性校验失败，已自动清理，请重试下载", "CHECKSUM_MISMATCH");
                        return;
                    }

                    if (targetFile.exists()) {
                        //noinspection ResultOfMethodCallIgnored
                        targetFile.delete();
                    }
                    if (!partFile.renameTo(targetFile) || !targetFile.isFile() || targetFile.length() != downloaded) {
                        throw new IOException("安装包写入缓存失败");
                    }
                    partFile = null;

                    emitApkProgress(downloaded, downloaded, 100, "ready");
                    JSObject result = new JSObject();
                    result.put("fileName", targetFile.getName());
                    result.put("sizeBytes", downloaded);
                    result.put("sha256", computedSha256);
                    call.resolve(result);
                } finally {
                    job.connection.set(null);
                    conn.disconnect();
                }
            } catch (InterruptedException cancelledErr) {
                cleanupQuietly(partFile);
                call.reject("已取消下载", "CANCELLED");
            } catch (Exception e) {
                cleanupQuietly(partFile);
                if (job.cancelled.get()) {
                    call.reject("已取消下载", "CANCELLED");
                } else {
                    String msg = e.getMessage() != null && !e.getMessage().isEmpty()
                        ? e.getMessage()
                        : "安装包下载失败，请检查网络或改用浏览器下载";
                    call.reject(msg, e);
                }
            } finally {
                activeApkDownload.compareAndSet(job, null);
            }
        });
    }

    @PluginMethod
    public void installApk(PluginCall call) {
        Context context = getContext();
        if (context == null) {
            call.reject("Context unavailable");
            return;
        }
        String requestedName = call.getString("fileName", "");
        if (requestedName == null || requestedName.trim().isEmpty()) {
            call.reject("缺少安装包文件名");
            return;
        }
        if (
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                && !context.getPackageManager().canRequestPackageInstalls()
        ) {
            call.reject("需要先授予安装未知应用权限", "INSTALL_PERMISSION_REQUIRED");
            return;
        }

        try {
            File updatesDir = new File(context.getCacheDir(), UPDATES_CACHE_DIR);
            String safeName = sanitizeApkFileName(requestedName);
            File apkFile = new File(updatesDir, safeName);
            String canonicalDir = updatesDir.getCanonicalPath() + File.separator;
            String canonicalFile = apkFile.getCanonicalPath();
            if (!canonicalFile.startsWith(canonicalDir) || !apkFile.isFile() || apkFile.length() <= 0L) {
                call.reject("安装包不存在或已过期，请重新下载");
                return;
            }

            Uri contentUri = FileProvider.getUriForFile(
                context,
                context.getPackageName() + ".fileprovider",
                apkFile
            );
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(contentUri, "application/vnd.android.package-archive");
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivitySafe(context, intent);

            JSObject result = new JSObject();
            result.put("launched", true);
            call.resolve(result);
        } catch (ActivityNotFoundException | SecurityException | IOException | IllegalArgumentException e) {
            call.reject("无法拉起系统安装器，可改用浏览器下载安装", e);
        }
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

    private void emitApkProgress(long downloadedBytes, long totalBytes, int percent, String phase) {
        JSObject payload = new JSObject();
        payload.put("downloadedBytes", downloadedBytes);
        payload.put("totalBytes", totalBytes);
        payload.put("percent", percent);
        payload.put("phase", phase);
        notifyListeners("apkDownloadProgress", payload);
    }

    private static void cleanupQuietly(File file) {
        if (file != null && file.exists()) {
            //noinspection ResultOfMethodCallIgnored
            file.delete();
        }
    }

    private static File ensureCleanUpdatesDir(Context context) throws IOException {
        File updatesDir = new File(context.getCacheDir(), UPDATES_CACHE_DIR);
        if (!updatesDir.exists() && !updatesDir.mkdirs()) {
            throw new IOException("无法创建更新缓存目录");
        }
        File[] existing = updatesDir.listFiles();
        if (existing != null) {
            for (File item : existing) {
                if (item.isFile()) {
                    //noinspection ResultOfMethodCallIgnored
                    item.delete();
                }
            }
        }
        return updatesDir;
    }

    private static String sanitizeApkFileName(String rawName) {
        String name = rawName != null ? rawName.trim() : "";
        int lastSlash = Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\'));
        if (lastSlash >= 0) {
            name = name.substring(lastSlash + 1);
        }
        name = name.replaceAll("[^a-zA-Z0-9._-]", "_");
        while (name.startsWith(".")) {
            name = name.substring(1);
        }
        if (name.toLowerCase(Locale.ROOT).endsWith(".apk")) {
            name = name.substring(0, name.length() - 4);
        }
        name = name.trim();
        if (name.isEmpty()) {
            name = "CocoDot-update";
        }
        int maxBaseLen = Math.min(80, MAX_FILENAME_LENGTH - 4);
        if (name.length() > maxBaseLen) {
            name = name.substring(0, maxBaseLen);
        }
        return name + ".apk";
    }

    private static boolean isAllowedApkUrl(String rawUrl, boolean initialRequest) {
        if (rawUrl == null) return false;
        String trimmed = rawUrl.trim();
        if (trimmed.isEmpty() || trimmed.length() > MAX_URL_LENGTH || containsUnsafeUrlChars(trimmed)) {
            return false;
        }
        Uri uri = Uri.parse(trimmed);
        String scheme = uri.getScheme();
        if (scheme == null || !"https".equalsIgnoreCase(scheme)) {
            return false;
        }
        String userInfo = uri.getUserInfo();
        if (userInfo != null && !userInfo.isEmpty()) {
            return false;
        }
        String host = uri.getHost();
        if (host == null || host.isEmpty()) {
            return false;
        }
        String normalizedHost = host.toLowerCase(Locale.ROOT);
        if (!ALLOWED_APK_HOSTS.contains(normalizedHost)) {
            return false;
        }
        String path = uri.getPath() != null ? uri.getPath() : "";
        if (initialRequest) {
            if ("github.com".equals(normalizedHost)) {
                return path.startsWith("/yoruuuchan/cocodot/releases/download/");
            }
            if ("urbex.yoru-and-akari.dev".equals(normalizedHost)) {
                return path.startsWith("/download/");
            }
        }
        return true;
    }

    private static HttpURLConnection openAllowedApkConnection(
        String initialUrl,
        ActiveApkDownload job
    ) throws IOException, InterruptedException {
        String currentUrl = initialUrl;
        for (int hop = 0; hop <= MAX_APK_REDIRECTS; hop++) {
            if (job.cancelled.get()) {
                throw new InterruptedException("CANCELLED");
            }
            if (!isAllowedApkUrl(currentUrl, hop == 0)) {
                throw new IOException("安装包重定向地址不在安全白名单内");
            }
            URL url = new URL(currentUrl);
            HttpURLConnection conn = (HttpURLConnection) url.openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(APK_CONNECT_TIMEOUT_MS);
            conn.setReadTimeout(APK_READ_TIMEOUT_MS);
            conn.setRequestMethod("GET");
            conn.setRequestProperty("Accept", "application/vnd.android.package-archive, application/octet-stream, */*");
            conn.setRequestProperty("User-Agent", "CocoDot/" + BuildConfig.VERSION_NAME + " (Android)");
            job.connection.set(conn);

            int status = conn.getResponseCode();
            if (
                status == HttpURLConnection.HTTP_MOVED_PERM
                    || status == HttpURLConnection.HTTP_MOVED_TEMP
                    || status == HttpURLConnection.HTTP_SEE_OTHER
                    || status == 307
                    || status == 308
            ) {
                String location = conn.getHeaderField("Location");
                conn.disconnect();
                job.connection.set(null);
                if (location == null || location.trim().isEmpty()) {
                    throw new IOException("下载重定向缺少目标地址");
                }
                URL resolved = new URL(url, location.trim());
                currentUrl = resolved.toString();
                continue;
            }
            if (status >= 200 && status < 300) {
                return conn;
            }
            conn.disconnect();
            job.connection.set(null);
            throw new IOException("下载服务器返回状态码 HTTP " + status);
        }
        throw new IOException("下载重定向次数过多");
    }

    private static String toHexLower(byte[] bytes) {
        char[] hex = new char[bytes.length * 2];
        final char[] digits = "0123456789abcdef".toCharArray();
        for (int i = 0; i < bytes.length; i++) {
            int v = bytes[i] & 0xFF;
            hex[i * 2] = digits[v >>> 4];
            hex[i * 2 + 1] = digits[v & 0x0F];
        }
        return new String(hex);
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
