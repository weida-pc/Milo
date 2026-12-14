package local.milo.host;

import android.content.*;
import android.database.Cursor;
import android.net.Uri;
import android.os.Binder;
import android.os.Bundle;
import android.util.Base64;
import org.json.*;
import java.io.*;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.*;

/** Only the locally authorized Android debug shell may provision this app. */
public final class SetupProvider extends ContentProvider {
  public boolean onCreate(){return true;}
  private String read(File f) throws IOException {
    return RuntimeSetup.read(new FileInputStream(f));
  }
  private String tail(Context c,String... args) throws Exception {
    ArrayList<String> cmd=new ArrayList<>();
    cmd.add("--socket="+new File(c.getFilesDir(),"tailscale/socket"));
    cmd.addAll(Arrays.asList(args));
    return RuntimeSetup.run(c,"tailscale",cmd);
  }
  private String local(Context c,String route,String code) throws Exception {
    URL url=new URL("http://127.0.0.1:18751/"+route);
    HttpURLConnection http=(HttpURLConnection)url.openConnection();
    http.setConnectTimeout(3000);
    http.setReadTimeout(5000);
    http.setInstanceFollowRedirects(false);
    try {
      if(code!=null) {
        if("pair".equals(route)&&!code.matches("[0-9]{6}"))throw new IllegalArgumentException();
        http.setRequestMethod("POST");
        http.setRequestProperty("Content-Type","application/json");
        http.setRequestProperty("Authorization","Bearer "+read(new File(RuntimeSetup.state(c),"api-token.txt")).trim());
        http.setDoOutput(true);
        try(OutputStream out=http.getOutputStream()){
          out.write(new JSONObject().put("pair".equals(route)?"code":"streamManifestUrl",code).toString().getBytes("UTF-8"));
        }
      }
      return RuntimeSetup.read(http.getInputStream());
    } finally {http.disconnect();}
  }
  public Bundle call(String method,String arg,Bundle extras) {
    if(Binder.getCallingUid()!=2000)throw new SecurityException("Authorized ADB shell required");
    Bundle result=new Bundle();
    try {
      Context c=getContext();
      RuntimeSetup.install(c);
      File file=new File(RuntimeSetup.backend(c),"config.local.json");
      String value;
      switch(method) {
        case "configured":
          value=file.exists()?"yes":"no";
          break;
        case "configure":
          if(file.exists())throw new IllegalStateException();
          JSONObject config=new JSONObject(new String(Base64.decode(arg,Base64.NO_WRAP),"UTF-8"));
          File temp=new File(file.getParentFile(),"setup.tmp");
          try(FileOutputStream out=new FileOutputStream(temp)){
            out.write(config.toString().getBytes("UTF-8"));
          }
          if(!temp.renameTo(file))throw new IOException();
          value="configured";
          break;
        case "health": value=local(c,"health",null);break;
        case "pair": value=local(c,"pair",arg);break;
        case "source": value=local(c,"source",new String(Base64.decode(arg,Base64.NO_WRAP),"UTF-8"));break;
        case "adb":
          RuntimeSetup.run(c,"adb",Arrays.asList("connect","127.0.0.1:5555"));
          // Exercise the local shell from the app, independently of the setup computer.
          String sdk=RuntimeSetup.run(c,"adb",Arrays.asList("-s","127.0.0.1:5555",
              "shell","getprop","ro.build.version.sdk")).trim();
          value=String.valueOf(android.os.Build.VERSION.SDK_INT).equals(sdk)?"device":"unavailable";
          break;
        case "login":
          value=tail(c,"up","--hostname=milo-tv","--accept-dns=false","--timeout=6s");
          break;
        case "network":
          JSONObject status=new JSONObject(tail(c,"status","--json"));
          JSONObject self=status.optJSONObject("Self");
          value=new JSONObject().put("running","Running".equals(status.optString("BackendState")))
            .put("dns",self==null?"":self.optString("DNSName")).toString();
          break;
        case "funnel":
          value=tail(c,"funnel","--bg","--https=443","http://127.0.0.1:18752");
          break;
        case "close":
          value=tail(c,"funnel","--https=443","http://127.0.0.1:18752","off");
          break;
        case "matter":
          File setup=new File(RuntimeSetup.state(c),"matter-tv/setup.json");
          value=setup.exists()?new JSONObject(read(setup)).getString("manualPairingCode"):"unavailable";
          break;
        default: throw new IllegalArgumentException();
      }
      result.putString("data",Base64.encodeToString(value.getBytes("UTF-8"),Base64.NO_WRAP));
    }catch(Exception e){result.putString("error",e.getClass().getSimpleName());}
    return result;
  }
  public Cursor query(Uri u,String[] p,String s,String[] a,String o){return null;}
  public String getType(Uri u){return null;}
  public Uri insert(Uri u,ContentValues v){throw new UnsupportedOperationException();}
  public int delete(Uri u,String s,String[] a){throw new UnsupportedOperationException();}
  public int update(Uri u,ContentValues v,String s,String[] a){throw new UnsupportedOperationException();}
}
