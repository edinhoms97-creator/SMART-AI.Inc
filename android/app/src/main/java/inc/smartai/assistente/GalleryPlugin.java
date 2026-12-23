package inc.smartai.assistente;

import android.Manifest;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.File;
import java.io.IOException;
import java.io.OutputStream;

/** Salva uma imagem gerada em Imagens/Assistente IA, visível na galeria. */
@CapacitorPlugin(name = "Gallery", permissions = @Permission(alias = "storage", strings = { Manifest.permission.WRITE_EXTERNAL_STORAGE }))
public class GalleryPlugin extends Plugin {

    private static final String FOLDER = Environment.DIRECTORY_PICTURES + "/Assistente IA";

    @PluginMethod
    public void save(PluginCall call) {
        // a partir do Android 10 o app grava as próprias imagens sem pedir permissão
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q && getPermissionState("storage") != PermissionState.GRANTED) {
            requestPermissionForAlias("storage", call, "afterPermission");
        } else {
            write(call);
        }
    }

    @PermissionCallback
    private void afterPermission(PluginCall call) {
        if (getPermissionState("storage") == PermissionState.GRANTED) write(call);
        else call.reject("Sem permissão para salvar na galeria");
    }

    private void write(PluginCall call) {
        String data = call.getString("data");
        String name = call.getString("name");
        String type = call.getString("type", "image/png");
        if (data == null || name == null) {
            call.reject("Imagem ausente");
            return;
        }
        boolean scoped = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q;
        ContentValues values = new ContentValues();
        values.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
        values.put(MediaStore.MediaColumns.MIME_TYPE, type);
        if (scoped) {
            values.put(MediaStore.MediaColumns.RELATIVE_PATH, FOLDER);
            values.put(MediaStore.MediaColumns.IS_PENDING, 1);
        } else {
            File folder = new File(Environment.getExternalStorageDirectory(), FOLDER);
            if (!folder.exists() && !folder.mkdirs()) {
                call.reject("Não foi possível criar a pasta de imagens");
                return;
            }
            values.put(MediaStore.MediaColumns.DATA, new File(folder, name).getAbsolutePath());
        }

        ContentResolver resolver = getContext().getContentResolver();
        Uri uri = null;
        try {
            uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
            if (uri == null) throw new IOException("a galeria recusou o arquivo");
            try (OutputStream out = resolver.openOutputStream(uri)) {
                if (out == null) throw new IOException("não foi possível abrir o arquivo");
                out.write(Base64.decode(data, Base64.DEFAULT));
            }
            if (scoped) {
                values.clear();
                values.put(MediaStore.MediaColumns.IS_PENDING, 0);
                resolver.update(uri, values, null, null);
            }
            call.resolve();
        } catch (IOException | RuntimeException e) {
            if (uri != null) resolver.delete(uri, null, null);
            call.reject("Não foi possível salvar a imagem: " + e.getMessage());
        }
    }
}
