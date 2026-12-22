package ru.mezhdunami.app;

import android.app.Notification;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.webkit.CookieManager;
import androidx.core.app.NotificationCompat;
import java.io.IOException;
import java.util.concurrent.TimeUnit;
import okhttp3.Call;
import okhttp3.Callback;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.WebSocket;
import okhttp3.WebSocketListener;
import org.json.JSONObject;

/**
 * Держит связь с сервером, даже когда экран приложения закрыт.
 * Уведомления показывает сама оболочка, а не страница внутри WebView.
 */
public class StayService extends Service {
    static final String CHANNEL = "stay";
    static final int NOTICE_ID = 1;
    private static final String ORIGIN = "https://24mezhdunami.ru";

    private static StayService instance;

    private final Handler main = new Handler(Looper.getMainLooper());
    private final OkHttpClient http = new OkHttpClient.Builder()
        .pingInterval(20, TimeUnit.SECONDS)
        .readTimeout(0, TimeUnit.MILLISECONDS)
        .build();

    private WebSocket socket;
    private boolean wanted;
    private int attempt;
    private String myId = "";
    private String partnerName = "Партнёр";
    private boolean notifyMessages = true;
    private boolean notifyCalls = true;
    private boolean notifyHearts = true;
    private boolean notifyCinema = true;
    private boolean vibration = true;
    private String ringingCallId = "";

    static void declineIncoming() {
        StayService svc = instance;
        if (svc == null || svc.ringingCallId.isEmpty() || svc.socket == null) return;
        try {
            JSONObject msg = new JSONObject();
            msg.put("t", "call:decline");
            msg.put("callId", svc.ringingCallId);
            svc.socket.send(msg.toString());
        } catch (Exception ignored) {
            // звонок всё равно оборвётся по таймауту
        }
        svc.ringingCallId = "";
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        instance = this;
        Notices.ensureChannels(this);
        startForegroundNotice();
        wanted = true;
        refreshProfile(this::connect);
        return START_STICKY;
    }

    private void startForegroundNotice() {
        Intent open = new Intent(this, MainActivity.class);
        open.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
        PendingIntent tap = PendingIntent.getActivity(
            this,
            0,
            open,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        Notification notice = new NotificationCompat.Builder(this, CHANNEL)
            .setContentTitle("Между нами")
            .setContentText("На связи")
            .setSmallIcon(R.drawable.ic_stat_notify)
            .setContentIntent(tap)
            .setOngoing(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_MIN)
            .build();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(NOTICE_ID, notice, ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING);
        } else {
            startForeground(NOTICE_ID, notice);
        }
    }

    private void refreshProfile(Runnable then) {
        String cookie = CookieManager.getInstance().getCookie(ORIGIN);
        if (cookie == null || cookie.isEmpty()) {
            if (then != null) main.post(then);
            return;
        }
        Request req = new Request.Builder()
            .url(ORIGIN + "/api/me")
            .header("Cookie", cookie)
            .header("X-Our", "1")
            .header("Origin", ORIGIN)
            .build();
        http.newCall(req).enqueue(
            new Callback() {
                @Override
                public void onFailure(Call call, IOException e) {
                    if (then != null) main.post(then);
                }

                @Override
                public void onResponse(Call call, Response response) throws IOException {
                    try (Response res = response) {
                        if (res.isSuccessful() && res.body() != null) {
                            JSONObject json = new JSONObject(res.body().string());
                            JSONObject me = json.optJSONObject("me");
                            JSONObject partner = json.optJSONObject("partner");
                            JSONObject settings = json.optJSONObject("settings");
                            if (me != null) myId = me.optString("id", myId);
                            if (partner != null) partnerName = partner.optString("name", partnerName);
                            if (settings != null) {
                                notifyMessages = settings.optBoolean("notifyMessages", true);
                                notifyCalls = settings.optBoolean("notifyCalls", true);
                                notifyHearts = settings.optBoolean("notifyHearts", true);
                                notifyCinema = settings.optBoolean("notifyCinema", true);
                                vibration = settings.optBoolean("vibration", true);
                            }
                        }
                    } catch (Exception ignored) {
                        // профиль подтянется при следующем старте
                    }
                    if (then != null) main.post(then);
                }
            }
        );
    }

