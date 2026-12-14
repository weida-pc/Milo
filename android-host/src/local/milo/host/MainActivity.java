package local.milo.host;

import android.app.Activity;
import android.os.Bundle;
import android.content.Intent;
import android.view.Gravity;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.io.File;

public final class MainActivity extends Activity {
  private TextView status, hint;
  private final Runnable refresh = new Runnable() {
    public void run() {
      boolean configured = new File(RuntimeSetup.backend(MainActivity.this), "config.local.json").isFile();
      boolean paired = new File(RuntimeSetup.state(MainActivity.this), "owner.json").isFile();
      status.setText(paired ? "Echo account paired" : configured ? "Ready for account pairing" : "Finish setup on your computer");
      hint.setText(paired ? "Try “Alexa, ask Milo for status.”" : configured
          ? "Follow the setup wizard to connect Tailscale.\nThen say “Alexa, open Milo.”"
          : "Open Setup.cmd or run npm run setup.\nApprove the debugging requests on this TV.");
      status.postDelayed(this, 3000);
    }
  };
  private TextView line(LinearLayout layout, int size, int color, String value) {
    TextView text = new TextView(this);
    text.setTextSize(size);
    text.setTextColor(color);
    text.setText(value);
    text.setLineSpacing(0, 1.18f);
    text.setGravity(Gravity.CENTER);
    text.setPadding(12, 14, 12, 14);
    layout.addView(text);
    return text;
  }
  @Override public void onCreate(Bundle state) {
    super.onCreate(state);
    LinearLayout layout = new LinearLayout(this);
    layout.setBackgroundColor(0xff102238);
    layout.setOrientation(LinearLayout.VERTICAL);
    layout.setGravity(Gravity.CENTER);
    line(layout, 42, 0xff51e5b3, "Milo");
    status = line(layout, 24, 0xfff3f9ff, "");
    hint = line(layout, 17, 0xffc4d5ed, "");
    line(layout, 13, 0xff9bb1cf, "Press Home to leave this screen. Milo runs in the background.");
    setContentView(layout);
    startForegroundService(new Intent(this,HostService.class));
  }
  @Override protected void onResume(){super.onResume(); refresh.run();}
  @Override protected void onPause(){status.removeCallbacks(refresh);super.onPause();}
}
