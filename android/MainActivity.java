package com.swiftgorge.fangxiaocha;

import android.app.*;
import android.content.*;
import android.graphics.Color;
import android.net.Uri;
import android.os.*;
import android.provider.Settings;
import java.security.MessageDigest;
import android.view.*;
import android.webkit.*;
import android.widget.*;
import java.io.*;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.*;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONObject;

public final class MainActivity extends Activity {
    private static final String ORIGIN = "https://appassets.androidplatform.net";
    private static final String INDEX = ORIGIN + "/index.html";
    private WebView web;
    private static final String SERVICE="https://fangxiaocha-android-api.swiftgorge5.chatgpt.site/api/";
    private final ConcurrentMap<Integer,HttpsURLConnection> active=new ConcurrentHashMap<>();
    private String export;
    private ValueCallback<Uri[]> picker;
    private Uri capture;
    private final List<Uri> captures=new ArrayList<>();
    private static final int CAMERA_GRANT=Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION;
    private final ExecutorService pool = Executors.newFixedThreadPool(3);

    private void message(String s) { Toast.makeText(this, s, Toast.LENGTH_LONG).show(); }
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        CaptureProvider.clean(this);
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.rgb(246,244,238));
        root.setOnApplyWindowInsetsListener((v,i)->{
            v.setPadding(i.getSystemWindowInsetLeft(),i.getSystemWindowInsetTop(),
                         i.getSystemWindowInsetRight(),i.getSystemWindowInsetBottom());
            return i.consumeSystemWindowInsets();
        });
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        web = new WebView(this);
        root.addView(web);
        setContentView(root);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setGeolocationEnabled(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if (INDEX.equals(u.toString().split("#",2)[0])) return false;
                if (r.isForMainFrame() && r.hasGesture() && "https".equals(u.getScheme())) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW,u)); }
                    catch (ActivityNotFoundException ignored) { message("未找到浏览器"); }
                }
                return true;
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                Uri uri = r.getUrl();
                String path = uri.getPath();
                if (uri.toString().startsWith(ORIGIN + "/") && path != null && !path.contains("..") &&
                    !path.contains("\\") && "GET".equals(r.getMethod())) {
                    try {
                        String ext = path.substring(path.lastIndexOf('.')+1);
                        String mime = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
                        if (ext.equals("js") || ext.equals("mjs")) mime="text/javascript";
                        if (ext.equals("json")) mime="application/json";
                        if (ext.equals("css")) mime="text/css";
                        if (ext.equals("html")) mime="text/html";
                        if (ext.equals("svg")) mime="image/svg+xml";
                        if (mime == null) mime="application/octet-stream";
                        Map<String,String> headers = new HashMap<>();
                        headers.put("Content-Security-Policy","default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self' data:; connect-src 'self' blob: data:; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'");
                        return new WebResourceResponse(mime, mime.startsWith("image/")?null:"UTF-8", 200, "OK", headers,
                            getAssets().open("www"+path));
                    } catch (IOException ignored) {}
                }
                return new WebResourceResponse("text/plain","UTF-8",404,"Not Found",null,new ByteArrayInputStream(new byte[0]));
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams params) {
                if (picker != null) picker.onReceiveValue(null);
                picker=cb;
                if (params.isCaptureEnabled()) {
                    try {
                        capture=CaptureProvider.create(MainActivity.this);
                        Intent take=new Intent(android.provider.MediaStore.ACTION_IMAGE_CAPTURE)
                            .putExtra(android.provider.MediaStore.EXTRA_OUTPUT,capture).addFlags(CAMERA_GRANT);
                        take.setClipData(ClipData.newRawUri("camera", capture));
                        startActivityForResult(take,4);
                        return true;
                    } catch (IOException | ActivityNotFoundException | SecurityException e) {
                        if (capture!=null) { CaptureProvider.file(MainActivity.this,capture).delete(); capture=null; }
                        message("无法启动相机，请从相册选择照片");
                    }
                }
                Intent i=new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("image/*");
                i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.getMode()==FileChooserParams.MODE_OPEN_MULTIPLE);
                try { startActivityForResult(i,1); }
                catch (ActivityNotFoundException e) { cb.onReceiveValue(null); picker=null; message("无法打开相册"); }
                return true;
            }
            @Override public boolean onJsPrompt(WebView v,String url,String msg,String value,JsPromptResult result) {
                if (!INDEX.equals(url.split("#",2)[0]) || !msg.startsWith("fxc:")) return false;
                if (msg.equals("fxc:map")) {
                    if (value == null || value.length()>8192) { result.cancel(); return true; }
                    startActivityForResult(new Intent(MainActivity.this, MapActivity.class).putExtra("input",value),3);
                }
                result.confirm("ok");
                if (msg.equals("fxc:print")) {
                    v.post(()->{
                        if (isFinishing() || isDestroyed()) return;
                        android.print.PrintManager pm=getSystemService(android.print.PrintManager.class);
                        if (pm==null) { message("此设备不支持打印"); return; }
                        pm.print("房小查看房报告",v.createPrintDocumentAdapter("房小查看房报告"),null);
                    });
                }

                if (msg.equals("fxc:save") && value!=null && value.length()<32000000) {
                    export=value;
                    try { startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                      .setType("application/json").putExtra(Intent.EXTRA_TITLE,"房小查报告.json"),2); }
                    catch (ActivityNotFoundException e) { export=null; message("无法打开文件选择器"); }
                }
                if (msg.matches("fxc:post:(assistant|photo-observations):[0-9]{1,8}")) {
                    String[] parts=msg.split(":");
                    int id=Integer.parseInt(parts[3]);
                    if (value==null || value.length()>12582912) reply(id,413,"{}");
                    else pool.execute(()->post(id,value,parts[2]));
                } else if (msg.matches("fxc:abort:[0-9]{1,8}")) {
                    HttpsURLConnection c=active.remove(Integer.parseInt(msg.substring(10)));
                    if(c!=null) pool.execute(c::disconnect);
                }
                return true;
            }
        });
        if (Build.VERSION.SDK_INT>=33) getOnBackInvokedDispatcher().registerOnBackInvokedCallback(0,this::navigateBack);
        web.loadUrl(INDEX);
    }

    // Scoped to the signing certificate, Android user and device. Never send the raw Android ID.
    private String clientId() throws Exception {
        String id=Settings.Secure.getString(getContentResolver(),Settings.Secure.ANDROID_ID);
        if (id==null || id.isEmpty()) throw new IOException("Device ID unavailable");
        long day=(System.currentTimeMillis()+28800000L)/86400000L;
        byte[] digest=MessageDigest.getInstance("SHA-256").digest(
            (getPackageName()+"|"+day+"|"+id).getBytes(StandardCharsets.UTF_8));
        StringBuilder out=new StringBuilder(64);
        for(byte n:digest) out.append(String.format(Locale.ROOT,"%02x",n&255));
        return out.toString();
    }
    private void post(int id,String body,String route) {
        HttpsURLConnection c=null;
        try {
            c=(HttpsURLConnection)new URL(SERVICE+route).openConnection();
            active.put(id,c);
            c.setInstanceFollowRedirects(false);
            c.setUseCaches(false);
            c.setConnectTimeout(15000); c.setReadTimeout(route.equals("assistant")?24000:110000);
            c.setRequestMethod("POST"); c.setDoOutput(true);
            c.setRequestProperty("X-FXC-Client",clientId());
            c.setRequestProperty("X-FXC-App","android/1.1.2");
            c.setRequestProperty("Content-Type","application/json");
            byte[] data=body.getBytes(StandardCharsets.UTF_8);
            c.setFixedLengthStreamingMode(data.length);
            try (OutputStream out=c.getOutputStream()){ out.write(data); }
            int status=c.getResponseCode();
            String type=c.getContentType();
            if (type == null || !"application/json".equalsIgnoreCase(type.split(";", 2)[0].trim())) {
                // Keep meaningful HTTP failures even when a gateway sent an HTML error page.
                if (status >= 400 && status < 600 && status != 502) reply(id,status,"{}");
                else reply(id,502,"{\"code\":\"ANDROID_NON_JSON\"}");
                return;
            }
            try (InputStream in=status>=400?c.getErrorStream():c.getInputStream();
                    ByteArrayOutputStream bytes=new ByteArrayOutputStream()) {
                if(in==null) { reply(id,status,"{}"); return; }
                byte[] block=new byte[8192]; int n;
                while ((n=in.read(block))!=-1) {
                    if (bytes.size()+n>1000000) throw new IOException();
                    bytes.write(block,0,n);
                }
                reply(id,status,bytes.toString("UTF-8"));
            }
        } catch(java.net.SocketTimeoutException e) { reply(id,504,"{}"); }
        catch(Exception e) { reply(id,502,"{\"code\":\"ANDROID_CONNECTION_FAILED\"}"); }
        finally { active.remove(id); if(c!=null)c.disconnect(); }
    }
    private void reply(int id,int status,String text) {
        runOnUiThread(()->{
            if (!isDestroyed() && !isFinishing()) web.evaluateJavascript("window.fxcReply?.("+id+","+status+","+JSONObject.quote(text)+")",null);
        });
    }
    @Override protected void onActivityResult(int request,int result,Intent data) {
        super.onActivityResult(request,result,data);
        if (request==4 && capture!=null) {
            Uri current=capture;
            capture=null;
            revokeUriPermission(current,CAMERA_GRANT);
            File f=CaptureProvider.file(this,current);
            boolean ok=result==RESULT_OK && f.length()>0 && picker!=null;
            if (ok) captures.add(current);
            else { f.delete(); if (result==RESULT_OK) message("未获取到照片，请重拍或从相册选择"); }
            if (picker!=null) { picker.onReceiveValue(ok?new Uri[]{current}:null); picker=null; }
        } else if (request==3) {
            String raw = result==RESULT_OK && data!=null ? data.getStringExtra("result") : null;
            if (raw==null) raw="{\"cancel\":true}";
            web.evaluateJavascript("window.fxcMapResult?.("+JSONObject.quote(raw)+")",null);
        } else if (request==1 && picker!=null) {
            ArrayList<Uri> files=new ArrayList<>();
            if (result==RESULT_OK && data!=null) {
                ClipData clip=data.getClipData();
                if (clip!=null) {
                    for(int j=0;j<clip.getItemCount() && j<6;j++) files.add(clip.getItemAt(j).getUri());
                } else files.add(data.getData());
            }
            files.removeIf(u->u==null || !"content".equals(u.getScheme()) || CaptureProvider.AUTHORITY.equals(u.getAuthority()));
            picker.onReceiveValue(files.isEmpty()?null:files.toArray(new Uri[0])); picker=null;
        } else if(request==2 && export!=null) {
            String report=export; export=null;
            if(result==RESULT_OK && data!=null && data.getData()!=null) {
                Uri target=data.getData();
                pool.execute(()->{
                    try(OutputStream out=getContentResolver().openOutputStream(target,"wt")) {
                        out.write(report.getBytes(StandardCharsets.UTF_8));
                        runOnUiThread(()->message("报告已保存"));
                    } catch(Exception e){runOnUiThread(()->message("保存失败"));}
                });
            }
        }
    }
    private void navigateBack() {
        web.evaluateJavascript("window.fxcBack?.()",ok->{ if(!"true".equals(ok)) finish(); });
    }
    @Override public void onBackPressed() { navigateBack(); }
    @Override protected void onDestroy() {
        export=null; pool.shutdownNow();
        if(picker!=null)picker.onReceiveValue(null);
        for (Uri u:captures) CaptureProvider.file(this,u).delete();
        web.destroy(); super.onDestroy();
    }
}
