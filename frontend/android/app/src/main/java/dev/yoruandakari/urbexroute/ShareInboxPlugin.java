package dev.yoruandakari.urbexroute;

import android.content.ClipData;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Process;
import androidx.core.content.IntentCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.UUID;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;

@CapacitorPlugin(name = "ShareInbox")
public class ShareInboxPlugin extends Plugin {

    private static final String CACHE_DIR = "incoming-share";
    private static final long IMAGE_TTL_MS = TimeUnit.HOURS.toMillis(1);
    private static final int MAX_IMAGE_BYTES = 20 * 1024 * 1024;
    private static final int MAX_TEXT_BYTES = 16 * 1024;
    private static final int MAX_PENDING_SHARES = 8;
    private static final String TEXT = "text/plain";
    private static final String ANY_IMAGE = "image/*";
    private static final String SHARE_RECEIVED = "shareReceived";

    // Use one bounded worker so images and text stay in arrival order without blocking Android's UI.
    private static final ThreadPoolExecutor IO = new ThreadPoolExecutor(
        1, 1, 30, TimeUnit.SECONDS, new ArrayBlockingQueue<>(MAX_PENDING_SHARES), new ThreadPoolExecutor.DiscardPolicy()
    );
    private static final ArrayDeque<ShareItem> pending = new ArrayDeque<>();
    private static ShareInboxPlugin activeBridge;

    private record ShareItem(JSObject payload, File image) {
        boolean isAvailable() {
            return image == null || (image.isFile() && image.lastModified() >= System.currentTimeMillis() - IMAGE_TTL_MS);
        }
    }

    @Override
    public void load() {
        synchronized (pending) {
            activeBridge = this;
        }
    }

    @Override
    protected void handleOnResume() {
        Context context = getContext().getApplicationContext();
        IO.execute(() -> pruneCache(context));
    }

    @Override
    protected void handleOnDestroy() {
        synchronized (pending) {
            if (activeBridge == this) activeBridge = null;
        }
    }

    static void capture(Context context, Intent intent) {
        long receivedAt = System.currentTimeMillis();
        IO.execute(() -> {
            try {
                pruneCache(context);
                String mime = normalizeMime(intent.getType());
                ShareItem share = null;
                if (TEXT.equals(mime)) {
                    share = readText(intent, receivedAt);
                } else if (ANY_IMAGE.equals(mime) || imageExtension(mime) != null) {
                    share = readImage(context, intent, mime, receivedAt);
                }
                if (share != null) enqueue(share);
            } catch (IOException | RuntimeException ignored) {
                // A malformed Intent or a revoked/unreadable URI is an invalid share.
            }
        });
    }

    @PluginMethod
    public void consumePendingShare(PluginCall call) {
        ShareItem share;
        synchronized (pending) {
            do {
                share = pending.pollFirst();
            } while (share != null && !share.isAvailable());
        }
        JSObject result = new JSObject();
        result.put("share", share == null ? JSONObject.NULL : share.payload());
        call.resolve(result);
    }

    @PluginMethod
    public void acknowledgeShare(PluginCall call) {
        String id = call.getString("id", "");
        synchronized (pending) {
            pending.removeIf(share -> id.equals(share.payload().getString("id")));
        }
        call.resolve();
    }

    private static void enqueue(ShareItem share) {
        ShareInboxPlugin receiver;
        synchronized (pending) {
            if (pending.size() == MAX_PENDING_SHARES) {
                File dropped = pending.removeFirst().image();
                if (dropped != null) dropped.delete();
            }
            pending.addLast(share);
            receiver = activeBridge;
        }
        if (receiver != null) {
            receiver.getBridge().execute(() -> {
                synchronized (pending) {
                    if (receiver != activeBridge || !pending.contains(share)) return;
                }
                receiver.notifyListeners(SHARE_RECEIVED, share.payload());
            });
        }
    }

    private static ShareItem readText(Intent intent, long receivedAt) {
        CharSequence rawText = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
        CharSequence rawSubject = intent.getCharSequenceExtra(Intent.EXTRA_SUBJECT);
        String text = rawText == null ? "" : rawText.toString();
        String subject = rawSubject == null ? "" : rawSubject.toString();
        if (
            text.length() + subject.length() > MAX_TEXT_BYTES
            || text.getBytes(StandardCharsets.UTF_8).length + subject.getBytes(StandardCharsets.UTF_8).length > MAX_TEXT_BYTES
            || (text.trim().isEmpty() && subject.trim().isEmpty())
        ) {
            return null;
        }
        JSObject payload = newPayload("text", receivedAt);
        if (!text.trim().isEmpty()) payload.put("text", text);
        if (!subject.trim().isEmpty()) payload.put("subject", subject);
        return new ShareItem(payload, null);
    }

    private static ShareItem readImage(Context context, Intent intent, String intentMime, long receivedAt) throws IOException {
        Uri uri = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri.class);
        ClipData clip = intent.getClipData();
        if (uri == null && clip != null && clip.getItemCount() == 1) uri = clip.getItemAt(0).getUri();
        if (uri == null || !ContentResolver.SCHEME_CONTENT.equals(uri.getScheme())) return null;
        // Only read a URI explicitly granted to this app by Android's sharing flow.
        if (context.checkUriPermission(uri, Process.myPid(), Process.myUid(), Intent.FLAG_GRANT_READ_URI_PERMISSION)
            != PackageManager.PERMISSION_GRANTED) return null;

