package com.timeless.app;

import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;

/**
 * Geri tuşu burada karşılanır. Capacitor'ın kendi dinleyicisi, sayfa hazır
 * değilse tuşu yutuyor ve uygulamadan çıkılamıyordu. Sayfa "kapatacak panelim
 * vardı" (true) demedikçe uygulama kapanır.
 */
public class MainActivity extends BridgeActivity {

    /** Sayfa bu sürede yanıt vermezse takılmış sayılır. */
    private static final long ANSWER_MS = 1500;

    private boolean waiting = false;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(ExitPlugin.class);
        super.onCreate(savedInstanceState);

        // En son eklenen geri işlevi önce çalışır; Capacitor'ınkinin önüne geçer
        getOnBackPressedDispatcher()
            .addCallback(
                this,
                new OnBackPressedCallback(true) {
                    @Override
                    public void handleOnBackPressed() {
                        askPage();
                    }
                }
            );
    }

    private void askPage() {
        if (waiting) return;
        if (getBridge() == null || getBridge().getWebView() == null) {
            finishAndRemoveTask();
            return;
        }
        waiting = true;
        Handler handler = new Handler(Looper.getMainLooper());
        Runnable timeout = () -> {
            if (!waiting) return;
            waiting = false;
            finishAndRemoveTask();
        };
        handler.postDelayed(timeout, ANSWER_MS);
        getBridge()
            .getWebView()
            .evaluateJavascript("window.timelessBack ? window.timelessBack() : false", (answer) -> {
                if (!waiting) return;
                waiting = false;
                handler.removeCallbacks(timeout);
                if (!"true".equals(answer)) finishAndRemoveTask();
            });
    }
}
