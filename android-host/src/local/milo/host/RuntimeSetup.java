package local.milo.host;
import android.content.Context;
import android.system.Os;
import org.json.JSONObject;
import java.io.*;
import java.util.*;
import java.util.zip.*;

final class RuntimeSetup {
  private static boolean installed;
  static File backend(Context c){return new File(c.getFilesDir(),"backend");}
  static File state(Context c){return new File(backend(c),"state");}
  static String binary(Context c,String name){return c.getApplicationInfo().nativeLibraryDir+"/lib"+name+"_exec.so";}
  static String read(InputStream in) throws IOException {try(InputStream source=in;ByteArrayOutputStream out=new ByteArrayOutputStream()){copy(source,out);return new String(out.toByteArray(),"UTF-8");}}
  static void copy(InputStream in,OutputStream out) throws IOException {byte[] b=new byte[32768];int n;while((n=in.read(b))!=-1)out.write(b,0,n);}
  static synchronized void install(Context c) throws Exception {
    if(installed)return;
    File root=backend(c);root.mkdirs();state(c).mkdirs();
    String version=String.valueOf(c.getPackageManager().getPackageInfo(c.getPackageName(),0).lastUpdateTime);
    File stamp=new File(root,".installed");
    String old=stamp.isFile()?read(new FileInputStream(stamp)):"";
    if(!version.equals(old)) {
      try(ZipInputStream zip=new ZipInputStream(c.getAssets().open("backend.zip"))) {
        ZipEntry entry;
        while((entry=zip.getNextEntry())!=null) {
          File target=new File(root,entry.getName());
          if(!target.getCanonicalPath().startsWith(root.getCanonicalPath()+File.separator))throw new SecurityException("Invalid bundle path");
          if(entry.isDirectory()){target.mkdirs();continue;}target.getParentFile().mkdirs();
          try(FileOutputStream out=new FileOutputStream(target)){copy(zip,out);}
        }
      }
      try(FileOutputStream out=new FileOutputStream(stamp)){out.write(version.getBytes("UTF-8"));}
    }
    File lib=new File(c.getFilesDir(),"runtime-lib");lib.mkdirs();
    JSONObject map=new JSONObject(read(c.getAssets().open("libraries.json")));
    Iterator<String> names=map.keys();
    while(names.hasNext()) {
      String name=names.next();if(name.contains("/"))throw new SecurityException("Invalid library name");
      File link=new File(lib,name);String target=c.getApplicationInfo().nativeLibraryDir+"/"+map.getString(name);
      try {if(Os.readlink(link.getPath()).equals(target))continue;}catch(Exception ignored){}
      link.delete();Os.symlink(target,link.getPath());
    }
    try(InputStream in=c.getAssets().open("cert.pem");FileOutputStream out=new FileOutputStream(new File(c.getFilesDir(),"cert.pem"))){copy(in,out);}
    new File(c.getFilesDir(),"tailscale").mkdirs();new File(c.getFilesDir(),"adb-home").mkdirs();
    installed=true;
  }
  static ProcessBuilder process(Context c,String name,List<String> args) {
    ArrayList<String> command=new ArrayList<>();command.add(binary(c,name));command.addAll(args);
    ProcessBuilder builder=new ProcessBuilder(command).directory(backend(c)).redirectErrorStream(true);
    Map<String,String> env=builder.environment();
    env.put("LD_LIBRARY_PATH",new File(c.getFilesDir(),"runtime-lib").getPath()+":"+c.getApplicationInfo().nativeLibraryDir);
    env.put("ANDROID_USER_HOME",new File(c.getFilesDir(),"adb-home").getPath());
    env.put("HOME",new File(c.getFilesDir(),"adb-home").getPath());
    env.put("MILO_ADB",binary(c,"adb"));
    env.put("TMPDIR",c.getCacheDir().getPath());env.put("NODE_EXTRA_CA_CERTS",new File(c.getFilesDir(),"cert.pem").getPath());
    env.put("SSL_CERT_FILE",new File(c.getFilesDir(),"cert.pem").getPath());env.put("GOMEMLIMIT","48MiB");env.put("GOGC","50");
    return builder;
  }
  static String run(Context c,String name,List<String> args) throws Exception {
    Process process=process(c,name,args).start();
    ByteArrayOutputStream output=new ByteArrayOutputStream();
    Thread reader=new Thread(()->{try{copy(process.getInputStream(),output);}catch(IOException ignored){}});reader.start();
    if(!process.waitFor(20,java.util.concurrent.TimeUnit.SECONDS)){process.destroy();if(output.size()==0)throw new IOException("Command timed out");}
    reader.join(1000);
    return new String(output.toByteArray(),"UTF-8");
  }
}
