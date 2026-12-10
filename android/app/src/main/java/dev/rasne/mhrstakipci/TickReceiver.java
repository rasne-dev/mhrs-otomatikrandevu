package dev.rasne.mhrstakipci;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public class TickReceiver extends BroadcastReceiver {
    public static final String ACTION_SCHEDULE = "dev.rasne.mhrstakipci.ACTION_SCHEDULE";
    public static final String ACTION_BOOK_NOW = "dev.rasne.mhrstakipci.ACTION_BOOK_NOW";
    public static final String ACTION_CONTINUE_SEARCH = "dev.rasne.mhrstakipci.ACTION_CONTINUE_SEARCH";

    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent != null ? intent.getAction() : null;
        if (ACTION_SCHEDULE.equals(action)) {
            WebHolder.nudgeSchedule();
            return;
        }
        if (ACTION_BOOK_NOW.equals(action)) {
            TrackerService.cancelMatchAlert(context);
            TrackerService.updateStatus(context, "Randevu alınıyor…");
            WebHolder.bookNowFromNative();
            return;
        }
        if (ACTION_CONTINUE_SEARCH.equals(action)) {
            TrackerService.cancelMatchAlert(context);
            TrackerService.updateStatus(context, "Aramaya devam ediliyor…");
            WebHolder.continueSearchFromNative();
            return;
        }
        if (WebHolder.isTrackingActive()) {
            WebHolder.nudgeIfDue();
        }
    }
}
