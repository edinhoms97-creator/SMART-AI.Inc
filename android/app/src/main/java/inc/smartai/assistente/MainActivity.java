package inc.smartai.assistente;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Mesma área de tela em todas as versões do Android; o CSS respeita a safe-area.
        EdgeToEdge.enable(this);
        super.onCreate(savedInstanceState);
    }
}
