package inc.smartai.assistente;

import android.Manifest;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.webkit.MimeTypeMap;
import androidx.annotation.RequiresApi;
import androidx.core.content.FileProvider;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.util.Locale;

/** Salva o que a IA gera: imagens em Imagens/Neura AI, visíveis na galeria, e arquivos em Downloads/Neura AI. */
@CapacitorPlugin(name = "Files", permissions = @Permission(alias = "storage", strings = { Manifest.permission.WRITE_EXTERNAL_STORAGE }))
public class FilesPlugin extends Plugin {

    @PluginMethod
    public void save(PluginCall call) {
        // a partir do Android 10 o app grava os próprios arquivos sem pedir permissão
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q && getPermissionState("storage") != PermissionState.GRANTED) {
            requestPermissionForAlias("storage", call, "afterPermission");
        } else {
            write(call);
        }
    }

    @PermissionCallback
    private void afterPermission(PluginCall call) {
        if (getPermissionState("storage") == PermissionState.GRANTED) write(call);
        else call.reject("Sem permissão para salvar no aparelho");
    }

    /** Põe um PNG na área de transferência; quem colar recebe acesso só a este arquivo. */
    @PluginMethod
    public void copyImage(PluginCall call) {
        String data = call.getString("data");
        if (data == null) {
            call.reject("Imagem ausente");
            return;
        }
        String text = call.getString("text", "");
        try {
            File dir = new File(getContext().getCacheDir(), "copiadas");
            if (!dir.exists() && !dir.mkdirs()) throw new IOException("não foi possível criar a pasta");
            File[] old = dir.listFiles();
            if (old != null) for (File f : old) f.delete();
            // nome novo a cada cópia: outros apps guardam em cache pelo endereço
            File file = new File(dir, "neura-ai-" + System.currentTimeMillis() + ".png");
            try (OutputStream out = new FileOutputStream(file)) {
                out.write(Base64.decode(data, Base64.DEFAULT));
            }
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", file);
            boolean comment = text != null && !text.isEmpty();
            String[] types = comment ? new String[] { "image/png", "text/plain" } : new String[] { "image/png" };
            ClipData clip = new ClipData("Neura AI", types, new ClipData.Item(comment ? text : null, null, uri));
            ((ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE)).setPrimaryClip(clip);
            call.resolve();
        } catch (IOException | RuntimeException e) {
            call.reject("Não foi possível copiar: " + e.getMessage());
        }
    }

    private void write(PluginCall call) {
        String data = call.getString("data");
        String name = call.getString("name");
        if (data == null || name == null) {
            call.reject("Arquivo ausente");
            return;
        }
        boolean gallery = Boolean.TRUE.equals(call.getBoolean("gallery", false));
        String folder = (gallery ? Environment.DIRECTORY_PICTURES : Environment.DIRECTORY_DOWNLOADS) + "/Neura AI";
        try {
            byte[] bytes = Base64.decode(data, Base64.DEFAULT);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) writeScoped(gallery, folder, name, mimeType(name), bytes);
            else writeLegacy(folder, name, bytes);
            call.resolve();
        } catch (IOException | RuntimeException e) {
            call.reject("Não foi possível salvar: " + e.getMessage());
        }
    }

    /** O Android acrescenta outra extensão ao nome quando o tipo não combina: por isso o tipo sai do próprio nome. */
    private static String mimeType(String name) {
        String extension = name.substring(name.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT);
        String type = MimeTypeMap.getSingleton().getMimeTypeFromExtension(extension);
        return type != null ? type : "application/octet-stream";
    }

    @RequiresApi(Build.VERSION_CODES.Q)
    private void writeScoped(boolean gallery, String folder, String name, String type, byte[] bytes) throws IOException {
        ContentValues values = new ContentValues();
        values.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
        values.put(MediaStore.MediaColumns.MIME_TYPE, type);
        values.put(MediaStore.MediaColumns.RELATIVE_PATH, folder);
        values.put(MediaStore.MediaColumns.IS_PENDING, 1);
        ContentResolver resolver = getContext().getContentResolver();
        Uri uri = resolver.insert(gallery ? MediaStore.Images.Media.EXTERNAL_CONTENT_URI : MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
        if (uri == null) throw new IOException("o Android recusou o arquivo");
        try {
            try (OutputStream out = resolver.openOutputStream(uri)) {
                if (out == null) throw new IOException("não foi possível abrir o arquivo");
                out.write(bytes);
            }
            values.clear();
            values.put(MediaStore.MediaColumns.IS_PENDING, 0);
            resolver.update(uri, values, null, null);
        } catch (IOException | RuntimeException e) {
            resolver.delete(uri, null, null);
            throw e;
        }
    }

    private void writeLegacy(String folder, String name, byte[] bytes) throws IOException {
        File dir = new File(Environment.getExternalStorageDirectory(), folder);
        if (!dir.exists() && !dir.mkdirs()) throw new IOException("não foi possível criar a pasta");
        int dot = name.lastIndexOf('.');
        String stem = dot > 0 ? name.substring(0, dot) : name;
        String extension = dot > 0 ? name.substring(dot) : "";
        File file = new File(dir, name);
        for (int i = 1; file.exists(); i++) file = new File(dir, stem + " (" + i + ")" + extension);
        try (OutputStream out = new FileOutputStream(file)) {
            out.write(bytes);
        }
        MediaScannerConnection.scanFile(getContext(), new String[] { file.getAbsolutePath() }, null, null);
    }
}
