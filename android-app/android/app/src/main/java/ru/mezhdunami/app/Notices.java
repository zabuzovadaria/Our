package ru.mezhdunami.app;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import androidx.core.app.Person;

/** Системные уведомления приложения: сообщения, сердечки, кино и входящий звонок. */
final class Notices {
    static final String CALL_DECLINE = "ru.mezhdunami.app.CALL_DECLINE";

    private Notices() {}

    static void ensureChannels(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = context.getSystemService(NotificationManager.class);
        nm.createNotificationChannel(channel("chat", "Сообщения", NotificationManager.IMPORTANCE_HIGH, true));
        nm.createNotificationChannel(channel("call", "Звонки", NotificationManager.IMPORTANCE_HIGH, true));
        nm.createNotificationChannel(channel("heart", "Сердечки", NotificationManager.IMPORTANCE_DEFAULT, true));
        nm.createNotificationChannel(channel("cinema", "Кино", NotificationManager.IMPORTANCE_HIGH, false));
        NotificationChannel stay = channel(StayService.CHANNEL, "Связь", NotificationManager.IMPORTANCE_MIN, false);
        stay.setShowBadge(false);
        nm.createNotificationChannel(stay);
    }

    private static NotificationChannel channel(String id, String name, int importance, boolean vibrate) {
        NotificationChannel channel = new NotificationChannel(id, name, importance);
        channel.enableVibration(vibrate);
        channel.setShowBadge(true);
        return channel;
    }

    static void show(Context context, String title, String body, String tag, String url, long[] vibrate) {
        if (!enabled(context)) return;
        String channel = "chat";
        if ("call".equals(tag)) channel = "call";
        else if ("heart".equals(tag)) channel = "heart";
        else if ("cinema".equals(tag)) channel = "cinema";

        PendingIntent tap = openApp(context, url, tag.hashCode());
        Person person = new Person.Builder().setName(title == null || title.isEmpty() ? "Партнёр" : title).build();
        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, channel)
            .setContentTitle(title)
            .setContentText(body)
            .setSmallIcon(R.drawable.ic_stat_notify)
            .setContentIntent(tap)
            .setAutoCancel(true)
            .setCategory("call".equals(tag) ? NotificationCompat.CATEGORY_CALL : NotificationCompat.CATEGORY_MESSAGE)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setStyle(
                new NotificationCompat.MessagingStyle(person)
                    .addMessage(body, System.currentTimeMillis(), person)
            );
        if (vibrate != null) builder.setVibrate(vibrate);
        if ("call".equals(tag)) {
            builder.setOngoing(true);
            builder.setTimeoutAfter(45_000);
            builder.setFullScreenIntent(tap, true);
            Intent decline = new Intent(context, CallActionReceiver.class);
            decline.setAction(CALL_DECLINE);
            PendingIntent declinePi = PendingIntent.getBroadcast(
                context,
                91,
                decline,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
            );
            builder.addAction(0, "Отклонить", declinePi);
            builder.addAction(0, "Ответить", tap);
        }
        context.getSystemService(NotificationManager.class).notify(tag, tag.hashCode(), builder.build());
    }

    static void cancel(Context context, String tag) {
        context.getSystemService(NotificationManager.class).cancel(tag, tag.hashCode());
    }

    static boolean enabled(Context context) {
        return context.getSharedPreferences("our", Context.MODE_PRIVATE).getBoolean("notify", true);
    }

    private static PendingIntent openApp(Context context, String url, int req) {
        Intent open = new Intent(context, MainActivity.class);
        open.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT | Intent.FLAG_ACTIVITY_NEW_TASK);
        open.putExtra("go", url);
        return PendingIntent.getActivity(
            context,
            req,
            open,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }
}
