package dev.rasne.mhrstakipci;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;

import java.io.File;
import java.io.FileNotFoundException;

public class ApkFileProvider extends ContentProvider {
    public static final String AUTHORITY = "dev.rasne.mhrstakipci.apkprovider";

    @Override
    public boolean onCreate() {
        return true;
    }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        if (getContext() == null || uri == null || !"/update.apk".equals(uri.getPath())) {
            throw new FileNotFoundException("Invalid APK URI");
        }
        File apk = new File(getContext().getCacheDir(), "update.apk");
        if (!apk.exists()) {
            throw new FileNotFoundException("APK not found");
        }
        return ParcelFileDescriptor.open(apk, ParcelFileDescriptor.MODE_READ_ONLY);
    }

    @Override
    public String getType(Uri uri) {
        return "application/vnd.android.package-archive";
    }

    @Override
    public Cursor query(Uri uri, String[] projection, String selection, String[] selectionArgs, String sortOrder) {
        if (getContext() == null || uri == null || !"/update.apk".equals(uri.getPath())) return null;
        File apk = new File(getContext().getCacheDir(), "update.apk");
        if (!apk.exists()) return null;
        String[] cols = projection != null && projection.length > 0
                ? projection
                : new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE};
        MatrixCursor cursor = new MatrixCursor(cols, 1);
        Object[] row = new Object[cols.length];
        for (int i = 0; i < cols.length; i++) {
            if (OpenableColumns.DISPLAY_NAME.equals(cols[i])) row[i] = "mhrs-takipci.apk";
            else if (OpenableColumns.SIZE.equals(cols[i])) row[i] = apk.length();
        }
        cursor.addRow(row);
        return cursor;
    }
    @Override public Uri insert(Uri u, ContentValues v) { return null; }
    @Override public int delete(Uri u, String s, String[] sa) { return 0; }
    @Override public int update(Uri u, ContentValues v, String s, String[] sa) { return 0; }
}
