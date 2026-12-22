package ru.mezhdunami.app;

import android.Manifest;
import android.app.DownloadManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.PictureInPictureParams;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.media.AudioManager;
import android.media.Ringtone;
import android.media.RingtoneManager;
import android.media.ToneGenerator;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.Bundle;
import android.os.Environment;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import android.provider.MediaStore;
import android.util.Base64;
import android.util.Rational;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import android.webkit.CookieManager;
import android.webkit.DownloadListener;
import android.webkit.JavascriptInterface;
import android.webkit.URLUtil;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.widget.FrameLayout;
import android.widget.Toast;
import androidx.activity.OnBackPressedCallback;
import androidx.core.app.ActivityCompat;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;
import com.getcapacitor.BridgeWebViewClient;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import org.json.JSONArray;

public class MainActivity extends BridgeActivity {

    private boolean callActive = false;
    private boolean loggedIn = false;
    private boolean notifyEnabled = true;
    private boolean askedNotifications = false;
    private boolean screenOn = false;
    private String pipPolyfill = "";
    private String nativePolyfill = "";
    private String tabletPolyfill = "";
    private String cinemaPolyfill = "";
    private String keyboardPolyfill = "";
    private Ringtone incomingRing;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private int insetTop = 0;
    private int insetRight = 0;
    private int insetBottom = 0;
    private int insetLeft = 0;
    private View customView;
    private WebChromeClient.CustomViewCallback customCallback;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        pipPolyfill = readAsset("pip-polyfill.js");
        nativePolyfill = readAsset("native-polyfill.js");
        tabletPolyfill = readAsset("tablet-polyfill.js");
        cinemaPolyfill = readAsset("cinema-polyfill.js");
        keyboardPolyfill = readAsset("keyboard-polyfill.js");
        enableEdgeToEdge();
        getWindow()
            .setSoftInputMode(
                WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE | WindowManager.LayoutParams.SOFT_INPUT_STATE_HIDDEN
            );
        notifyEnabled = getSharedPreferences("our", MODE_PRIVATE).getBoolean("notify", true);
        createChannels();
        WebView webView = getBridge().getWebView();
        WebSettings settings = webView.getSettings();

        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptCookie(true);
        cookies.setAcceptThirdPartyCookies(webView, true);

        String ua = settings.getUserAgentString();
        if (ua != null) {
            settings.setUserAgentString(ua.replace("; wv", "").replace("Version/4.0 ", ""));
        }
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setDomStorageEnabled(true);
        settings.setJavaScriptEnabled(true);

        webView.addJavascriptInterface(new NativeBridge(), "MezhduNamiNative");
        webView.setDownloadListener(downloadListener());
        injectAtStart(webView);
        watchInsets(webView);

