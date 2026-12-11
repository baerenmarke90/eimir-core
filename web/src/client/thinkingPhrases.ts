import type { TFunction } from 'i18next';
import { ThinkingOfYouPhrase } from '../api/generated/models/ThinkingOfYouPhrase';

/**
 * The curated words a "Thinking of you" may carry (#43), in the order the
 * sheet offers them. The server accepts only these codes; every client shows
 * its own localized words, so no free text ever travels.
 */
export const THINKING_PHRASES: readonly ThinkingOfYouPhrase[] =
  Object.values(ThinkingOfYouPhrase);

export function isThinkingPhrase(value: unknown): value is ThinkingOfYouPhrase {
  return (THINKING_PHRASES as readonly unknown[]).includes(value);
}

/** The localized words of a phrase code; null for a missing or unknown code. */
export function thinkingPhraseText(
  phrase: ThinkingOfYouPhrase | null | undefined,
  t: TFunction,
): string | null {
  return isThinkingPhrase(phrase) ? t(`thinkingPhrases.${phrase}`) : null;
}
