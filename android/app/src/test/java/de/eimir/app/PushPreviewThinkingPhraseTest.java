package de.eimir.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotEquals;

import java.util.HashSet;
import java.util.Set;
import org.junit.Test;

/** A "Thinking of you" names its curated words only for a code the app knows (#43). */
public class PushPreviewThinkingPhraseTest {
    @Test public void everyShippedCodeHasItsOwnWords() {
        Set<Integer> resources = new HashSet<>();
        for (String code : new String[] {"MISS_YOU", "GRATEFUL", "PROUD", "LOOKING_FORWARD", "HUG"}) {
            int resource = PushPreview.thinkingPhraseResource(code);
            assertNotEquals(code, 0, resource);
            resources.add(resource);
        }
        assertEquals(5, resources.size());
    }

    @Test public void anUnknownOrMissingCodeKeepsTheGenericNotice() {
        for (String code : new String[] {"", "I_LOVE_YOU", "miss_you", "Ich vermisse dich."}) {
            assertEquals(code, 0, PushPreview.thinkingPhraseResource(code));
        }
    }
}
