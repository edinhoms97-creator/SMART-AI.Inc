package com.wasasender.mobile;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.webkit.MimeTypeMap;
import androidx.annotation.RequiresApi;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.util.Locale;

/** Grava backup, CSV e .wasmsg: a WebView do Android ignora downloads feitos pela página. Não exige permissão. */
@CapacitorPlugin(name = "WasFiles")
public class WasFilesPlugin extends Plugin {

    private static final String FOLDER = Environment.DIRECTORY_DOWNLOADS + "/Was a Sender";

    @PluginMethod
    public void save(PluginCall call) {
        String data = call.getString("data");
        String name = call.getString("name");
        if (data == null || name == null || name.contains("/")) {
            call.reject("Arquivo inválido");
            return;
        }
        try {
            byte[] bytes = Base64.decode(data, Base64.DEFAULT);
            String path = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q ? saveToDownloads(name, bytes) : saveToAppFolder(name, bytes);
            JSObject result = new JSObject();
            result.put("path", path);
            call.resolve(result);
        } catch (IOException | RuntimeException e) {
            call.reject("O Android recusou o arquivo: " + e.getMessage());
        }
    }

    @RequiresApi(Build.VERSION_CODES.Q)
    private String saveToDownloads(String name, byte[] bytes) throws IOException {
        String extension = name.substring(name.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT);
        String type = MimeTypeMap.getSingleton().getMimeTypeFromExtension(extension);
        ContentValues values = new ContentValues();
        values.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
        // o Android acrescenta outra extensão quando o tipo não combina com o nome
        values.put(MediaStore.MediaColumns.MIME_TYPE, type != null ? type : "application/octet-stream");
        values.put(MediaStore.MediaColumns.RELATIVE_PATH, FOLDER);
        ContentResolver resolver = getContext().getContentResolver();
        Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
        if (uri == null) throw new IOException("sem acesso à pasta Downloads");
        try (OutputStream out = resolver.openOutputStream(uri)) {
            if (out == null) throw new IOException("não foi possível abrir o arquivo");
            out.write(bytes);
        } catch (IOException | RuntimeException e) {
            resolver.delete(uri, null, null);
            throw e;
        }
        return FOLDER + "/" + name;
    }

    /** Até o Android 9, Downloads exige permissão de armazenamento; a pasta do próprio app não. */
    private String saveToAppFolder(String name, byte[] bytes) throws IOException {
        File file = new File(getContext().getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), name);
        try (OutputStream out = new FileOutputStream(file)) {
            out.write(bytes);
        }
        return file.getAbsolutePath();
    }
}
