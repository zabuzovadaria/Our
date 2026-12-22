package ru.mezhdunami.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public class CallActionReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || !Notices.CALL_DECLINE.equals(intent.getAction())) return;
        Notices.cancel(context, "call");
        StayService.declineIncoming();
    }
}