    private void connect() {
        if (!wanted || socket != null) return;
        String cookie = CookieManager.getInstance().getCookie(ORIGIN);
        if (cookie == null || cookie.isEmpty()) {
            retry();
            return;
        }
        Request req = new Request.Builder()
            .url("wss://24mezhdunami.ru/ws")
            .header("Cookie", cookie)
            .header("Origin", ORIGIN)
            .build();
        socket = http.newWebSocket(
            req,
            new WebSocketListener() {
                @Override
                public void onOpen(WebSocket webSocket, Response response) {
                    attempt = 0;
                }

                @Override
                public void onMessage(WebSocket webSocket, String text) {
                    handle(text);
                }

                @Override
                public void onClosed(WebSocket webSocket, int code, String reason) {
                    socket = null;
                    retry();
                }

                @Override
                public void onFailure(WebSocket webSocket, Throwable t, Response response) {
                    socket = null;
                    retry();
                }
            }
        );
    }

    private void retry() {
        if (!wanted) return;
        int delay = Math.min(8000, 500 * (1 << Math.min(attempt++, 4)));
        main.postDelayed(this::connect, delay);
    }

    private void handle(String text) {
        try {
            JSONObject ev = new JSONObject(text);
            String t = ev.optString("t");
            if ("hello".equals(t)) {
                JSONObject call = ev.optJSONObject("call");
                if (call != null && "ringing".equals(call.optString("state")) && !myId.equals(call.optString("from"))) {
                    incomingCall(call);
                }
                return;
            }
            if ("message:new".equals(t)) {
                JSONObject message = ev.optJSONObject("message");
                if (message == null) return;
                String sender = message.optString("senderId", "");
                if (sender.isEmpty() || sender.equals(myId)) return;
                String kind = message.optString("kind", "text");
                if ("heart".equals(kind)) {
                    if (notifyHearts) notify("heart", partnerName, "Сердечко", "/?go=chat", vibration ? new long[] { 0, 40, 60, 40 } : null);
                    return;
                }
                if ("system".equals(kind)) return;
                if (notifyMessages) notify("chat", partnerName, bodyOf(kind), "/?go=chat", null);
                return;
            }
            if ("call:incoming".equals(t)) {
                incomingCall(ev.optJSONObject("call"));
                return;
            }
            if ("call:ended".equals(t) || "call:accepted".equals(t)) {
                ringingCallId = "";
                Notices.cancel(this, "call");
                return;
            }
            if ("cinema:invite".equals(t)) {
                JSONObject room = ev.optJSONObject("room");
                if (room != null && myId.equals(room.optString("setBy"))) return;
                if (notifyCinema) notify("cinema", partnerName, "Зовёт смотреть", "/?go=cinema", null);
            }
        } catch (Exception ignored) {
            // битое событие пропускаем
        }
    }

    private void incomingCall(JSONObject call) {
        if (call == null || !notifyCalls) return;
        if (myId.equals(call.optString("from"))) return;
        ringingCallId = call.optString("callId", "");
        String body = call.optBoolean("video") ? "Видеозвонок" : "Входящий звонок";
        notify("call", partnerName, body, "/?go=call", vibration ? new long[] { 0, 400, 200, 400, 200, 400 } : null);
    }

    private void notify(String tag, String title, String body, String url, long[] vibrate) {
        if (MainActivity.inForeground) return;
        Notices.show(this, title, body, tag, url, vibrate);
    }

    private static String bodyOf(String kind) {
        if ("sticker".equals(kind)) return "Стикер";
        if ("voice".equals(kind)) return "Голосовое";
        if ("video_note".equals(kind)) return "Кружок";
        if ("photo".equals(kind)) return "Фото";
        if ("video".equals(kind)) return "Видео";
        if ("file".equals(kind)) return "Файл";
        return "Новое сообщение";
    }

    @Override
    public void onDestroy() {
        wanted = false;
        instance = null;
        main.removeCallbacksAndMessages(null);
        if (socket != null) {
            socket.close(1000, "stop");
            socket = null;
        }
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
