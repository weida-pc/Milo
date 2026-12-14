package local.milo.host;
import android.app.*;
import android.content.*;
import android.os.*;
import java.io.*;
import java.util.*;
import java.lang.Process;
import java.util.concurrent.ConcurrentHashMap;

public final class HostService extends Service {
  private volatile boolean running;
  private final Map<String,Process> children=new ConcurrentHashMap<>();
  private PowerManager.WakeLock wake;
  @Override public void onCreate() {
    super.onCreate();NotificationManager nm=getSystemService(NotificationManager.class);
    NotificationChannel channel=new NotificationChannel("controller","Milo",NotificationManager.IMPORTANCE_MIN);channel.setSound(null,null);nm.createNotificationChannel(channel);
    startForeground(1,new Notification.Builder(this,"controller").setSmallIcon(android.R.drawable.ic_media_play).setContentTitle("Milo controller").setContentText("Voice control runs on this Android TV").setOngoing(true).build());
    wake=getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK,"Milo:Controller");wake.acquire();
  }
  @Override public int onStartCommand(Intent intent,int flags,int startId) {
    if(!running){running=true;new Thread(this::supervise,"MiloSupervisor").start();}return START_STICKY;
  }
  private void ensure(String name,List<String> args) throws Exception {
    Process existing=children.get(name);if(existing!=null&&existing.isAlive())return;
    File log=new File(getFilesDir(),name+".log");
    if(log.length()>1024*1024){File old=new File(getFilesDir(),name+".previous.log");old.delete();log.renameTo(old);}
    children.put(name,RuntimeSetup.process(this,name,args).redirectOutput(ProcessBuilder.Redirect.appendTo(log)).start());
  }
  private void supervise() {
    while(running) {
      try {
        RuntimeSetup.install(this);
        if(new File(RuntimeSetup.backend(this),"config.local.json").isFile()) {
          ensure("node",Arrays.asList("--max-old-space-size=96",new File(RuntimeSetup.backend(this),"server.mjs").getPath()));
        }
        ensure("tailscaled",Arrays.asList("--tun=userspace-networking","--state="+new File(getFilesDir(),"tailscale/state.json"),"--socket="+new File(getFilesDir(),"tailscale/socket")));
      }catch(Exception e){android.util.Log.e("MiloHost","Service startup failed: "+e.getClass().getSimpleName());}
      try{Thread.sleep(5000);}catch(InterruptedException ignored){}
    }
  }
  @Override public void onDestroy(){running=false;for(Process p:children.values())p.destroy();if(wake!=null&&wake.isHeld())wake.release();super.onDestroy();}
  @Override public IBinder onBind(Intent intent){return null;}
}
