package local.milo.host;
import android.content.*;
public final class BootReceiver extends BroadcastReceiver {
  @Override public void onReceive(Context context,Intent intent){context.startForegroundService(new Intent(context,HostService.class));}
}
