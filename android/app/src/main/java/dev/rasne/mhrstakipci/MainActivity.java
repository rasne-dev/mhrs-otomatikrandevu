package dev.rasne.mhrstakipci;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.PowerManager;
import android.provider.Settings;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.webkit.GeolocationPermissions;
import android.webkit.WebView;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.PopupMenu;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

public class MainActivity extends Activity {
    private static final String LATEST_RELEASE_API = "https://api.github.com/repos/rasne-dev/mhrs-otomatikrandevu/releases/latest";
    private static final String LATEST_APK_URL = "https://github.com/rasne-dev/mhrs-otomatikrandevu/releases/latest/download/mhrs-takipci.apk";

    private LinearLayout rootLayout;
    private LinearLayout topBar;
    private FrameLayout webContainer;
    private WebView webView;
    private Button batteryBtn;
    private TextView updateBanner;
    private boolean downloadingUpdate = false;
    private String pendingUpdateVer = "";
    private String pendingUpdateCurVer = "";
    private String pendingUpdateNotes = "";
    private String pendingGeoOrigin;
    private GeolocationPermissions.Callback pendingGeoCallback;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        TrackerService.ensureChannels(this);
        requestNotificationPermission();

        LinearLayout root = new LinearLayout(this);
        rootLayout = root;
        root.setOrientation(LinearLayout.VERTICAL);
        root.setLayoutParams(new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        LinearLayout bar = new LinearLayout(this);
        topBar = bar;
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        int pad = dp(6);
        bar.setPadding(pad, pad, pad, pad);

        root.setOnApplyWindowInsetsListener((v, insets) -> {
            int top, bottom, left, right;
            if (Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets sys = insets.getInsets(
                        WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                top = sys.top;
                bottom = sys.bottom;
                left = sys.left;
                right = sys.right;
            } else {
                top = insets.getSystemWindowInsetTop();
                bottom = insets.getSystemWindowInsetBottom();
                left = insets.getSystemWindowInsetLeft();
                right = insets.getSystemWindowInsetRight();
            }
            v.setPadding(left, top, right, bottom);
            return insets;
        });

        Button backBtn = makeBarBtn("←", "Önceki sayfa");
        backBtn.setOnClickListener(v -> {
            if (webView != null && webView.canGoBack()) webView.goBack();
        });

        Button reloadBtn = makeBarBtn("↻", "Sayfayı yenile");
        reloadBtn.setOnClickListener(v -> {
            if (webView != null) webView.reload();
        });

        TextView title = new TextView(this);
        title.setText("MHRS Takipçi");
        title.setTextColor(Color.WHITE);
        title.setTextSize(15f);
        title.setSingleLine(true);
        title.setEllipsize(TextUtils.TruncateAt.END);
        title.setPadding(dp(6), 0, dp(6), 0);
        LinearLayout.LayoutParams titleLp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        title.setLayoutParams(titleLp);

        batteryBtn = makeBarBtn("Pil İzni", "Arka plan pil iznini aç");
        batteryBtn.setOnClickListener(v -> openBatteryExemption());

        Button menuBtn = makeBarBtn("⋮", "Uygulama menüsü");
        ((LinearLayout.LayoutParams) menuBtn.getLayoutParams()).setMarginEnd(0);
        menuBtn.setOnClickListener(this::showAppMenu);

        bar.addView(backBtn);
        bar.addView(reloadBtn);
        bar.addView(title);
        bar.addView(batteryBtn);
        bar.addView(menuBtn);

        updateBanner = new TextView(this);
        updateBanner.setVisibility(View.GONE);
        updateBanner.setBackgroundColor(Color.parseColor("#D97706"));
        updateBanner.setTextColor(Color.WHITE);
        updateBanner.setTextSize(13.5f);
        updateBanner.setGravity(Gravity.CENTER);
        updateBanner.setSingleLine(true);
        updateBanner.setEllipsize(TextUtils.TruncateAt.END);
        updateBanner.setPadding(dp(12), dp(8), dp(12), dp(8));
        updateBanner.setClickable(true);
        updateBanner.setFocusable(true);
        updateBanner.setContentDescription("Yeni sürüme güncelle");
        updateBanner.setLayoutParams(new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        updateBanner.setOnClickListener(v -> showUpdateDialog());

        webContainer = new FrameLayout(this);
        webContainer.setLayoutParams(new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        root.addView(bar);
        root.addView(updateBanner);
        root.addView(webContainer);
        applyThemeColors(isNightMode());
        setContentView(root);
        root.requestApplyInsets();
        checkAppUpdate(false);
    }

    private Button makeBarBtn(String label, String contentDesc) {
        Button b = new Button(this);
        b.setText(label);
        b.setContentDescription(contentDesc);
        b.setTextColor(Color.WHITE);
        b.setAllCaps(false);
        b.setSingleLine(true);
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(Color.parseColor("#115E59"));
        bg.setCornerRadius(dp(6));
        b.setBackground(bg);
        b.setMinWidth(dp(38));
        b.setMinimumWidth(dp(38));
        b.setMinHeight(dp(34));
        b.setMinimumHeight(dp(34));
        b.setPadding(dp(8), dp(4), dp(8), dp(4));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.setMarginEnd(dp(4));
        b.setLayoutParams(lp);
        return b;
    }

    private boolean isNightMode() {
        return (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
    }

    private void applyThemeColors(boolean dark) {
        int barColor = Color.parseColor(dark ? "#0D4F4A" : "#0F766E");
        int btnColor = Color.parseColor(dark ? "#0A3D39" : "#115E59");
        if (rootLayout != null) rootLayout.setBackgroundColor(barColor);
        if (topBar != null) {
            topBar.setBackgroundColor(barColor);
            for (int i = 0; i < topBar.getChildCount(); i++) {
                View child = topBar.getChildAt(i);
                if (child instanceof Button) {
                    GradientDrawable bg = new GradientDrawable();
                    bg.setColor(btnColor);
                    bg.setCornerRadius(dp(6));
                    child.setBackground(bg);
                }
            }
        }
        if (webContainer != null) {
            webContainer.setBackgroundColor(Color.parseColor(dark ? "#0F172A" : "#FFFFFF"));
        }
        if (webView != null) {
            webView.evaluateJavascript("window.__mhrsSetTheme && window.__mhrsSetTheme(" + dark + ");", null);
        }
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        boolean dark = (newConfig.uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        applyThemeColors(dark);
    }

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }

    @Override
    protected void onStart() {
        super.onStart();
        attachWebView();
        updateBatteryBtn();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) {
            webView.onResume();
            webView.resumeTimers();
        }
        updateBatteryBtn();
        WebHolder.nudgeIfDue();
    }

    @Override
    protected void onStop() {
        super.onStop();
        // Takip aktifse WebView'i bağlı ve uyanık tut; yalnızca takip kapalıysa duraklat.
        if (!WebHolder.isTrackingActive()) {
            if (webView != null && webView.getParent() == webContainer) {
                webContainer.removeView(webView);
            }
            WebHolder.clearActivityContext(getApplicationContext());
            if (webView != null) {
                webView.onPause();
            }
        }
    }

    @Override
    protected void onDestroy() {
        if (pendingGeoCallback != null) {
            pendingGeoCallback.invoke(pendingGeoOrigin, false, false);
            pendingGeoCallback = null;
            pendingGeoOrigin = null;
        }
        if (webView != null && webView.getParent() == webContainer) {
            webContainer.removeView(webView);
        }
        WebHolder.clearActivityContext(getApplicationContext());
        // Takip sürüyorsa WebView pencereden ayrılsa da duraklatılmasın.
        if (WebHolder.isTrackingActive() && webView != null) {
            webView.onResume();
            webView.resumeTimers();
        }
        super.onDestroy();
    }

    // WebHolder WebView'i yeniden kurduğunda yeni örneği ekrana bağlar.
    public void reattachWebView() {
        attachWebView();
    }

    private void attachWebView() {
        webView = WebHolder.getOrCreate(this);
        ViewGroup parent = (ViewGroup) webView.getParent();
        if (parent != null && parent != webContainer) {
            parent.removeView(webView);
        }
        if (webView.getParent() == null) {
            webContainer.addView(webView, new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        }
    }

    public void requestLocationForWeb(String origin, GeolocationPermissions.Callback callback) {
        if (pendingGeoCallback != null) {
            pendingGeoCallback.invoke(pendingGeoOrigin, false, false);
        }
        pendingGeoOrigin = origin;
        pendingGeoCallback = callback;
        requestPermissions(new String[]{
                Manifest.permission.ACCESS_FINE_LOCATION,
                Manifest.permission.ACCESS_COARSE_LOCATION
        }, 101);
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == 101 && pendingGeoCallback != null) {
            boolean granted = false;
            for (int r : grantResults) {
                if (r == PackageManager.PERMISSION_GRANTED) {
                    granted = true;
                    break;
                }
            }
            GeolocationPermissions.Callback cb = pendingGeoCallback;
            String orig = pendingGeoOrigin;
            pendingGeoCallback = null;
            pendingGeoOrigin = null;
            cb.invoke(orig, granted, false);
        }
    }

    private void requestNotificationPermission() {
        if (Build.VERSION.SDK_INT >= 33) {
            if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 100);
            }
        }
    }

    private void updateBatteryBtn() {
        PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
        boolean ignoring = pm != null && pm.isIgnoringBatteryOptimizations(getPackageName());
        batteryBtn.setVisibility(ignoring ? View.GONE : View.VISIBLE);
    }

    @SuppressLint("BatteryLife")
    private void openBatteryExemption() {
        try {
            Intent i = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
            i.setData(Uri.parse("package:" + getPackageName()));
            startActivity(i);
        } catch (Exception e) {
            try {
                startActivity(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
            } catch (Exception ignored) {
            }
        }
    }

    private void showAppMenu(View anchor) {
        PopupMenu pm = new PopupMenu(this, anchor);
        pm.getMenu().add(0, 1, 0, "Güncelleme kontrol et");
        pm.getMenu().add(0, 2, 1, "Bildirim & Alarm testi");
        pm.getMenu().add(0, 3, 2, "Pil & Uygulama ayarları");
        pm.getMenu().add(0, 4, 3, "MHRS Ana Sayfa");
        pm.getMenu().add(0, 5, 4, "Hakkında / Sürüm");
        pm.setOnMenuItemClickListener(item -> {
            switch (item.getItemId()) {
                case 1:
                    Toast.makeText(this, "Güncelleme kontrol ediliyor…", Toast.LENGTH_SHORT).show();
                    checkAppUpdate(true);
                    return true;
                case 2:
                    TrackerService.sendAlert(this, "MHRS Takipçi Test", "Sesli alarm ve saat bildirimi testi.", true);
                    return true;
                case 3:
                    openAppDetails();
                    return true;
                case 4:
                    if (webView != null) webView.loadUrl("https://mhrs.gov.tr/vatandas/#/");
                    return true;
                case 5:
                    showAboutDialog();
                    return true;
                default:
                    return false;
            }
        });
        pm.show();
    }

    private void openAppDetails() {
        try {
            Intent i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
            i.setData(Uri.parse("package:" + getPackageName()));
            startActivity(i);
        } catch (Exception ignored) {}
    }

    private void showAboutDialog() {
        String curVer = "?";
        try { curVer = getPackageManager().getPackageInfo(getPackageName(), 0).versionName; } catch (Exception ignored) {}
        new AlertDialog.Builder(this)
                .setTitle("MHRS Takipçi v" + curVer)
                .setMessage("Yalnızca kişisel takip ve test amaçlıdır.\nKişisel veriler cihaz dışına gönderilmez.")
                .setPositiveButton("Tamam", null)
                .setNeutralButton("GitHub", (d, w) -> {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("https://github.com/rasne-dev/mhrs-otomatikrandevu/releases")));
                    } catch (Exception ignored) {}
                })
                .show();
    }

    private void checkAppUpdate(boolean manual) {
        new Thread(() -> {
            HttpURLConnection conn = null;
            try {
                String curVer = getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
                conn = (HttpURLConnection) new URL(LATEST_RELEASE_API).openConnection();
                conn.setRequestMethod("GET");
                conn.setRequestProperty("Accept", "application/vnd.github+json");
                conn.setRequestProperty("User-Agent", "MhrsTakipci/" + curVer);
                conn.setConnectTimeout(5000);
                conn.setReadTimeout(5000);
                if (conn.getResponseCode() != 200) {
                    if (manual) runOnUiThread(() -> Toast.makeText(this, "Güncelleme sunucusuna ulaşılamadı.", Toast.LENGTH_SHORT).show());
                    return;
                }
                StringBuilder sb = new StringBuilder();
                try (BufferedReader br = new BufferedReader(new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8))) {
                    String line;
                    while ((line = br.readLine()) != null) sb.append(line);
                }
                JSONObject rel = new JSONObject(sb.toString());
                String tag = rel.optString("tag_name", "");
                String rawBody = rel.optString("body", "");
                String remoteVer = tag.startsWith("v") ? tag.substring(1) : tag;
                if (isNewerVersion(remoteVer, curVer)) {
                    String cleanNotes = formatReleaseNotes(rawBody);
                    runOnUiThread(() -> {
                        if (!isFinishing() && !isDestroyed()) {
                            pendingUpdateVer = remoteVer;
                            pendingUpdateCurVer = curVer;
                            pendingUpdateNotes = cleanNotes;
                            updateBanner.setText("⬆ v" + remoteVer + " sürümüne güncelle");
                            updateBanner.setVisibility(View.VISIBLE);
                            if (manual) {
                                showUpdateDialog();
                            }
                        }
                    });
                } else if (manual) {
                    runOnUiThread(() -> Toast.makeText(this, "Zaten en güncel sürüm yüklü (v" + curVer + ").", Toast.LENGTH_SHORT).show());
                }
            } catch (Exception ignored) {
                if (manual) runOnUiThread(() -> Toast.makeText(this, "Güncelleme kontrol edilemedi.", Toast.LENGTH_SHORT).show());
            } finally {
                if (conn != null) conn.disconnect();
            }
        }).start();
    }

    private static String formatReleaseNotes(String md) {
        if (md == null) return "";
        String s = md.replace("\r\n", "\n")
                .replaceAll("(?m)^#+\\s*.*\\n?", "")
                .replace("**", "")
                .replace("`", "")
                .replace("*", "")
                .trim();
        return s.length() > 800 ? s.substring(0, 797) + "…" : s;
    }

    private void showUpdateDialog() {
        if (downloadingUpdate) return;
        String title = pendingUpdateVer.isEmpty() ? "Yeni Sürüm Mevcut" : "Yeni Sürüm: v" + pendingUpdateVer;
        StringBuilder msg = new StringBuilder();
        if (!pendingUpdateCurVer.isEmpty()) {
            msg.append("Yüklü sürüm: v").append(pendingUpdateCurVer);
        }
        if (!pendingUpdateNotes.isEmpty()) {
            if (msg.length() > 0) msg.append("\n\n");
            msg.append(pendingUpdateNotes);
        } else {
            if (msg.length() > 0) msg.append("\n\n");
            msg.append("Yeni sürümü indirip kurmak ister misin?");
        }
        new AlertDialog.Builder(this)
                .setTitle(title)
                .setMessage(msg.toString())
                .setPositiveButton("Güncelle", (d, w) -> downloadAndInstallApk())
                .setNegativeButton("Sonra", null)
                .show();
    }

    private void downloadAndInstallApk() {
        if (downloadingUpdate) return;
        if (Build.VERSION.SDK_INT >= 26 && !getPackageManager().canRequestPackageInstalls()) {
            Toast.makeText(this, "Uygulama içi kurulum iznini açıp tekrar Güncelle'ye bas.", Toast.LENGTH_LONG).show();
            try {
                Intent i = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getPackageName()));
                startActivity(i);
            } catch (Exception ignored) {}
            return;
        }
        downloadingUpdate = true;
        String prevLabel = updateBanner.getText().toString();
        updateBanner.setEnabled(false);
        updateBanner.setText(pendingUpdateVer.isEmpty() ? "Yeni sürüm indiriliyor…" : "v" + pendingUpdateVer + " indiriliyor…");
        Toast.makeText(this, "Yeni sürüm indiriliyor…", Toast.LENGTH_SHORT).show();
        new Thread(() -> {
            HttpURLConnection conn = null;
            boolean ok = false;
            File tmpFile = new File(getCacheDir(), "update.apk.tmp");
            File outFile = new File(getCacheDir(), "update.apk");
            try {
                String url = LATEST_APK_URL;
                for (int hops = 0; hops < 5; hops++) {
                    if (url == null || !url.startsWith("https://")) break;
                    conn = (HttpURLConnection) new URL(url).openConnection();
                    conn.setInstanceFollowRedirects(false);
                    conn.setRequestProperty("User-Agent", "MhrsTakipci");
                    conn.setConnectTimeout(10000);
                    conn.setReadTimeout(20000);
                    int code = conn.getResponseCode();
                    if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                        String loc = conn.getHeaderField("Location");
                        conn.disconnect();
                        if (loc == null || !loc.startsWith("https://")) break;
                        url = loc;
                        continue;
                    }
                    if (code == 200) {
                        long expectedLen = conn.getContentLengthLong();
                        try (InputStream in = conn.getInputStream();
                             FileOutputStream out = new FileOutputStream(tmpFile)) {
                            byte[] buf = new byte[8192];
                            int n;
                            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                        }
                        boolean complete = tmpFile.length() > 10000
                                && (expectedLen <= 0 || tmpFile.length() == expectedLen);
                        if (complete) {
                            if (outFile.exists()) outFile.delete();
                            ok = tmpFile.renameTo(outFile);
                            if (ok && !isOwnApk(outFile)) {
                                outFile.delete();
                                ok = false;
                            }
                        }
                    }
                    break;
                }
            } catch (Exception ignored) {
                ok = false;
            } finally {
                if (conn != null) conn.disconnect();
                if (!ok && tmpFile.exists()) tmpFile.delete();
            }
            boolean success = ok;
            runOnUiThread(() -> {
                downloadingUpdate = false;
                if (isFinishing() || isDestroyed()) return;
                updateBanner.setEnabled(true);
                updateBanner.setText(prevLabel);
                if (!success) {
                    Toast.makeText(this, "İndirme başarısız; tarayıcıdan deneniyor.", Toast.LENGTH_SHORT).show();
                    try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(LATEST_APK_URL))); } catch (Exception ignored) {}
                    return;
                }
                try {
                    Uri apkUri = Uri.parse("content://" + ApkFileProvider.AUTHORITY + "/update.apk");
                    Intent install = new Intent(Intent.ACTION_VIEW);
                    install.setDataAndType(apkUri, "application/vnd.android.package-archive");
                    install.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(install);
                } catch (Exception e) {
                    Toast.makeText(this, "Kurulum ekranı açılamadı.", Toast.LENGTH_SHORT).show();
                }
            });
        }).start();
    }

    private boolean isOwnApk(File f) {
        try {
            android.content.pm.PackageInfo pi = getPackageManager()
                    .getPackageArchiveInfo(f.getAbsolutePath(), 0);
            return pi != null && getPackageName().equals(pi.packageName);
        } catch (Exception e) {
            return false;
        }
    }

    private static boolean isNewerVersion(String remote, String local) {
        if (remote == null || local == null || remote.isEmpty()) return false;
        String[] r = remote.split("\\.");
        String[] l = local.split("\\.");
        int len = Math.max(r.length, l.length);
        for (int i = 0; i < len; i++) {
            int rv = i < r.length ? parseIntSafe(r[i]) : 0;
            int lv = i < l.length ? parseIntSafe(l[i]) : 0;
            if (rv != lv) return rv > lv;
        }
        return false;
    }

    private static int parseIntSafe(String s) {
        try { return Integer.parseInt(s.replaceAll("[^0-9]", "")); } catch (Exception e) { return 0; }
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }
}
