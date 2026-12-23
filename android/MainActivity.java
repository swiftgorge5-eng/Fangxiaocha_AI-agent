package com.swiftgorge.fangxiaocha;

import android.app.*;
import android.content.*;
import android.graphics.Color;
import android.net.Uri;
import android.os.*;
import android.text.InputType;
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
    private String key = "", export;
    private ValueCallback<Uri[]> picker;
    private final ExecutorService pool = Executors.newFixedThreadPool(3);

    private void message(String s) { Toast.makeText(this, s, Toast.LENGTH_LONG).show(); }
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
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
                Intent i=new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("image/*");
                i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.getMode()==FileChooserParams.MODE_OPEN_MULTIPLE);
                try { startActivityForResult(i,1); }
                catch (ActivityNotFoundException e) { cb.onReceiveValue(null); picker=null; message("无法打开相册"); }
                return true;
            }
            @Override public boolean onJsPrompt(WebView v,String url,String msg,String value,JsPromptResult result) {
                if (!INDEX.equals(url.split("#",2)[0]) || !msg.startsWith("fxc:")) return false;
                result.confirm("ok");
                if (msg.equals("fxc:settings")) configure(null);
                if (msg.equals("fxc:save") && value!=null && value.length()<32000000) {
                    export=value;
                    try { startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                      .setType("application/json").putExtra(Intent.EXTRA_TITLE,"房小查报告.json"),2); }
                    catch (ActivityNotFoundException e) { export=null; message("无法打开文件选择器"); }
                }
                if (msg.matches("fxc:post:[0-9]{1,8}")) {
                    int id=Integer.parseInt(msg.substring(9));
                    if (value==null || value.length()>16777216) reply(id,413,"{}");
                    else if (key.isEmpty()) { reply(id,401,"{}"); configure("设置后请重新提交。"); }
                    else {
                        final String token=key;
                        pool.execute(()->post(id,value,token));
                    }
                }
                return true;
            }
        });
        if (Build.VERSION.SDK_INT>=33) getOnBackInvokedDispatcher().registerOnBackInvokedCallback(0,this::navigateBack);
        web.loadUrl(INDEX);
    }

    private void configure(String extra) {
        EditText field=new EditText(this);
        field.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        field.setSingleLine(true);
        field.setHint(key.isEmpty()?"DeepSeek API Key":"已设置，可输入新密钥");
        field.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        AlertDialog dialog=new AlertDialog.Builder(this).setTitle("连接 DeepSeek")
            .setMessage("仅在本次运行期间保留密钥。在线分析会将所选照片或对话内容发送至 DeepSeek，可能产生费用。离线查询和样例无需密钥。"+(extra==null?"":extra))
            .setView(field).setPositiveButton("使用",(d,w)->{
                String k=field.getText().toString().trim();
                if (k.matches("[!-~]{8,256}")) { key=k; message("已设置，本次运行有效"); }
                else message("密钥格式无效");
            }).setNegativeButton("取消",null).setNeutralButton("清除",(d,w)->{key="";message("已清除");}).create();
        dialog.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        dialog.show();
    }
    private void post(int id,String body,String token) {
        HttpsURLConnection c=null;
        try {
            c=(HttpsURLConnection)new URL("https://api.deepseek.com/chat/completions").openConnection();
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(15000); c.setReadTimeout(115000);
            c.setRequestMethod("POST"); c.setDoOutput(true);
            c.setRequestProperty("Authorization","Bearer "+token);
            c.setRequestProperty("Content-Type","application/json");
            byte[] data=body.getBytes(StandardCharsets.UTF_8);
            c.setFixedLengthStreamingMode(data.length);
            try (OutputStream out=c.getOutputStream()){ out.write(data); }
            int status=c.getResponseCode();
            if (status!=200) { reply(id,status,"{}"); return; }
            try (InputStream in=c.getInputStream(); ByteArrayOutputStream bytes=new ByteArrayOutputStream()) {
                byte[] block=new byte[8192]; int n;
                while ((n=in.read(block))!=-1) {
                    if (bytes.size()+n>1000000) throw new IOException();
                    bytes.write(block,0,n);
                }
                reply(id,200,bytes.toString("UTF-8").replace(token,"[redacted]"));
            }
        } catch(Exception e) { reply(id,502,"{}"); }
        finally { if(c!=null)c.disconnect(); }
    }
    private void reply(int id,int status,String text) {
        runOnUiThread(()->{
            if (!isDestroyed() && !isFinishing()) web.evaluateJavascript("window.fxcReply?.("+id+","+status+","+JSONObject.quote(text)+")",null);
        });
    }
    @Override protected void onActivityResult(int request,int result,Intent data) {
        super.onActivityResult(request,result,data);
        if (request==1 && picker!=null) {
            ArrayList<Uri> files=new ArrayList<>();
            if (result==RESULT_OK && data!=null) {
                ClipData clip=data.getClipData();
                if (clip!=null) {
                    for(int j=0;j<clip.getItemCount() && j<6;j++) files.add(clip.getItemAt(j).getUri());
                } else files.add(data.getData());
            }
            files.removeIf(u->u==null || !"content".equals(u.getScheme()));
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
        key=""; export=null; pool.shutdownNow();
        if(picker!=null)picker.onReceiveValue(null);
        web.destroy(); super.onDestroy();
    }
}
