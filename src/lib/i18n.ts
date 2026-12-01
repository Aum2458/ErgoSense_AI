import { BiomechanicalState, SupportedLanguage } from '../types/ergosense.ts';
import { translate, translateFsmState } from '../i18n/translations.ts';

export interface LocalizedStrings {
  nav: {
    overview: string;
    monitor: string;
    reports: string;
    videoAudit: string;
    fitness: string;
    analytics: string;
    devices: string;
  };
  postureStatus: {
    OPTIMAL: string;
    TRANSIENT_SHIFT: string;
    SUSTAINED_DEVIATION: string;
    STATIC_FATIGUE: string;
    UNRELIABLE_VIEW: string;
  };
  tips: {
    sitTall: string;
    dropShoulder: string;
    stretchDue: string;
    keepDistance: string;
    alignCamera: string;
  };
  speechAlerts: {
    forwardNeck: string;
    unevenShoulder: string;
    staticFatigue: string;
    tooClose: string;
    calibrated: string;
  };
}

function buildLocalizedStrings(lang: SupportedLanguage): LocalizedStrings {
  return {
    nav: {
      overview: translate(lang, 'nav.overview'),
      monitor: translate(lang, 'nav.monitor'),
      reports: translate(lang, 'nav.reports'),
      videoAudit: translate(lang, 'nav.videoAudit'),
      fitness: translate(lang, 'nav.fitness'),
      analytics: translate(lang, 'nav.analytics'),
      devices: translate(lang, 'nav.devices'),
    },
    postureStatus: {
      OPTIMAL: translateFsmState('OPTIMAL', lang),
      TRANSIENT_SHIFT: translateFsmState('TRANSIENT_SHIFT', lang),
      SUSTAINED_DEVIATION: translateFsmState('SUSTAINED_DEVIATION', lang),
      STATIC_FATIGUE: translateFsmState('STATIC_FATIGUE', lang),
      UNRELIABLE_VIEW: translateFsmState('UNRELIABLE_VIEW', lang),
    },
    tips: {
      sitTall: translate(lang, 'guidance.neckCue'),
      dropShoulder: translate(lang, 'guidance.shoulderCue'),
      stretchDue: translate(lang, 'speech.staticFatigue'),
      keepDistance: translate(lang, 'guidance.distCue'),
      alignCamera: translate(lang, 'guidance.distCue'),
    },
    speechAlerts: {
      forwardNeck: translate(lang, 'speech.forwardNeck'),
      unevenShoulder: translate(lang, 'speech.unevenShoulder'),
      staticFatigue: translate(lang, 'speech.staticFatigue'),
      tooClose: translate(lang, 'speech.tooClose'),
      calibrated: translate(lang, 'speech.calibrated'),
    },
  };
}

export const I18N: Record<SupportedLanguage, LocalizedStrings> = {
  en: buildLocalizedStrings('en'),
  hi: buildLocalizedStrings('hi'),
  gu: buildLocalizedStrings('gu'),
};

export function getPostureStateLabel(state: BiomechanicalState, lang: SupportedLanguage): string {
  return translateFsmState(state, lang);
}

export function getVoiceAlertText(
  neckFlexion: number,
  shoulderTilt: number,
  lang: SupportedLanguage
): string {
  const alerts = I18N[lang].speechAlerts;
  if (Math.abs(shoulderTilt) >= 4.0 && neckFlexion < 18) {
    return alerts.unevenShoulder;
  }
  return alerts.forwardNeck;
}
