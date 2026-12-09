package dev.rasne.mhrstakipci;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public class TickReceiver extends BroadcastReceiver {
    public static final String ACTION_SCHEDULE = "dev.rasne.mhrstakipci.ACTION_SCHEDULE";

    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent != null ? intent.getAction() : null;
        if (ACTION_SCHEDULE.equals(action)) {
            WebHolder.nudgeSchedule();
            return;
        }
        if (WebHolder.isTrackingActive()) {
            WebHolder.nudgeIfDue();
        }
    }
}
