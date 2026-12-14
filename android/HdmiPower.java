import android.os.Binder;
import android.os.IBinder;
import android.os.Parcel;
import android.os.RemoteException;
import java.lang.reflect.Method;
import java.lang.reflect.Proxy;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/** Runs as the ADB shell user; no root, APK, or permanent Android service. */
public final class HdmiPower {
  private static final String CALLBACK = "android.hardware.hdmi.IHdmiControlCallback";
  private static Class<?> service;
  private static Object remote;
  private static final class Reply extends Binder {
    final CountDownLatch ready = new CountDownLatch(1);
    volatile int value = -1;
    @Override protected boolean onTransact(int code, Parcel data, Parcel reply, int flags) throws RemoteException {
      if (code == IBinder.INTERFACE_TRANSACTION) { reply.writeString(CALLBACK); return true; }
      if (code == IBinder.FIRST_CALL_TRANSACTION) {
        data.enforceInterface(CALLBACK); value = data.readInt(); ready.countDown();
        if (reply != null) reply.writeNoException();
        return true;
      }
      return super.onTransact(code, data, reply, flags);
    }
  }
  private static int call(String name, long timeout) throws Exception {
    final Reply receiver = new Reply();
    Class<?> callback = Class.forName(CALLBACK);
    Object proxy = Proxy.newProxyInstance(callback.getClassLoader(), new Class<?>[]{callback}, (p,m,a) -> {
      if (m.getName().equals("asBinder")) return receiver;
      if (m.getName().equals("toString")) return "HdmiPowerCallback";
      throw new UnsupportedOperationException(m.getName());
    });
    service.getMethod(name, callback).invoke(remote, proxy);
    if (!receiver.ready.await(timeout, TimeUnit.MILLISECONDS)) throw new Exception(name + " callback timed out");
    return receiver.value;
  }
  public static void main(String[] args) throws Exception {
    IBinder binder = (IBinder)Class.forName("android.os.ServiceManager").getMethod("getService",String.class).invoke(null,"hdmi_control");
    service = Class.forName("android.hardware.hdmi.IHdmiControlService");
    remote = Class.forName("android.hardware.hdmi.IHdmiControlService$Stub").getMethod("asInterface",IBinder.class).invoke(null,binder);
    String action = args.length == 0 ? "status" : args[0];
    if (action.equals("inspect")) {
      for (Method m : service.getMethods()) if (m.getName().matches(".*(DisplayStatus|TouchPlay|Standby|Power|DeviceList).*")) System.out.println(m);
    } else if (action.equals("status")) {
      int status = call("queryDisplayStatus", 6500);
      System.out.println("{\"tvPowerStatus\":" + status + "}");
    } else if (action.equals("on")) {
      int result = call("oneTouchPlay", 12000);
      System.out.println("{\"oneTouchPlayResult\":" + result + "}");
    } else if (action.equals("off")) {
      service.getMethod("sendStandby",int.class,int.class).invoke(remote,4,0);
      System.out.println("{\"standbySent\":true}");
    } else throw new IllegalArgumentException("Expected status, on, off, or inspect");
  }
}
