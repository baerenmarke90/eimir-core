import { useId } from 'react';
import type { MemoryWorldId } from '../api/generated/models/MemoryWorldId';
import { isIosApp } from '../client/config';
import { resolvedLocale, useTranslation } from '../i18n';
import { EimirIcon, type EimirIconName } from './EimirIcon';

/**
 * The ten Pro memory worlds in the order of the world choice. Story and Stapel
 * (`story`, `stack`) are Free. The catalogue names them through the existing
 * `memoryWorldSettings.worlds.*.name` keys instead of retyping them.
 */
export const PRO_MEMORY_WORLD_IDS = [
  'cloud',
  'mochi',
  'booth',
  'album',
  'stars',
  'post',
  'crate',
  'scratch',
  'jar',
  'fridge',
] as const satisfies readonly MemoryWorldId[];

const FEATURE_GROUPS = [
  {
    id: 'memories',
    icon: 'erinnerungen',
    features: ['memoryMap', 'recaps', 'passport', 'video'],
  },
  {
    id: 'timeTogether',
    icon: 'planen',
    features: ['dateIdeas', 'games', 'experiences'],
  },
  {
    id: 'everyday',
    icon: 'wir',
    features: ['quote', 'gestures', 'onceMessages', 'location'],
  },
  {
    id: 'style',
    icon: 'pen',
    features: [
      'wirDesigns',
      'wirReelStyles',
      'diaryBackgrounds',
      'appIcons',
      'personColours',
      'memoryWorlds',
    ],
  },
  {
    id: 'integrations',
    icon: 'photo-library',
    features: ['storage', 'photoSources', 'calendarSync'],
  },
] as const satisfies readonly {
  id: string;
  icon: EimirIconName;
  features: readonly string[];
}[];

/**
 * The iOS app cannot change its home-screen icon yet, so it does not offer
 * alternative icons as part of what Pro buys there (Guideline 2.3.1).
 */
function offeredHere(feature: string): boolean {
  return feature !== 'appIcons' || !isIosApp();
}

export function ProFeatureCatalogue() {
  const { t } = useTranslation();
  const titleId = useId();
  const worlds = new Intl.ListFormat(resolvedLocale(), {
    type: 'conjunction',
  }).format(
    PRO_MEMORY_WORLD_IDS.map((id) =>
      t(`memoryWorldSettings.worlds.${id}.name`),
    ),
  );

  return (
    <section className="pro-feature-catalogue" aria-labelledby={titleId}>
      <h2 id={titleId}>{t('proPaywall.catalogue.title')}</h2>
      {FEATURE_GROUPS.map(({ id, icon, features }) => (
        <details key={id}>
          <summary>
            <EimirIcon name={icon} />
            <span>{t(`proPaywall.catalogue.groups.${id}`)}</span>
            <EimirIcon name="chevron-right" className="pro-feature-chevron" />
          </summary>
          <dl>
            {features.filter(offeredHere).map((feature) => (
              <div key={feature}>
                <dt>{t(`proPaywall.catalogue.features.${feature}.title`)}</dt>
                <dd>
                  {t(`proPaywall.catalogue.features.${feature}.body`, {
                    worlds,
                  })}
                </dd>
              </div>
            ))}
          </dl>
        </details>
      ))}
    </section>
  );
}
