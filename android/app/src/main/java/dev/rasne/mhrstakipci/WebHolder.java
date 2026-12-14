package dev.rasne.mhrstakipci;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.MutableContextWrapper;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.GeolocationPermissions;
import android.webkit.JavascriptInterface;
import android.webkit.JsResult;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.lang.ref.WeakReference;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.Calendar;
import java.util.Iterator;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class WebHolder {
    private static final String MHRS_URL = "https://mhrs.gov.tr/vatandas/#/";
    private static WebView webView;
    private static MutableContextWrapper webCtx;
    private static volatile boolean trackingActive = false;
    private static volatile boolean workScheduleEnabled = false;
    private static volatile boolean mainFrameFailed = false;
    private static boolean networkCallbackRegistered = false;
    private static String cachedScript = null;
    private static final Handler mainHandler = new Handler(Looper.getMainLooper());
    private static final ExecutorService netExec = Executors.newSingleThreadExecutor();
    private static Context appContextRef = null;
    private static Runnable pendingTick = null;
    private static Runnable tickWatchdog = null;
    private static volatile long nextTickElapsedAt = 0L;
    private static Runnable pendingScheduleCheck = null;
    private static String lastNotifText = "";
    private static volatile boolean trustedPage = false;
    // Köprü yalnızca MHRS ana sayfasına enjekte edilen shim'in bildiği anahtarla çalışır; gömülü iframe'ler çağıramaz.
    private static final String BRIDGE_TOKEN = newBridgeToken();
    private static volatile long lastJsStatusAt = 0L;
    private static volatile long nextTickWall = 0L;
    private static volatile long lastTickWall = 0L;
    // JS "kalp atışı": tick'e cevap gelmezse sayfayı yenile, o da olmazsa WebView'i sıfırdan kur.
    private static long jsTickToken = 0L;
    private static long jsAckedToken = 0L;
    private static int jsMissStrikes = 0;
    private static int reloadFailStrikes = 0;
    private static long lastRecreateAt = 0L;
    private static WeakReference<MainActivity> hostActivityRef = new WeakReference<>(null);

    private WebHolder() {}

    private static String newBridgeToken() {
        byte[] b = new byte[24];
        new SecureRandom().nextBytes(b);
        StringBuilder sb = new StringBuilder();
        for (byte x : b) sb.append(String.format(Locale.ROOT, "%02x", x));
        return sb.toString();
    }

    static boolean isMhrsUrl(String url) {
        if (url == null || url.isEmpty()) return false;
        try {
            Uri u = Uri.parse(url);
            if (!"https".equalsIgnoreCase(u.getScheme())) return false;
            String host = u.getHost();
            if (host == null) return false;
            host = host.toLowerCase(Locale.ROOT);
            return host.equals("mhrs.gov.tr") || host.endsWith(".mhrs.gov.tr");
        } catch (Exception e) {
            return false;
        }
    }

    private static boolean isLoginHost(String host) {
        if (host == null) return false;
        host = host.toLowerCase(Locale.ROOT);
        return host.equals("turkiye.gov.tr") || host.endsWith(".turkiye.gov.tr");
    }

    private static String hm(long ms) {
        Calendar c = Calendar.getInstance();
        c.setTimeInMillis(ms);
        return String.format(Locale.ROOT, "%02d:%02d",
                c.get(Calendar.HOUR_OF_DAY), c.get(Calendar.MINUTE));
    }

    public static boolean isTrackingActive() {
        return trackingActive;
    }

    public static void stopFromNative() {
        trackingActive = false;
        mainHandler.post(() -> {
            cancelNativeTick();
            if (webView != null) {
                webView.evaluateJavascript("window.__mhrsStop && window.__mhrsStop();", null);
            }
        });
    }

    public static void bookNowFromNative() {
        mainHandler.post(() -> {
            if (webView != null) {
                webView.onResume();
                webView.resumeTimers();
                webView.evaluateJavascript("window.__mhrsBookNow && window.__mhrsBookNow();", null);
            }
        });
    }

    public static void continueSearchFromNative() {
        mainHandler.post(() -> {
            if (webView != null) {
                webView.onResume();
                webView.resumeTimers();
                webView.evaluateJavascript("window.__mhrsContinueSearch && window.__mhrsContinueSearch();", null);
            }
        });
    }

    private static PendingIntent tickAlarmIntent(Context ctx) {
        Intent i = new Intent(ctx, TickReceiver.class);
        return PendingIntent.getBroadcast(ctx, 101, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static PendingIntent scheduleAlarmIntent(Context ctx) {
        Intent i = new Intent(ctx, TickReceiver.class).setAction(TickReceiver.ACTION_SCHEDULE);
        return PendingIntent.getBroadcast(ctx, 102, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static void scheduleWorkAlarm(Context ctx) {
        if (ctx == null || !workScheduleEnabled) return;
        try {
            AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
            if (am != null) {
                am.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP,
                        SystemClock.elapsedRealtime() + 5L * 60L * 1000L, scheduleAlarmIntent(ctx));
            }
        } catch (Exception ignored) {
        }
    }

    private static void cancelWorkAlarm(Context ctx) {
        if (ctx == null) return;
        try {
            AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
            if (am != null) {
                am.cancel(scheduleAlarmIntent(ctx));
            }
        } catch (Exception ignored) {
        }
    }

    public static void nudgeSchedule() {
        mainHandler.post(() -> {
            if (!workScheduleEnabled) return;
            if (webView != null) {
                webView.onResume();
                webView.resumeTimers();
                webView.evaluateJavascript("window.__mhrsCheckSchedule && window.__mhrsCheckSchedule();", null);
            }
            scheduleWorkAlarm(appContextRef);
        });
    }

    private static void scheduleNativeAlarm(Context ctx, long triggerAtElapsed) {
        if (ctx == null) return;
        try {
            AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
            if (am != null) {
                am.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAtElapsed, tickAlarmIntent(ctx));
            }
        } catch (Exception ignored) {
        }
    }

    private static void cancelNativeAlarm(Context ctx) {
        if (ctx == null) return;
        try {
            AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
            if (am != null) {
                am.cancel(tickAlarmIntent(ctx));
            }
        } catch (Exception ignored) {
        }
    }

    private static void cancelNativeTick() {
        nextTickElapsedAt = 0L;
        cancelNativeAlarm(appContextRef);
        if (pendingTick != null) {
            mainHandler.removeCallbacks(pendingTick);
            pendingTick = null;
        }
        if (tickWatchdog != null) {
            mainHandler.removeCallbacks(tickWatchdog);
            tickWatchdog = null;
        }
    }

    private static void registerNetworkWatcher(Context appCtx) {
        if (networkCallbackRegistered || appCtx == null) return;
        try {
            ConnectivityManager cm = (ConnectivityManager) appCtx.getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return;
            cm.registerDefaultNetworkCallback(new ConnectivityManager.NetworkCallback() {
                @Override
                public void onAvailable(Network network) {
                    mainHandler.postDelayed(() -> {
                        if (webView == null) return;
                        if (mainFrameFailed && trackingActive) {
                            mainFrameFailed = false;
                            webView.loadUrl(MHRS_URL);
                            return;
                        }
                        if (trackingActive) {
                            webView.onResume();
                            webView.resumeTimers();
                            webView.evaluateJavascript("window.__mhrsOnline && window.__mhrsOnline();", null);
                        }
                    }, 1500L);
                }
            });
            networkCallbackRegistered = true;
        } catch (Exception ignored) {
        }
    }

    private static void fireTickNow() {
        if (!trackingActive || webView == null) return;
        if (mainFrameFailed) {
            mainFrameFailed = false;
            webView.loadUrl(MHRS_URL);
            return;
        }
        final WebView wv = webView;
        if (!trustedPage && isMhrsUrl(wv.getUrl())) {
            trustedPage = true;
        }
        wv.onResume();
        wv.resumeTimers();
        final long tickAt = System.currentTimeMillis();
        lastTickWall = tickAt;
        final long token = ++jsTickToken;
        // Fonksiyon varsa çağırır ve 1 döndürür; yoksa 0. Renderer ölü/donmuşsa callback hiç gelmez.
        wv.evaluateJavascript(
                "(typeof window.__mhrsTick==='function')?(window.__mhrsTick(),1):0",
                value -> {
                    if ("1".equals(value)) {
                        if (token > jsAckedToken) jsAckedToken = token;
                        jsMissStrikes = 0;
                        reloadFailStrikes = 0;
                    } else {
                        if (token > jsAckedToken) jsAckedToken = token;
                        onJsMiss(wv);
                    }
                });
        mainHandler.postDelayed(() -> {
            if (jsAckedToken < token && trackingActive && webView == wv) {
                jsAckedToken = token;
                onJsMiss(wv);
            }
        }, 20_000L);
        mainHandler.postDelayed(() -> {
            if (!trackingActive || webView != wv) return;
            if (lastJsStatusAt < tickAt && appContextRef != null) {
                long next = nextTickWall;
                String fallback = "Tetiklendi: " + hm(tickAt)
                        + (next > System.currentTimeMillis() ? " · Sonraki ~" + hm(next) : " · durum bekleniyor");
                TrackerService.updateStatus(appContextRef, fallback);
            }
        }, 45_000L);
    }

    private static void onJsMiss(WebView wv) {
        if (!trackingActive || webView == null || webView != wv) return;
        jsMissStrikes++;
        if (jsMissStrikes < 2) return;
        jsMissStrikes = 0;
        reloadFailStrikes++;
        if (reloadFailStrikes >= 3) {
            reloadFailStrikes = 0;
            recreateWebView();
        } else {
            mainFrameFailed = false;
            webView.loadUrl(MHRS_URL);
        }
        if (appContextRef != null) {
            TrackerService.updateStatus(appContextRef, "Sayfa yanıt vermedi, yeniden yükleniyor…");
        }
    }

    // WebView'i tamamen yok edip yeniden kurar (renderer çöktüğünde veya sayfa üst üste yanıt vermediğinde).
    private static void recreateWebView() {
        long now = SystemClock.elapsedRealtime();
        if (now - lastRecreateAt < 5_000L) {
            mainHandler.postDelayed(WebHolder::recreateWebView, 5_000L);
            return;
        }
        lastRecreateAt = now;
        final MainActivity act = hostActivityRef.get();
        final Context base = act != null && !act.isFinishing() ? act : appContextRef;
        if (base == null) return;
        WebView old = webView;
        webView = null;
        mainFrameFailed = false;
        jsMissStrikes = 0;
        if (old != null) {
            try {
                ViewGroup p = (ViewGroup) old.getParent();
                if (p != null) p.removeView(old);
                old.destroy();
            } catch (Exception ignored) {
            }
        }
        getOrCreate(base);
        if (act != null && !act.isFinishing()) {
            act.reattachWebView();
        }
    }

    public static void nudgeIfDue() {
        mainHandler.post(() -> {
            if (!trackingActive || nextTickElapsedAt <= 0L) return;
            if (SystemClock.elapsedRealtime() >= nextTickElapsedAt) {
                fireTickNow();
            }
        });
    }

    private static void startTickWatchdog() {
        if (tickWatchdog != null) {
            mainHandler.removeCallbacks(tickWatchdog);
        }
        tickWatchdog = new Runnable() {
            @Override
            public void run() {
                if (!trackingActive) {
                    tickWatchdog = null;
                    return;
                }
                if (nextTickElapsedAt > 0L && SystemClock.elapsedRealtime() >= nextTickElapsedAt) {
                    fireTickNow();
                }
                mainHandler.postDelayed(this, 20_000L);
            }
        };
        mainHandler.postDelayed(tickWatchdog, 20_000L);
    }

    private static void updateWorkScheduleLoop() {
        if (pendingScheduleCheck != null) {
            mainHandler.removeCallbacks(pendingScheduleCheck);
            pendingScheduleCheck = null;
        }
        if (!workScheduleEnabled) {
            cancelWorkAlarm(appContextRef);
            return;
        }
        scheduleWorkAlarm(appContextRef);
        pendingScheduleCheck = new Runnable() {
            @Override
            public void run() {
                if (!workScheduleEnabled) {
                    pendingScheduleCheck = null;
                    return;
                }
                if (webView != null) {
                    webView.onResume();
                    webView.resumeTimers();
                    webView.evaluateJavascript("window.__mhrsCheckSchedule && window.__mhrsCheckSchedule();", null);
                }
                mainHandler.postDelayed(this, 60_000L);
            }
        };
        mainHandler.postDelayed(pendingScheduleCheck, 60_000L);
    }

    public static void setActivityContext(Context activityCtx) {
        if (webCtx != null && activityCtx != null) {
            webCtx.setBaseContext(activityCtx);
        }
        if (activityCtx instanceof MainActivity) {
            hostActivityRef = new WeakReference<>((MainActivity) activityCtx);
        }
    }

    public static void clearActivityContext(Context appCtx) {
        if (webCtx != null && appCtx != null) {
            webCtx.setBaseContext(appCtx.getApplicationContext());
        }
        hostActivityRef = new WeakReference<>(null);
    }

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    public static WebView getOrCreate(Context ctx) {
        Context appCtx = ctx.getApplicationContext();
        appContextRef = appCtx;
        if (webView != null) {
            setActivityContext(ctx);
            return webView;
        }
        webCtx = new MutableContextWrapper(ctx);
        // Takip aktifken Chromium'un arka planda JS zamanlayıcılarını/DOM gözlemcisini dondurmasını engelle.
        webView = new WebView(webCtx) {
            @Override
            protected void onWindowVisibilityChanged(int visibility) {
                if (trackingActive && visibility != View.VISIBLE) {
                    super.onWindowVisibilityChanged(View.VISIBLE);
                    return;
                }
                super.onWindowVisibilityChanged(visibility);
            }
        };
        // Arayüz görünmezken (Activity yok edilmiş/arka plan) de renderer'ı "önemli" tut; sistem öldürmesin/dondurmasın.
        webView.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
        webView.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_YES);
        webView.setFocusable(true);
        webView.setFocusableInTouchMode(true);
        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setGeolocationEnabled(true);
        s.setJavaScriptCanOpenWindowsAutomatically(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        if (Build.VERSION.SDK_INT >= 33) {
            s.setAlgorithmicDarkeningAllowed(true);
        }
        String ua = s.getUserAgentString();
        if (ua != null) {
            s.setUserAgentString(ua.replace("; wv", ""));
        }

        CookieManager cm = CookieManager.getInstance();
        cm.setAcceptCookie(true);
        cm.setAcceptThirdPartyCookies(webView, true);

        webView.addJavascriptInterface(new AndroidBridge(appCtx), "AndroidBridge");

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onJsConfirm(WebView view, String url, String message, JsResult result) {
                return super.onJsConfirm(view, url, message, result);
            }

            @Override
            public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
                if (!isMhrsUrl(origin)) {
                    callback.invoke(origin, false, false);
                    return;
                }
                boolean granted = appCtx.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
                        || appCtx.checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
                if (granted) {
                    callback.invoke(origin, true, false);
                    return;
                }
                MainActivity act = hostActivityRef.get();
                if (act != null && !act.isFinishing()) {
                    act.requestLocationForWeb(origin, callback);
                } else {
                    callback.invoke(origin, false, false);
                }
            }
        });

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                // Kullanıcının dokunduğu MHRS / e-Devlet dışı bağlantılar dış tarayıcıda açılır;
                // dokunuşsuz yönlendirmeler (giriş akışları) uygulama içinde kalır.
                if (request == null || !request.isForMainFrame() || request.getUrl() == null) return false;
                Uri u = request.getUrl();
                String scheme = u.getScheme() == null ? "" : u.getScheme().toLowerCase(Locale.ROOT);
                boolean web = scheme.equals("http") || scheme.equals("https");
                if (web && (isMhrsUrl(u.toString()) || isLoginHost(u.getHost()) || !request.hasGesture())) return false;
                try {
                    Intent ext = new Intent(Intent.ACTION_VIEW, u);
                    ext.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    appCtx.startActivity(ext);
                } catch (Exception ignored) {
                }
                return true;
            }

            @Override
            public void onPageStarted(WebView view, String url, Bitmap favicon) {
                super.onPageStarted(view, url, favicon);
                trustedPage = isMhrsUrl(url);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                trustedPage = isMhrsUrl(url);
                if (trustedPage) {
                    mainFrameFailed = false;
                    injectUserscript(appCtx, view);
                }
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                super.onReceivedError(view, request, error);
                if (request != null && request.isForMainFrame()) {
                    mainFrameFailed = true;
                } else if (request != null && request.getUrl() != null
                        && request.getUrl().toString().contains("-chunk.js")) {
                    // MHRS'nin JS parçası yüklenemedi: sayfa bozuk kalır; sonraki tick'te yeniden yükle.
                    mainFrameFailed = true;
                }
            }

            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                // Renderer çöktü/öldürüldü: true dönmezsek uygulama da çöker. WebView'i yeniden kur.
                mainHandler.post(() -> {
                    if (view == webView) recreateWebView();
                });
                return true;
            }
        });

        registerNetworkWatcher(appCtx);
        webView.loadUrl(MHRS_URL);
        return webView;
    }

    private static void injectUserscript(Context appCtx, WebView view) {
        String script = loadUserscript(appCtx);
        if (script == null) return;

        String ver = "apk";
        try {
            ver = appCtx.getPackageManager().getPackageInfo(appCtx.getPackageName(), 0).versionName + "-apk";
        } catch (Exception ignored) {}

        boolean isDark = (appCtx.getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        String shim = "(function(){"
                + "if(window.__mhrsApkShim) return;"
                + "window.__mhrsApkShim = true;"
                + "window.__mhrsNativeDark = " + isDark + ";"
                + "window.GM_info = { script: { version: " + JSONObject.quote(ver) + " } };"
                + "var NB = window.AndroidBridge, T = " + JSONObject.quote(BRIDGE_TOKEN) + ";"
                + "window.__mhrsBridge = {"
                + " onStatus: function(r, t){ NB.onStatus(T, !!r, t == null ? null : String(t)); },"
                + " notify: function(a, b, h){ NB.notify(T, String(a), String(b), !!h); },"
                + " notifyMatch: function(a, b){ NB.notifyMatch(T, String(a), String(b)); },"
                + " clearMatchNotif: function(){ NB.clearMatchNotif(T); },"
                + " scheduleNext: function(ms){ NB.scheduleNext(T, Number(ms) || 0); },"
                + " setTracking: function(r){ NB.setTracking(T, !!r); },"
                + " setWorkSchedule: function(e){ NB.setWorkSchedule(T, !!e); }"
                + "};"
                + "window.GM_getValue = function(k, d){ return NB.getValue(T, String(k), d === undefined ? '' : String(d)); };"
                + "window.GM_setValue = function(k, v){ NB.setValue(T, String(k), String(v)); };"
                + "var _cbId = 1; window.__gmCbs = {};"
                + "window.__gmDone = function(id, status){ var cb = window.__gmCbs[id]; delete window.__gmCbs[id]; if(!cb) return; if(status > 0){ if(cb.onload) cb.onload({ status: status }); } else { if(cb.onerror) cb.onerror(); } };"
                + "window.GM_xmlhttpRequest = function(o){ var id = _cbId++; window.__gmCbs[id] = o; NB.httpPost(T, id, o.url || '', o.data || '', JSON.stringify(o.headers || {})); };"
                + "var _dId = 1; window.__dCbs = {};"
                + "window.__dDone = function(id){ var fn = window.__dCbs[id]; delete window.__dCbs[id]; if(fn) fn(); };"
                + "window.__nativeDelay = function(ms){ return new Promise(function(r){ var id = _dId++; window.__dCbs[id] = r; NB.delay(T, id, Math.max(50, Math.min(ms|0, 60000))); }); };"
                + "})();\n";

        view.evaluateJavascript(shim + script, null);
    }

    private static String loadUserscript(Context appCtx) {
        if (cachedScript != null) return cachedScript;
        try (BufferedReader br = new BufferedReader(new InputStreamReader(
                appCtx.getAssets().open("mhrs-otomatikrandevu.user.js"), StandardCharsets.UTF_8))) {
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = br.readLine()) != null) {
                sb.append(line).append('\n');
            }
            cachedScript = sb.toString();
            return cachedScript;
        } catch (Exception e) {
            return null;
        }
    }

    public static class AndroidBridge {
        private final Context appCtx;
        private final SharedPreferences prefs;

        private static boolean allowed(String tok) {
            return trustedPage && BRIDGE_TOKEN.equals(tok);
        }

        AndroidBridge(Context appCtx) {
            this.appCtx = appCtx;
            this.prefs = appCtx.getSharedPreferences("mhrs_cfg", Context.MODE_PRIVATE);
        }

        @JavascriptInterface
        public String getValue(String tok, String key, String defVal) {
            if (!allowed(tok)) return defVal;
            return prefs.getString(key, defVal);
        }

        @JavascriptInterface
        public void setValue(String tok, String key, String value) {
            if (!allowed(tok)) return;
            prefs.edit().putString(key, value).apply();
        }

        @JavascriptInterface
        public void setTracking(String tok, boolean running) {
            if (!allowed(tok)) return;
            trackingActive = running;
            mainHandler.post(() -> {
                if (!running) {
                    cancelNativeTick();
                    lastNotifText = "";
                    nextTickWall = 0L;
                    lastJsStatusAt = 0L;
                }
                Intent i = new Intent(appCtx, TrackerService.class);
                try {
                    if (running) {
                        i.setAction(TrackerService.ACTION_START);
                        i.putExtra(TrackerService.EXTRA_TEXT, "Takip çalışıyor…");
                        appCtx.startForegroundService(i);
                    } else {
                        i.setAction(TrackerService.ACTION_STOP);
                        appCtx.startService(i);
                    }
                } catch (Exception ignored) {
                }
            });
        }

        @JavascriptInterface
        public void delay(String tok, int id, long ms) {
            if (!allowed(tok)) return;
            long safeMs = Math.max(50L, Math.min(ms, 60000L));
            mainHandler.postDelayed(() -> {
                if (webView != null) {
                    webView.evaluateJavascript("window.__dDone && window.__dDone(" + id + ");", null);
                }
            }, safeMs);
        }

        @JavascriptInterface
        public void scheduleNext(String tok, long delayMs) {
            if (!allowed(tok)) return;
            long safeDelay = Math.max(1000L, Math.min(delayMs, 15L * 60L * 1000L));
            mainHandler.post(() -> {
                cancelNativeTick();
                if (!trackingActive) return;
                nextTickElapsedAt = SystemClock.elapsedRealtime() + safeDelay;
                nextTickWall = System.currentTimeMillis() + safeDelay;
                scheduleNativeAlarm(appCtx, nextTickElapsedAt);
                pendingTick = () -> {
                    pendingTick = null;
                    fireTickNow();
                };
                mainHandler.postDelayed(pendingTick, safeDelay);
                startTickWatchdog();
            });
        }

        @JavascriptInterface
        public void setWorkSchedule(String tok, boolean enabled) {
            if (!allowed(tok)) return;
            workScheduleEnabled = enabled;
            mainHandler.post(WebHolder::updateWorkScheduleLoop);
        }

        @JavascriptInterface
        public void onStatus(String tok, boolean running, String text) {
            if (!allowed(tok)) return;
            trackingActive = running;
            if (running && text != null) {
                lastJsStatusAt = System.currentTimeMillis();
            }
            if (!running || text == null || text.equals(lastNotifText)) return;
            lastNotifText = text;
            mainHandler.post(() -> TrackerService.updateStatus(appCtx, text));
        }

        @JavascriptInterface
        public void notify(String tok, String title, String body, boolean highPriority) {
            if (!allowed(tok)) return;
            mainHandler.post(() -> TrackerService.sendAlert(appCtx, title, body, highPriority));
        }

        @JavascriptInterface
        public void notifyMatch(String tok, String title, String body) {
            if (!allowed(tok)) return;
            mainHandler.post(() -> TrackerService.sendMatchAlert(appCtx, title, body));
        }

        @JavascriptInterface
        public void clearMatchNotif(String tok) {
            if (!allowed(tok)) return;
            mainHandler.post(() -> TrackerService.cancelMatchAlert(appCtx));
        }

        @JavascriptInterface
        public void httpPost(String tok, int cbId, String urlStr, String body, String headersJson) {
            if (!allowed(tok) || urlStr == null || !urlStr.startsWith("https://ntfy.sh/")) {
                deliverHttp(cbId, 0);
                return;
            }
            netExec.execute(() -> {
                int code = 0;
                HttpURLConnection conn = null;
                try {
                    conn = (HttpURLConnection) new URL(urlStr).openConnection();
                    conn.setRequestMethod("POST");
                    conn.setConnectTimeout(8000);
                    conn.setReadTimeout(8000);
                    conn.setDoOutput(true);
                    JSONObject hdrs = new JSONObject(headersJson);
                    Iterator<String> keys = hdrs.keys();
                    while (keys.hasNext()) {
                        String k = keys.next();
                        conn.setRequestProperty(k, hdrs.optString(k, ""));
                    }
                    byte[] bytes = (body != null ? body : "").getBytes(StandardCharsets.UTF_8);
                    try (OutputStream os = conn.getOutputStream()) {
                        os.write(bytes);
                    }
                    code = conn.getResponseCode();
                } catch (Exception ignored) {
                    code = 0;
                } finally {
                    if (conn != null) conn.disconnect();
                }
                deliverHttp(cbId, code);
            });
        }

        private void deliverHttp(int cbId, int status) {
            mainHandler.post(() -> {
                if (webView != null) {
                    webView.evaluateJavascript("window.__gmDone && window.__gmDone(" + cbId + "," + status + ");", null);
                }
            });
        }
    }
}
