package inc.smartai.assistente;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(GalleryPlugin.class);
        super.onCreate(savedInstanceState);
        // Mesma área de tela em todas as versões do Android; o CSS respeita a safe-area.
        // Depois do super: antes dele o tema sem ActionBar ainda não foi aplicado à janela.
        EdgeToEdge.enable(this);
    }
}