        webView.setWebViewClient(
            new BridgeWebViewClient(getBridge()) {
                @Override
                public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                    if (!request.isForMainFrame()) return false;
                    return super.shouldOverrideUrlLoading(view, request);
                }

                @Override
                public void onPageFinished(WebView view, String url) {
                    super.onPageFinished(view, url);
                    injectPolyfills(view);
                    followIntent(getIntent());
                }
            }
        );
        webView.setWebChromeClient(new AppChromeClient());

        getOnBackPressedDispatcher().addCallback(
            this,
            new OnBackPressedCallback(true) {
                @Override
                public void handleOnBackPressed() {
                    if (customView != null) {
                        hideCustomView();
                        return;
                    }
                    WebView view = getBridge() != null ? getBridge().getWebView() : null;
                    if (view == null) {
                        moveTaskToBack(true);
                        return;
                    }
                    view.evaluateJavascript(
                        "(function(){if(window.__cinemaFullOn&&window.__cinemaFullOn()){window.__exitCinemaFull&&window.__exitCinemaFull();return true}return false})()",
                        (value) -> {
                            if ("true".equals(value)) return;
                            if (view.canGoBack()) view.goBack();
                            else moveTaskToBack(true);
                        }
                    );
                }
            }
        );

        askNotifications();
    }

    private void injectAtStart(WebView webView) {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) return;
        String script =
            nativePolyfill
                + "\n"
                + pipPolyfill
                + "\n"
                + tabletPolyfill
                + "\n"
                + cinemaPolyfill
                + "\n"
                + keyboardPolyfill;
        if (script.trim().isEmpty()) return;
        WebViewCompat.addDocumentStartJavaScript(webView, script, Collections.singleton("*"));
    }

    private void injectPolyfills(WebView view) {
        if (!nativePolyfill.isEmpty()) view.evaluateJavascript(nativePolyfill, null);
        if (!pipPolyfill.isEmpty()) view.evaluateJavascript(pipPolyfill, null);
        if (!tabletPolyfill.isEmpty()) view.evaluateJavascript(tabletPolyfill, null);
        if (!cinemaPolyfill.isEmpty()) view.evaluateJavascript(cinemaPolyfill, null);
        if (!keyboardPolyfill.isEmpty()) view.evaluateJavascript(keyboardPolyfill, null);
        view.evaluateJavascript("window.__mezhduNativeInstall&&window.__mezhduNativeInstall()", null);
        pushInsets(view);
    }

    private void enableEdgeToEdge() {
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        getWindow().setStatusBarColor(0x00000000);
        getWindow().setNavigationBarColor(0x00000000);
        WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        bars.setAppearanceLightStatusBars(false);
        bars.setAppearanceLightNavigationBars(false);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            getWindow().getAttributes().layoutInDisplayCutoutMode =
                WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
        }
    }

    private void watchInsets(WebView webView) {
        View decor = getWindow().getDecorView();
        ViewCompat.setOnApplyWindowInsetsListener(decor, (v, insets) -> {
            Insets bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
            );
            Insets nav = insets.getInsets(WindowInsetsCompat.Type.navigationBars());
            Insets navAll = insets.getInsetsIgnoringVisibility(
                WindowInsetsCompat.Type.navigationBars()
            );
            Insets ime = insets.getInsets(WindowInsetsCompat.Type.ime());
            float density = getResources().getDisplayMetrics().density;
            insetTop = Math.round(Math.max(bars.top, 0) / density);
            insetRight = Math.round(Math.max(Math.max(bars.right, nav.right), navAll.right) / density);
            insetLeft = Math.round(Math.max(Math.max(bars.left, nav.left), navAll.left) / density);
            int navBottom = Math.round(
                Math.max(Math.max(Math.max(bars.bottom, nav.bottom), navAll.bottom), 0) / density
            );
            int imeBottom = Math.round(Math.max(ime.bottom, 0) / density);
            boolean keyboard = insets.isVisible(WindowInsetsCompat.Type.ime()) && ime.bottom > 0;
            insetBottom = keyboard ? imeBottom : navBottom;
            /* Как в мессенджерах: клавиатура ужимает WebView; доп. padding не добавляем — иначе двойной сдвиг. */
            webView.setPadding(0, 0, 0, 0);
            pushInsets(webView, navBottom, imeBottom, keyboard);
            return insets;
        });
        ViewCompat.requestApplyInsets(decor);
    }

    private void pushInsets(WebView view) {
        pushInsets(view, insetBottom, insetBottom, false);
    }

    private void pushInsets(WebView view, int navBottom, int imeBottom, boolean keyboard) {
        if (view == null) return;
        String js =
            "(function(){var root=document.documentElement;" +
            "root.classList.toggle('mezhdu-keyboard'," + (keyboard ? "true" : "false") + ");" +
            "var s=document.getElementById('mezhdu-insets');" +
            "if(!s){s=document.createElement('style');s.id='mezhdu-insets';" +
            "(document.head||root).appendChild(s);}" +
            "s.textContent=':root{--safe-top:" + insetTop + "px;--safe-right:" + insetRight +
            "px;--safe-bottom:" + navBottom + "px;--safe-left:" + insetLeft + "px;--ime-bottom:" +
            imeBottom + "px;}';})()";
        view.evaluateJavascript(js, null);
    }

    private boolean tablet() {
        return getResources().getConfiguration().smallestScreenWidthDp >= 600;
    }

    private String readAsset(String name) {
        try (InputStream in = getAssets().open(name); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[4096];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            return out.toString(StandardCharsets.UTF_8.name());
        } catch (IOException e) {
            return "";
        }
    }

    private void createChannels() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = getSystemService(NotificationManager.class);
        nm.createNotificationChannel(channel("chat", "Сообщения", NotificationManager.IMPORTANCE_HIGH, true));
        nm.createNotificationChannel(channel("call", "Звонки", NotificationManager.IMPORTANCE_HIGH, true));
        nm.createNotificationChannel(channel("heart", "Сердечки", NotificationManager.IMPORTANCE_DEFAULT, true));
        nm.createNotificationChannel(channel("cinema", "Кино", NotificationManager.IMPORTANCE_DEFAULT, false));
        nm.createNotificationChannel(channel(StayService.CHANNEL, "Связь", NotificationManager.IMPORTANCE_MIN, false));
    }

    private NotificationChannel channel(String id, String name, int importance, boolean vibrate) {
        NotificationChannel channel = new NotificationChannel(id, name, importance);
        channel.enableVibration(vibrate);
        return channel;
    }

    private boolean pipAvailable() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            && getPackageManager().hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE);
    }

    private PictureInPictureParams pipParams() {
        PictureInPictureParams.Builder builder = new PictureInPictureParams.Builder().setAspectRatio(new Rational(3, 4));
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            builder.setAutoEnterEnabled(callActive);
            builder.setSeamlessResizeEnabled(true);
        }
        return builder.build();
    }

    private void enterCallPip() {
        if (!pipAvailable() || isInPictureInPictureMode()) return;
        try {
            enterPictureInPictureMode(pipParams());
        } catch (IllegalStateException ignored) {
            // система отказала: страница покажет свою ошибку
        }
    }

    private void leaveCallPip() {
        if (!isInPictureInPictureMode()) return;
        Intent intent = new Intent(this, MainActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        startActivity(intent);
    }

    private void notifyPip(boolean on) {
        if (getBridge() == null) return;
        WebView webView = getBridge().getWebView();
        if (webView == null) return;
        webView.evaluateJavascript("window.__onNativePip&&window.__onNativePip(" + (on ? "true" : "false") + ")", null);
        keepWebAlive();
    }

    private void keepWebAlive() {
        if (getBridge() == null) return;
        WebView webView = getBridge().getWebView();
        if (webView == null) return;
        webView.onResume();
        webView.resumeTimers();
    }

    private void askNotifications() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return;
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) {
            return;
        }
        askedNotifications = true;
        ActivityCompat.requestPermissions(this, new String[] { Manifest.permission.POST_NOTIFICATIONS }, 41);
    }

    private boolean notificationsGranted() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return true;
        return ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
    }

    private Vibrator vibrator() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            VibratorManager manager = getSystemService(VibratorManager.class);
            return manager != null ? manager.getDefaultVibrator() : null;
        }
        return getSystemService(Vibrator.class);
    }

    private void playFeedbackTone(String kind) {
        if ("heart".equals(kind)) {
            // STREAM_MUSIC слышно при открытом чате; notification часто приглушён.
            playTone(AudioManager.STREAM_MUSIC, ToneGenerator.TONE_PROP_ACK, 130);
            mainHandler.postDelayed(() -> playTone(AudioManager.STREAM_MUSIC, ToneGenerator.TONE_PROP_BEEP, 150), 165);
        } else if ("incoming".equals(kind)) {
            try {
                if (incomingRing == null) {
                    Uri uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
                    incomingRing = RingtoneManager.getRingtone(this, uri);
                }
                if (incomingRing != null) {
                    if (!incomingRing.isPlaying()) incomingRing.play();
                } else {
                    playTone(AudioManager.STREAM_RING, ToneGenerator.TONE_SUP_RINGTONE, 650);
                }
            } catch (Exception ignored) {
                playTone(AudioManager.STREAM_RING, ToneGenerator.TONE_SUP_RINGTONE, 650);
            }
        } else if ("outgoing".equals(kind)) {
            playTone(AudioManager.STREAM_VOICE_CALL, ToneGenerator.TONE_SUP_CALL_WAITING, 420);
        }
    }

    private void playTone(int stream, int tone, int ms) {
        ToneGenerator gen = null;
        try {
            gen = new ToneGenerator(stream, 88);
            gen.startTone(tone, ms);
        } catch (Exception ignored) {
            // занят другим звуком
        } finally {
            if (gen != null) {
                mainHandler.postDelayed(gen::release, ms + 40L);
            }
        }
    }

    private void stopIncomingRing() {
        try {
            if (incomingRing != null && incomingRing.isPlaying()) incomingRing.stop();
        } catch (Exception ignored) {
            // уже остановлен
        }
    }

    private void doVibrate(String raw) {
        Vibrator vibrator = vibrator();
        if (vibrator == null || !vibrator.hasVibrator()) return;
        long[] timings = parsePattern(raw);
        if (timings == null) {
            vibrator.cancel();
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            vibrator.vibrate(VibrationEffect.createWaveform(timings, -1));
        } else {
            vibrator.vibrate(timings, -1);
        }
    }

    /** navigator.vibrate: число или [вибрация, пауза, вибрация…]. Ноль останавливает. */
    private long[] parsePattern(String raw) {
        if (raw == null || raw.isEmpty() || "0".equals(raw) || "[0]".equals(raw)) return null;
        try {
            ArrayList<Long> parts = new ArrayList<>();
            if (raw.trim().startsWith("[")) {
                JSONArray arr = new JSONArray(raw);
                for (int i = 0; i < arr.length(); i++) {
                    long ms = Math.max(0, (long) arr.getDouble(i));
                    if (ms > 0 && ms < 35) ms = 35;
                    parts.add(ms);
                }
            } else {
                long ms = Math.max(0, Long.parseLong(raw.trim()));
                if (ms > 0 && ms < 35) ms = 35;
                parts.add(ms);
            }
            if (parts.isEmpty() || (parts.size() == 1 && parts.get(0) == 0)) return null;
            long[] timings = new long[parts.size() + 1];
            timings[0] = 0;
            for (int i = 0; i < parts.size(); i++) timings[i + 1] = parts.get(i);
            return timings;
        } catch (Exception e) {
            return null;
        }
    }

    private void showNotice(String title, String body, String tag, String url, String vibrate) {
        if (!notifyEnabled || !notificationsGranted()) return;
        String channel = "chat";
        if ("call".equals(tag)) channel = "call";
        else if ("heart".equals(tag)) channel = "heart";
        else if ("cinema".equals(tag)) channel = "cinema";
        Intent open = new Intent(this, MainActivity.class);
        open.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
        open.putExtra("go", url);
        PendingIntent tap = PendingIntent.getActivity(
            this,
            tag.hashCode(),
            open,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, channel)
            .setContentTitle(title)
            .setContentText(body)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentIntent(tap)
            .setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_HIGH);
        long[] pattern = parsePattern(vibrate);
        if (pattern != null) builder.setVibrate(pattern);
        getSystemService(NotificationManager.class).notify(tag, tag.hashCode(), builder.build());
        if (pattern != null) doVibrate(vibrate);
    }

    private DownloadListener downloadListener() {
        return (url, userAgent, contentDisposition, mimeType, contentLength) -> {
            try {
                DownloadManager.Request request = new DownloadManager.Request(Uri.parse(url));
                request.setMimeType(mimeType);
                request.addRequestHeader("User-Agent", userAgent);
                String cookies = CookieManager.getInstance().getCookie(url);
                if (cookies != null) request.addRequestHeader("Cookie", cookies);
                request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                request.setDestinationInExternalPublicDir(
                    Environment.DIRECTORY_DOWNLOADS,
                    URLUtil.guessFileName(url, contentDisposition, mimeType)
                );
                getSystemService(DownloadManager.class).enqueue(request);
                Toast.makeText(this, "Сохраняю в Загрузки", Toast.LENGTH_SHORT).show();
            } catch (Exception e) {
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
                } catch (Exception ignored) {
                    Toast.makeText(this, "Не удалось скачать файл", Toast.LENGTH_SHORT).show();
                }
            }
        };
    }

    private String safeName(String name) {
        String clean = name == null ? "file" : name.replaceAll("[\\\\/:*?\"<>|]", "_").trim();
        return clean.isEmpty() ? "file" : clean;
    }

    private File writeShareFile(String base64, String name) throws IOException {
        File dir = new File(getCacheDir(), "share");
        if (!dir.exists() && !dir.mkdirs()) throw new IOException("share dir");
        File file = new File(dir, safeName(name));
        byte[] data = Base64.decode(base64, Base64.DEFAULT);
        try (FileOutputStream out = new FileOutputStream(file)) {
            out.write(data);
        }
        return file;
    }

    private void saveToDownloads(byte[] data, String name, String mime) throws IOException {
        String fileName = safeName(name);
        String type = mime == null || mime.isEmpty() ? "application/octet-stream" : mime;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ContentValues values = new ContentValues();
            values.put(MediaStore.Downloads.DISPLAY_NAME, fileName);
            values.put(MediaStore.Downloads.MIME_TYPE, type);
            values.put(MediaStore.Downloads.IS_PENDING, 1);
            Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
            if (uri == null) throw new IOException("downloads");
            try (OutputStream out = getContentResolver().openOutputStream(uri)) {
                if (out == null) throw new IOException("downloads");
                out.write(data);
            }
            values.clear();
            values.put(MediaStore.Downloads.IS_PENDING, 0);
            getContentResolver().update(uri, values, null, null);
            return;
        }
        File dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
        if (!dir.exists() && !dir.mkdirs()) throw new IOException("downloads");
        try (FileOutputStream out = new FileOutputStream(new File(dir, fileName))) {
            out.write(data);
        }
    }

    private void shareCached(File file, String mime) {
        Uri uri = FileProvider.getUriForFile(this, getPackageName() + ".fileprovider", file);
        Intent send = new Intent(Intent.ACTION_SEND);
        send.setType(mime == null || mime.isEmpty() ? "application/octet-stream" : mime);
        send.putExtra(Intent.EXTRA_STREAM, uri);
        send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        startActivity(Intent.createChooser(send, "Поделиться"));
    }

    private void followIntent(Intent intent) {
        if (intent == null) return;
        String go = intent.getStringExtra("go");
        if (go == null || go.isEmpty() || getBridge() == null) return;
        intent.removeExtra("go");
        WebView webView = getBridge().getWebView();
        if (webView == null) return;
        String safe = go.replace("\\", "\\\\").replace("'", "\\'");
        webView.evaluateJavascript("window.__followNativeGo&&window.__followNativeGo('" + safe + "')", null);
    }

    private void startStay() {
        if (!loggedIn) return;
        Intent intent = new Intent(this, StayService.class);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) startForegroundService(intent);
        else startService(intent);
    }

    private void stopStay() {
        stopService(new Intent(this, StayService.class));
    }

    private void hideCustomView() {
        if (customView == null) return;
        ((ViewGroup) getWindow().getDecorView()).removeView(customView);
        customView = null;
        if (customCallback != null) customCallback.onCustomViewHidden();
        customCallback = null;
        getWindow().clearFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN);
    }

    public class NativeBridge {
        @JavascriptInterface
        public boolean pipAvailable() {
            return MainActivity.this.pipAvailable();
        }

        @JavascriptInterface
        public boolean tablet() {
            return MainActivity.this.tablet();
        }

        @JavascriptInterface
        public void setCallActive(boolean active) {
            callActive = active;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && pipAvailable()) {
                runOnUiThread(() -> {
                    try {
                        setPictureInPictureParams(pipParams());
                    } catch (IllegalStateException ignored) {
                        // параметры применятся при следующем входе в окно
                    }
                });
            }
        }

        @JavascriptInterface
        public void enterPip() {
            runOnUiThread(MainActivity.this::enterCallPip);
        }

        @JavascriptInterface
        public void exitPip() {
            runOnUiThread(MainActivity.this::leaveCallPip);
        }

        @JavascriptInterface
        public void vibrate(String pattern) {
            runOnUiThread(() -> doVibrate(pattern));
        }

        /** heart | incoming | outgoing — Web Audio в WebView часто без звука. */
        @JavascriptInterface
        public void playFeedback(String kind) {
            runOnUiThread(() -> playFeedbackTone(kind == null ? "" : kind));
        }

        @JavascriptInterface
        public void stopRingtone() {
            runOnUiThread(MainActivity.this::stopIncomingRing);
        }

        @JavascriptInterface
        public void notify(String title, String body, String tag, String url, String vibrate) {
            runOnUiThread(() -> showNotice(title, body, tag, url, vibrate));
        }

        @JavascriptInterface
        public void setLoggedIn(boolean on) {
            loggedIn = on;
            if (!on) runOnUiThread(MainActivity.this::stopStay);
        }

        @JavascriptInterface
        public void setLandscape(boolean on) {
            runOnUiThread(
                () ->
                    setRequestedOrientation(
                        on ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE : ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
                    )
            );
        }

        @JavascriptInterface
        public void keepScreenOn(boolean on) {
            screenOn = on;
            runOnUiThread(() -> {
                if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            });
        }

        @JavascriptInterface
        public boolean notificationsOn() {
            return notifyEnabled && notificationsGranted();
        }

        @JavascriptInterface
        public boolean notificationsDenied() {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || !askedNotifications) return false;
            return ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.POST_NOTIFICATIONS)
                == PackageManager.PERMISSION_DENIED
                && !ActivityCompat.shouldShowRequestPermissionRationale(MainActivity.this, Manifest.permission.POST_NOTIFICATIONS);
        }

        @JavascriptInterface
        public void requestNotifications() {
            runOnUiThread(MainActivity.this::askNotifications);
        }

        @JavascriptInterface
        public void setNotifyEnabled(boolean on) {
            notifyEnabled = on;
            getSharedPreferences("our", MODE_PRIVATE).edit().putBoolean("notify", on).apply();
        }

        @JavascriptInterface
        public void copyText(String text) {
            runOnUiThread(() -> {
                ClipboardManager clipboard = getSystemService(ClipboardManager.class);
                clipboard.setPrimaryClip(ClipData.newPlainText("Между нами", text == null ? "" : text));
            });
        }

        @JavascriptInterface
        public void shareText(String text) {
            runOnUiThread(() -> {
                Intent send = new Intent(Intent.ACTION_SEND);
                send.setType("text/plain");
                send.putExtra(Intent.EXTRA_TEXT, text == null ? "" : text);
                startActivity(Intent.createChooser(send, "Поделиться"));
            });
        }

        @JavascriptInterface
        public void saveFile(String base64, String name, String mime, boolean share) {
            runOnUiThread(() -> {
                try {
                    byte[] data = Base64.decode(base64 == null ? "" : base64, Base64.DEFAULT);
                    if (share) {
                        shareCached(writeShareFile(base64, name), mime);
                    } else {
                        saveToDownloads(data, name, mime);
                        Toast.makeText(MainActivity.this, "Сохранено в Загрузки", Toast.LENGTH_SHORT).show();
                    }
                } catch (Exception e) {
                    try {
                        saveToDownloads(Base64.decode(base64 == null ? "" : base64, Base64.DEFAULT), name, mime);
                        Toast.makeText(MainActivity.this, "Сохранено в Загрузки", Toast.LENGTH_SHORT).show();
                    } catch (Exception ignored) {
                        Toast.makeText(MainActivity.this, "Не удалось сохранить файл", Toast.LENGTH_SHORT).show();
                    }
                }
            });
        }
    }

    private class AppChromeClient extends BridgeWebChromeClient {
        AppChromeClient() {
            super(getBridge());
        }

        @Override
        public void onShowCustomView(View view, CustomViewCallback callback) {
            // Системный полный экран ролика закрыл бы окно собеседника. Страница откроет свой.
            callback.onCustomViewHidden();
            WebView webView = getBridge() != null ? getBridge().getWebView() : null;
            if (webView != null) {
                webView.evaluateJavascript("window.__enterCinemaFull&&window.__enterCinemaFull()", null);
            }
        }

        @Override
        public void onHideCustomView() {
            hideCustomView();
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        followIntent(intent);
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        if (getBridge() == null || tabletPolyfill.isEmpty()) return;
        WebView webView = getBridge().getWebView();
        if (webView != null) {
            webView.evaluateJavascript(tabletPolyfill, null);
            if (!cinemaPolyfill.isEmpty()) webView.evaluateJavascript(cinemaPolyfill, null);
            pushInsets(webView);
        }
    }

    @Override
    public void onUserLeaveHint() {
        super.onUserLeaveHint();
        if (callActive) enterCallPip();
    }

    @Override
    public void onPictureInPictureModeChanged(boolean isInPictureInPictureMode, Configuration newConfig) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig);
        notifyPip(isInPictureInPictureMode);
    }

    @Override
    public void onResume() {
        super.onResume();
        stopStay();
        keepWebAlive();
        if (screenOn) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    }

    @Override
    public void onPause() {
        CookieManager.getInstance().flush();
        super.onPause();
        if (loggedIn || callActive || (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && isInPictureInPictureMode())) {
            startStay();
            keepWebAlive();
        }
    }
}