        ContentResolver resolver = context.getContentResolver();
        String reportedMime = normalizeMime(resolver.getType(uri));
        if (reportedMime != null && !ANY_IMAGE.equals(reportedMime) && imageExtension(reportedMime) == null) return null;

        try (InputStream input = resolver.openInputStream(uri)) {
            if (input == null) return null;
            byte[] buffer = new byte[16 * 1024];
            int prefixSize = 0;
            while (prefixSize < 128) {
                int read = input.read(buffer, prefixSize, 128 - prefixSize);
                if (read <= 0) break;
                prefixSize += read;
            }
            String mime = detectImageMime(buffer, prefixSize);
            if (mime == null || !matchesMime(intentMime, mime) || !matchesMime(reportedMime, mime)) return null;

            File folder = new File(context.getCacheDir(), CACHE_DIR);
            if (!folder.isDirectory() && !folder.mkdirs()) return null;
            File image = File.createTempFile("share-", imageExtension(mime), folder);
            boolean complete = false;
            try {
                int size = prefixSize;
                try (FileOutputStream output = new FileOutputStream(image)) {
                    output.write(buffer, 0, prefixSize);
                    int read;
                    while ((read = input.read(buffer)) > 0) {
                        size += read;
                        if (size > MAX_IMAGE_BYTES) return null;
                        output.write(buffer, 0, read);
                    }
                    if (read != -1) return null;
                }
                JSObject payload = newPayload("image", receivedAt);
                payload.put("imageMimeType", mime);
                payload.put("imageFilename", image.getName());
                payload.put("imageSizeBytes", size);
                complete = true;
                return new ShareItem(payload, image);
            } finally {
                if (!complete) image.delete();
            }
        }
    }

    private static JSObject newPayload(String kind, long receivedAt) {
        JSObject payload = new JSObject();
        payload.put("id", UUID.randomUUID().toString());
        payload.put("kind", kind);
        payload.put("receivedAt", receivedAt);
        return payload;
    }

    private static void pruneCache(Context context) {
        File[] files = new File(context.getCacheDir(), CACHE_DIR).listFiles();
        if (files == null) return;
        long cutoff = System.currentTimeMillis() - IMAGE_TTL_MS;
        for (File file : files) {
            if (file.isFile() && file.lastModified() < cutoff) file.delete();
        }
    }

    private static String normalizeMime(String mime) {
        String normalized = Intent.normalizeMimeType(mime);
        return "image/jpg".equals(normalized) ? "image/jpeg" : normalized;
    }

    private static boolean matchesMime(String declared, String detected) {
        if (declared == null || ANY_IMAGE.equals(declared) || detected.equals(declared)) return true;
        return ("image/heic".equals(declared) || "image/heif".equals(declared))
            && ("image/heic".equals(detected) || "image/heif".equals(detected));
    }

    private static String imageExtension(String mime) {
        if (mime == null) return null;
        return switch (mime) {
            case "image/jpeg" -> ".jpg";
            case "image/png" -> ".png";
            case "image/webp" -> ".webp";
            case "image/heic" -> ".heic";
            case "image/heif" -> ".heif";
            case "image/avif" -> ".avif";
            default -> null;
        };
    }

    private static String detectImageMime(byte[] bytes, int length) {
        if (length >= 3 && bytes[0] == (byte) 0xff && bytes[1] == (byte) 0xd8 && bytes[2] == (byte) 0xff) {
            return "image/jpeg";
        }
        if (length >= 8 && bytes[0] == (byte) 0x89 && asciiAt(bytes, 1, "PNG\r\n\u001a\n")) return "image/png";
        if (length >= 12 && asciiAt(bytes, 0, "RIFF") && asciiAt(bytes, 8, "WEBP")) return "image/webp";
        if (length < 16 || !asciiAt(bytes, 4, "ftyp")) return null;

        // Inspect only the ftyp box. A generic HEIF brand can coexist with a codec-specific brand.
        long boxSize = java.nio.ByteBuffer.wrap(bytes).getInt() & 0xffffffffL;
        int limit = (int) Math.min(length, boxSize);
        String heifMime = null;
        for (int offset = 8; offset + 4 <= limit; offset += offset == 8 ? 8 : 4) {
            String brand = new String(bytes, offset, 4, StandardCharsets.US_ASCII);
            switch (brand) {
                case "avif", "avis" -> { return "image/avif"; }
                case "heic", "heix", "hevc", "hevx", "heim", "heis", "hevm", "hevs" -> heifMime = "image/heic";
                case "mif1", "msf1" -> {
                    if (heifMime == null) heifMime = "image/heif";
                }
            }
        }
        return heifMime;
    }

    private static boolean asciiAt(byte[] bytes, int offset, String signature) {
        for (int i = 0; i < signature.length(); i++) {
            if (bytes[offset + i] != signature.charAt(i)) return false;
        }
        return true;
    }
}
