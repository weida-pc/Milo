import android.media.MediaMetadata;
import android.media.session.PlaybackState;
import android.os.Looper;
import android.os.SystemClock;
import org.json.JSONObject;

/** Read the current Stremio video. A cold start may also restore its bookmark. */
public final class ShowPosition {
  public static void main(String[] args) throws Exception {
    try { read(args); } catch(Exception unavailable) {
      System.err.println(unavailable.toString());
      System.exit(1);
    }
  }
  private static void read(String[] args) throws Exception {
    Looper.prepareMainLooper();
    android.os.IBinder binder=(android.os.IBinder)Class.forName("android.os.ServiceManager").getMethod("getService",String.class).invoke(null,"media_session");
    Class<?> manager=Class.forName("android.media.session.ISessionManager");
    Object service=Class.forName("android.media.session.ISessionManager$Stub").getMethod("asInterface",android.os.IBinder.class).invoke(null,binder);
    java.util.List<?> tokens=(java.util.List<?>)manager.getMethod("getSessions",android.content.ComponentName.class,int.class).invoke(service,null,0);
    Class<?> controller=Class.forName("android.media.session.ISessionController");
    for(Object token:tokens){
      java.lang.reflect.Method getter=token.getClass().getDeclaredMethod("getBinder"); getter.setAccessible(true); Object player=getter.invoke(token);
      if(!"com.stremio.one".equals(controller.getMethod("getPackageName").invoke(player)))continue;
      MediaMetadata meta=(MediaMetadata)controller.getMethod("getMetadata").invoke(player);
      PlaybackState state=(PlaybackState)controller.getMethod("getPlaybackState").invoke(player);
      if(meta==null||state==null||meta.getDescription().getTitle()==null)continue;
      String title=String.valueOf(meta.getDescription().getTitle());
      String episode=meta.getDescription().getSubtitle()==null?"":meta.getDescription().getSubtitle().toString();
      long duration=meta.getLong(MediaMetadata.METADATA_KEY_DURATION);
      long pos=state.getPosition();
      if(state.getState()==PlaybackState.STATE_PLAYING && state.getLastPositionUpdateTime()>0)
        pos+=Math.max(0,Math.round((SystemClock.elapsedRealtime()-state.getLastPositionUpdateTime())*state.getPlaybackSpeed()));
      if(args.length==4 && "restore".equals(args[0])){
        String expectedTitle=new String(android.util.Base64.decode(args[1],android.util.Base64.URL_SAFE),"UTF-8");
        String expected="-".equals(args[2])?"":new String(android.util.Base64.decode(args[2],android.util.Base64.URL_SAFE),"UTF-8");
        long target=Long.parseLong(args[3]);
        // Guard against stale data if the player switched shows since the last sample.
        if(expectedTitle.equals(title) && expected.equals(episode) &&
           state.getState()==PlaybackState.STATE_PLAYING && (state.getActions()&PlaybackState.ACTION_SEEK_TO)!=0 &&
           pos>=0 && pos<30000 && target>pos+15000 && target<duration*0.97)
          controller.getMethod("seekTo",String.class,long.class).invoke(player,"com.android.shell",target);
      }
      System.out.println(new JSONObject().put("title",title).put("episode",episode)
        .put("duration",duration).put("position",pos).put("state",state.getState()));
      return;
    }
    System.out.println("{}");
  }
}
