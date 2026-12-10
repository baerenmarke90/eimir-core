package de.eimir.app;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.play.core.review.ReviewManager;
import com.google.android.play.core.review.ReviewManagerFactory;

/**
 * Opens Google Play's own in-app rating card (#67). It serves the
 * `InAppReview` interface of `@capacitor-community/in-app-review`, whose iOS
 * module the app uses; that package's Android module is excluded in
 * `capacitor.config.ts` because its build script does not support the
 * project's Android Gradle Plugin.
 *
 * The Web client decides when to ask. Play decides whether the card appears
 * and never reports whether the person rated, so every outcome resolves.
 */
@CapacitorPlugin(name = "InAppReview")
public class StoreReviewPlugin extends Plugin {

    @PluginMethod
    public void requestReview(PluginCall call) {
        ReviewManager manager = ReviewManagerFactory.create(getContext());
        manager.requestReviewFlow().addOnCompleteListener(request -> {
            if (!request.isSuccessful() || getActivity() == null) {
                call.resolve();
                return;
            }
            manager.launchReviewFlow(getActivity(), request.getResult())
                .addOnCompleteListener(flow -> call.resolve());
        });
    }
}
