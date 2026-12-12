package dev.rasne.mhrstakipci;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.media.AudioAttributes;
import android.media.AudioManager;
import android.media.Ringtone;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;

public class TrackerService extends Service {
    public static final String CH_STATUS = "mhrs_status";
    public static final String CH_ALERT = "mhrs_alert";
    public static final int NOTIF_STATUS_ID = 1001;
    public static final int NOTIF_ALERT_ID = 2001;
    public static final int NOTIF_MATCH_ID = 2500;

    public static final String ACTION_START = "dev.rasne.mhrstakipci.START";
    public static final String ACTION_STOP = "dev.rasne.mhrstakipci.STOP";
    public static final String ACTION_UPDATE = "dev.rasne.mhrstakipci.UPDATE";
    public static final String EXTRA_TEXT = "text";

    private static volatile TrackerService activeInstance;
    private static volatile String lastStatusText = null;
    private PowerManager.WakeLock wakeLock;
    private boolean inForeground = false;
    private static final Handler alertHandler = new Handler(Looper.getMainLooper());
    private static Ringtone activeRingtone = null;

    private static boolean isSilentOrDnd(Context ctx) {
        try {
            AudioManager am = (AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE);
            if (am != null && am.getRingerMode() != AudioManager.RINGER_MODE_NORMAL) {
                return true;
            }
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null && nm.getCurrentInterruptionFilter() != NotificationManager.INTERRUPTION_FILTER_ALL) {
                return true;
            }
        } catch (Exception ignored) {
        }
        return false;
    }

    public static void stopAlertSound() {
        alertHandler.post(() -> {
            try {
                if (activeRingtone != null && activeRingtone.isPlaying()) {
                    activeRingtone.stop();
                }
                activeRingtone = null;
            } catch (Exception ignored) {}
        });
    }

    private static void playAlertSound(Context ctx) {
        if (isSilentOrDnd(ctx)) return;
        alertHandler.post(() -> {
            try {
                if (activeRingtone != null && activeRingtone.isPlaying()) {
                    activeRingtone.stop();
                }
                Uri uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);
                if (uri == null) uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
                Ringtone r = RingtoneManager.getRingtone(ctx.getApplicationContext(), uri);
                if (r == null) return;
                r.setAudioAttributes(new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build());
                activeRingtone = r;
                r.play();
                alertHandler.postDelayed(() -> {
                    try {
                        if (activeRingtone == r && r.isPlaying()) r.stop();
                    } catch (Exception ignored) {}
                }, 4000L);
            } catch (Exception ignored) {}
        });
    }

    public static void ensureChannels(Context ctx) {
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        NotificationChannel statusCh = new NotificationChannel(
                CH_STATUS, "Arka Plan Takip Durumu", NotificationManager.IMPORTANCE_LOW);
        statusCh.setDescription("MHRS randevu takibi arka planda çalışırken görünür.");
        nm.createNotificationChannel(statusCh);

        NotificationChannel alertCh = new NotificationChannel(
                CH_ALERT, "Randevu Bildirimleri", NotificationManager.IMPORTANCE_HIGH);
        alertCh.setDescription("Uygun randevu açıldığında veya takip durduğunda sesli uyarır.");
        alertCh.enableVibration(true);
        alertCh.setVibrationPattern(new long[]{0, 400, 200, 400, 200, 600});
        Uri sound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
        AudioAttributes attrs = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build();
        alertCh.setSound(sound, attrs);
        nm.createNotificationChannel(alertCh);
    }

    public static void sendAlert(Context ctx, String title, String body, boolean highPriority) {
        ensureChannels(ctx);
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        Intent openIntent = new Intent(ctx, MainActivity.class);
        openIntent.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pi = PendingIntent.getActivity(
                ctx, 1, openIntent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        Notification.Builder b = new Notification.Builder(ctx, CH_ALERT)
                .setSmallIcon(R.drawable.ic_launcher)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new Notification.BigTextStyle().bigText(body))
                .setCategory(Notification.CATEGORY_EVENT)
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .setLocalOnly(false)
                .setAutoCancel(true)
                .setContentIntent(pi);

        int notifId = NOTIF_ALERT_ID + (int) ((System.currentTimeMillis() / 1000L) % 1000L);
        nm.notify(notifId, b.build());
        if (highPriority) {
            playAlertSound(ctx);
        }
    }

    public static void sendMatchAlert(Context ctx, String title, String body) {
        ensureChannels(ctx);
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        Intent openIntent = new Intent(ctx, MainActivity.class);
        openIntent.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent openPi = PendingIntent.getActivity(
                ctx, 10, openIntent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        Intent bookIntent = new Intent(ctx, TickReceiver.class).setAction(TickReceiver.ACTION_BOOK_NOW);
        PendingIntent bookPi = PendingIntent.getBroadcast(
                ctx, 110, bookIntent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        Intent contIntent = new Intent(ctx, TickReceiver.class).setAction(TickReceiver.ACTION_CONTINUE_SEARCH);
        PendingIntent contPi = PendingIntent.getBroadcast(
                ctx, 111, contIntent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        Notification.Builder b = new Notification.Builder(ctx, CH_ALERT)
                .setSmallIcon(R.drawable.ic_launcher)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new Notification.BigTextStyle().bigText(body))
                .setCategory(Notification.CATEGORY_EVENT)
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .setLocalOnly(false)
                .setAutoCancel(true)
                .setContentIntent(openPi)
                .addAction(new Notification.Action.Builder(null, "Randevuyu Al", bookPi).build())
                .addAction(new Notification.Action.Builder(null, "Aramaya Devam Et", contPi).build());

        nm.notify(NOTIF_MATCH_ID, b.build());
        playAlertSound(ctx);
    }

    public static void cancelMatchAlert(Context ctx) {
        stopAlertSound();
        if (ctx == null) return;
        try {
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.cancel(NOTIF_MATCH_ID);
        } catch (Exception ignored) {
        }
    }

    public static void updateStatus(Context ctx, String text) {
        if (!WebHolder.isTrackingActive()) return;
        lastStatusText = text;
        TrackerService svc = activeInstance;
        if (svc != null) svc.acquireWakeLock();
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        nm.notify(NOTIF_STATUS_ID, buildStatusNotification(ctx, text));
    }

    @Override
    public void onCreate() {
        super.onCreate();
        activeInstance = this;
        ensureChannels(this);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent != null ? intent.getAction() : ACTION_START;
        String text = intent != null && intent.hasExtra(EXTRA_TEXT)
                ? intent.getStringExtra(EXTRA_TEXT)
                : "Takip çalışıyor…";

        if (ACTION_STOP.equals(action)) {
            lastStatusText = null;
            WebHolder.stopFromNative();
            releaseWakeLock();
            inForeground = false;
            stopForeground(STOP_FOREGROUND_REMOVE);
            stopSelf();
            return START_NOT_STICKY;
        }

        // Süreç öldürülüp START_STICKY ile boş intent'le yeniden başlatıldıysa WebView/takip yoktur:
        // "aktif" bildirimi ve uyanık kalma kilidini boşuna tutmadan servisi kapat.
        if (intent == null && !WebHolder.isTrackingActive()) {
            try {
                if (Build.VERSION.SDK_INT >= 29) {
                    startForeground(NOTIF_STATUS_ID, buildStatusNotification(this, text), ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
                } else {
                    startForeground(NOTIF_STATUS_ID, buildStatusNotification(this, text));
                }
            } catch (Exception ignored) {
            }
            lastStatusText = null;
            inForeground = false;
            stopForeground(STOP_FOREGROUND_REMOVE);
            stopSelf();
            return START_NOT_STICKY;
        }

        boolean isDefaultText = intent == null || !intent.hasExtra(EXTRA_TEXT) || "Takip çalışıyor…".equals(text);
        if (isDefaultText && lastStatusText != null && !lastStatusText.isEmpty()) {
            text = lastStatusText;
        }

        Notification notif = buildStatusNotification(this, text);
        if (!inForeground) {
            try {
                if (Build.VERSION.SDK_INT >= 29) {
                    startForeground(NOTIF_STATUS_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
                } else {
                    startForeground(NOTIF_STATUS_ID, notif);
                }
                inForeground = true;
                acquireWakeLock();
            } catch (Exception e) {
                stopSelf();
                return START_NOT_STICKY;
            }
        } else {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.notify(NOTIF_STATUS_ID, notif);
        }
        return START_STICKY;
    }

    private static Notification buildStatusNotification(Context ctx, String text) {
        Intent openIntent = new Intent(ctx, MainActivity.class);
        openIntent.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent openPi = PendingIntent.getActivity(
                ctx, 0, openIntent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        Intent stopIntent = new Intent(ctx, TrackerService.class).setAction(ACTION_STOP);
        PendingIntent stopPi = PendingIntent.getService(
                ctx, 2, stopIntent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        return new Notification.Builder(ctx, CH_STATUS)
                .setSmallIcon(R.drawable.ic_launcher)
                .setContentTitle("MHRS Takipçi aktif")
                .setContentText(text)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setContentIntent(openPi)
                .addAction(new Notification.Action.Builder(null, "Durdur", stopPi).build())
                .build();
    }

    private void acquireWakeLock() {
        try {
            if (wakeLock == null) {
                PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
                if (pm != null) {
                    wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "MhrsTakipci::BgLock");
                    wakeLock.setReferenceCounted(false);
                }
            }
            if (wakeLock != null) {
                wakeLock.acquire(12 * 60 * 60 * 1000L); // her durum güncellemesinde 12 saatlik pencereyi yeniler
            }
        } catch (Exception ignored) {
        }
    }

    private void releaseWakeLock() {
        try {
            if (wakeLock != null && wakeLock.isHeld()) {
                wakeLock.release();
            }
        } catch (Exception ignored) {
        }
    }

    @Override
    public void onDestroy() {
        if (activeInstance == this) activeInstance = null;
        releaseWakeLock();
        inForeground = false;
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
