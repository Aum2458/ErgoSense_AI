import { describe, it, expect } from 'vitest';
import {
  EN_TRANSLATIONS,
  GU_TRANSLATIONS,
  HI_TRANSLATIONS,
  getLocalizedPersonaLabel,
  getLocalizedPostureCorrectionGuidance,
  translate,
  translatePostureIssueType,
  translateStoredGuidanceText,
} from './translations.ts';

describe('Full-Coverage Multilingual Dictionary (EN / HI / GU)', () => {
  it('maintains 100% key parity and non-empty translations across en, hi, and gu', () => {
    const enKeys = Object.keys(EN_TRANSLATIONS).sort();
    const hiKeys = Object.keys(HI_TRANSLATIONS).sort();
    const guKeys = Object.keys(GU_TRANSLATIONS).sort();

    expect(hiKeys).toEqual(enKeys);
    expect(guKeys).toEqual(enKeys);

    for (const key of enKeys) {
      const k = key as keyof typeof EN_TRANSLATIONS;
      expect(EN_TRANSLATIONS[k].trim().length).toBeGreaterThan(0);
      expect(HI_TRANSLATIONS[k].trim().length).toBeGreaterThan(0);
      expect(GU_TRANSLATIONS[k].trim().length).toBeGreaterThan(0);
    }
  });

  it('interpolates variables and falls back safely to English for unknown keys', () => {
    const hiTitle = translate('hi', 'home.title', { name: 'Riya' });
    const guTitle = translate('gu', 'home.title', { name: 'Riya' });
    expect(hiTitle).toContain('Riya');
    expect(hiTitle).not.toContain('{name}');
    expect(guTitle).toContain('Riya');

    const fallback = translate('gu', 'non.existent.key');
    expect(fallback).toBe('non.existent.key');
  });

  it('produces localized posture correction guidance for both balanced and deviated posture', () => {
    const balancedHi = getLocalizedPostureCorrectionGuidance(
      {
        neckFlexionDeg: 8.5,
        shoulderTiltDeg: 1.0,
        torsoInclinationDeg: 2.0,
        viewingDistanceCm: 55,
      },
      'hi'
    );
    expect(balancedHi.hasIssue).toBe(false);
    expect(balancedHi.headline).toBe('संतुलित मुद्रा');

    const deviatedGu = getLocalizedPostureCorrectionGuidance(
      {
        neckFlexionDeg: 24.0,
        shoulderTiltDeg: 5.5,
        torsoInclinationDeg: 3.0,
        viewingDistanceCm: 55,
      },
      'gu'
    );
    expect(deviatedGu.hasIssue).toBe(true);
    expect(deviatedGu.actionItems.length).toBe(2);
    expect(deviatedGu.guidance).toContain('કાનને સીધા ખભાની ઉપર');
    expect(deviatedGu.localizedIssueType).toBe(
      translatePostureIssueType('Multiple Deviations', 'gu')
    );
  });

  it('translates stored English body-balance guidance and persona names cleanly', () => {
    const stored =
      'Align your ears directly above your shoulders and tuck your chin gently—avoid pushing your face forward toward the camera.';
    const hiTranslated = translateStoredGuidanceText(stored, 'hi');
    const guTranslated = translateStoredGuidanceText(stored, 'gu');
    expect(hiTranslated).toContain('कानों को सीधे कंधों');
    expect(guTranslated).toContain('કાનને સીધા ખભાની');

    expect(getLocalizedPersonaLabel('students_developers', 'Fallback', 'hi')).toContain(
      'डेवलपर्स'
    );
    expect(getLocalizedPersonaLabel('students_developers', 'Fallback', 'gu')).toContain(
      'ડેવલપર્સ'
    );
  });
});
