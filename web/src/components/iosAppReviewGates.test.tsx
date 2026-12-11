// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as config from '../client/config';
import proPaywall from '../i18n/locales/proPaywall';
import { BetaMark } from './BetaMark';
import { ProFeatureCatalogue } from './ProFeatureCatalogue';

// App Review gates of the iOS app: no release-stage label (Guideline 2.2) and
// no Pro promise the iOS build cannot keep (Guideline 2.3.1).
describe('iOS App Review gates', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('shows the Beta pill outside the iOS app', () => {
    vi.spyOn(config, 'isIosApp').mockReturnValue(false);
    render(<BetaMark />);
    expect(screen.getByTestId('beta-mark')).toBeTruthy();
  });

  it('shows no Beta pill in the iOS app', () => {
    vi.spyOn(config, 'isIosApp').mockReturnValue(true);
    render(<BetaMark />);
    expect(screen.queryByTestId('beta-mark')).toBeNull();
  });

  it('lists alternative app icons as Pro outside the iOS app', () => {
    vi.spyOn(config, 'isIosApp').mockReturnValue(false);
    render(<ProFeatureCatalogue />);
    expect(
      screen.getByText(proPaywall.catalogue.features.appIcons.title),
    ).toBeTruthy();
  });

  it('does not sell alternative app icons in the iOS app', () => {
    vi.spyOn(config, 'isIosApp').mockReturnValue(true);
    render(<ProFeatureCatalogue />);
    expect(
      screen.queryByText(proPaywall.catalogue.features.appIcons.title),
    ).toBeNull();
    expect(
      screen.getByText(proPaywall.catalogue.features.personColours.title),
    ).toBeTruthy();
  });
});
