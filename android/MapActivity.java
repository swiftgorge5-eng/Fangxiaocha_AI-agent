package com.swiftgorge.fangxiaocha;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.webkit.*;
import android.widget.FrameLayout;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.util.Collections;
import static android.Manifest.permission.ACCESS_COARSE_LOCATION;
import static android.Manifest.permission.ACCESS_FINE_LOCATION;

// Dedicated, non-exported WebView. No photo access, report storage or model bridge.
public final class MapActivity extends Activity {
    private static final String ORIGIN = "https://map.appassets.androidplatform.net";
    private static final String PAGE = ORIGIN + "/map.html";
    private static final String CSP = "default-src 'none'; script-src 'self' 'unsafe-eval' https://*.amap.com https://g.alicdn.com; style-src 'self' 'unsafe-inline' https://*.amap.com; connect-src 'self' https://*.amap.com https://*.autonavi.com blob: data:; worker-src blob: 'self' https://*.amap.com; img-src 'self' data: blob: https://*.amap.com https://*.autonavi.com https://g.alicdn.com; font-src data: https://*.amap.com; base-uri 'none'; form-action 'none'";
    private WebView map;
    private GeolocationPermissions.Callback pending;
    private String pendingOrigin;
    private boolean asked;
    private boolean hasLocation() {
        return checkSelfPermission(ACCESS_COARSE_LOCATION)==PackageManager.PERMISSION_GRANTED
            || checkSelfPermission(ACCESS_FINE_LOCATION)==PackageManager.PERMISSION_GRANTED;
    }
    private void resolveLocation(boolean allow) {
        GeolocationPermissions.Callback callback = pending;
        pending = null;
        if (callback != null) callback.invoke(pendingOrigin,allow,false);
    }
    @Override public void onRequestPermissionsResult(int code, String[] names, int[] results) {
        super.onRequestPermissionsResult(code,names,results);
        if (code==7) resolveLocation(hasLocation() && !isFinishing());
    }
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        FrameLayout root=new FrameLayout(this);
        root.setOnApplyWindowInsetsListener((v,i)->{
            v.setPadding(i.getSystemWindowInsetLeft(),i.getSystemWindowInsetTop(),
                         i.getSystemWindowInsetRight(),i.getSystemWindowInsetBottom());
            return i.consumeSystemWindowInsets();
        });
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        map=new WebView(this);
        root.addView(map);
        setContentView(root);
        WebSettings s=map.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setGeolocationEnabled(true);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        map.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                return !PAGE.equals(r.getUrl().toString());
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                Uri uri = r.getUrl();
                String host = uri.getHost();
                String path = uri.getPath();
                if ("https".equals(uri.getScheme()) && host!=null && !r.isForMainFrame() &&
                    (host.endsWith(".amap.com") || host.endsWith(".autonavi.com") || host.equals("g.alicdn.com")))
                    return null;
                if (uri.toString().startsWith(ORIGIN+"/") && path!=null && "GET".equals(r.getMethod()) &&
                    (path.equals("/map.html") || path.equals("/map.css") || path.equals("/map.js") || path.equals("/data/community-coords.json"))) {
                    String mime = path.endsWith("html") ? "text/html" : path.endsWith("css") ? "text/css" :
                        path.endsWith("js") ? "text/javascript" : "application/json";
                    try {
                        return new WebResourceResponse(mime,"UTF-8",200,"OK",Collections.singletonMap("Content-Security-Policy",CSP),
                            getAssets().open("www"+path));
                    } catch (IOException ignored) {}
                }
                return new WebResourceResponse("text/plain","UTF-8",404,"Not Found",null,new ByteArrayInputStream(new byte[0]));
            }
        });
        map.setWebChromeClient(new WebChromeClient() {
            @Override public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
                if (!(ORIGIN.equals(origin) || (ORIGIN+"/").equals(origin)) || !PAGE.equals(map.getUrl())) {
                    callback.invoke(origin,false,false);
                } else if (hasLocation() || asked) {
                    callback.invoke(origin,hasLocation(),false);
                } else {
                    asked=true;
                    pending=callback;
                    pendingOrigin=origin;
                    requestPermissions(new String[]{ACCESS_COARSE_LOCATION,ACCESS_FINE_LOCATION},7);
                }
            }
            @Override public void onGeolocationPermissionsHidePrompt() { pending=null; }
            @Override public boolean onJsPrompt(WebView v,String url,String msg,String value,JsPromptResult result) {
                if (PAGE.equals(url) && "map:input".equals(msg)) {
                    result.confirm(getIntent().getStringExtra("input"));
                } else if (PAGE.equals(url) && "map:result".equals(msg) && value!=null && value.length()<32768) {
                    result.confirm("ok");
                    setResult(RESULT_OK,new Intent().putExtra("result",value));
                    finish();
                } else result.cancel();
                return true;
            }
        });
        map.loadUrl(PAGE);
    }
    @Override protected void onDestroy() {
        resolveLocation(false);
        map.destroy();
        super.onDestroy();
    }
}
