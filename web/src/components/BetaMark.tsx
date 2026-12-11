import { isIosApp } from '../client/config';
import { useTranslation } from '../i18n';
import './BetaMark.css';

/**
 * A quiet "Beta" pill next to the name or symbol of a feature that is still
 * being shaped. It mirrors `ProMark`'s inline pill, without its brand tint or
 * crown, so it never reads as a plan or a price.
 *
 * The iOS app shows no release-stage label: App Review rejects builds that
 * present features as beta or unfinished (Guideline 2.2).
 */
export function BetaMark({ className }: { className?: string }) {
  const { t } = useTranslation();
  if (isIosApp()) return null;
  return (
    <span
      className={className ? `beta-mark ${className}` : 'beta-mark'}
      data-testid="beta-mark"
    >
      {t('common.beta')}
    </span>
  );
}
