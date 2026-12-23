package com.swiftgorge.fangxiaocha;

import android.content.*;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import java.io.*;

/** Only an explicitly granted camera may write one temporary JPEG, never a caller-supplied path. */
public final class CaptureProvider extends ContentProvider {
    static final String AUTHORITY = "com.swiftgorge.fangxiaocha.capture";
    private static File directory(Context context) { return new File(context.getCacheDir(),"captures"); }
    static Uri create(Context context) throws IOException {
        File dir=directory(context);
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("Camera cache unavailable");
        File file=File.createTempFile("capture-", ".jpg", dir);
        return new Uri.Builder().scheme("content").authority(AUTHORITY).appendPath(file.getName()).build();
    }
    static void clean(Context context) {
        File[] old=directory(context).listFiles();
        if (old!=null) for (File entry:old) if (entry.lastModified()<System.currentTimeMillis()-86400000L) entry.delete();
    }
    static File file(Context context,Uri uri) {
        String name=uri.getLastPathSegment();
        if (!AUTHORITY.equals(uri.getAuthority()) || uri.getPathSegments().size()!=1 || name==null ||
                !name.matches("capture-[0-9]+[.]jpg")) throw new IllegalArgumentException("Invalid capture");
        return new File(directory(context),name);
    }
    @Override public boolean onCreate() { return true; }
    @Override public String getType(Uri uri) { return "image/jpeg"; }
    @Override public ParcelFileDescriptor openFile(Uri uri,String mode) throws FileNotFoundException {
        File f=file(getContext(),uri);
        if (!f.isFile()) throw new FileNotFoundException("Capture expired");
        int flags=ParcelFileDescriptor.parseMode(mode) & ~ParcelFileDescriptor.MODE_CREATE;
        return ParcelFileDescriptor.open(f,flags);
    }
    @Override public Cursor query(Uri uri,String[] projection,String where,String[] args,String order) {
        File f=file(getContext(),uri);
        String[] columns=projection!=null?projection:new String[]{OpenableColumns.DISPLAY_NAME,OpenableColumns.SIZE};
        MatrixCursor c=new MatrixCursor(columns,1);
        if (f.isFile()) {
            MatrixCursor.RowBuilder row=c.newRow();
            for (String col:columns) {
                if (OpenableColumns.DISPLAY_NAME.equals(col)) row.add(f.getName());
                else if (OpenableColumns.SIZE.equals(col)) row.add(f.length());
                else row.add(null);
            }
        }
        return c;
    }
    @Override public Uri insert(Uri uri,ContentValues values){throw new UnsupportedOperationException();}
    @Override public int update(Uri u,ContentValues v,String s,String[] a){throw new UnsupportedOperationException();}
    @Override public int delete(Uri u,String s,String[] a){throw new UnsupportedOperationException();}
}
