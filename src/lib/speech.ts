import { SupportedLanguage } from '../types/ergosense.ts';

export class VoiceAssistant {
  private static synth: SpeechSynthesis | null =
    typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null;
  private static isSpeaking = false;

  // Locale mapping
  private static langMap: Record<SupportedLanguage, string> = {
    en: 'en-US',
    hi: 'hi-IN',
    gu: 'gu-IN',
  };

  /**
   * Resolve best available SpeechSynthesisVoice with clean fallback:
   * exact locale (e.g. hi-IN / gu-IN) -> base lang prefix (hi / gu) -> regional en-IN -> system default
   */
  public static pickBestVoice(
    voices: SpeechSynthesisVoice[],
    lang: SupportedLanguage
  ): SpeechSynthesisVoice | undefined {
    if (!voices || voices.length === 0) return undefined;

    const targetLocale = (this.langMap[lang] || 'en-US').toLowerCase();
    const basePrefix = lang.toLowerCase();

    return (
      voices.find((v) => v.lang.toLowerCase() === targetLocale) ||
      voices.find((v) => v.lang.toLowerCase().startsWith(`${basePrefix}-`)) ||
      voices.find((v) => v.lang.toLowerCase() === basePrefix) ||
      (lang !== 'en'
        ? voices.find((v) => v.lang.toLowerCase() === 'en-in') ||
          voices.find((v) => v.lang.toLowerCase().startsWith('en-'))
        : undefined) ||
      voices.find((v) => v.default) ||
      voices[0]
    );
  }

  /**
   * Speak guidance or coaching response in English, Hindi, or Gujarati.
   * Speaks localized text cleanly even if OS lacks dedicated regional TTS voice packs.
   */
  public static speak(text: string, lang: SupportedLanguage = 'en', onEnd?: () => void) {
    if (!this.synth) {
      onEnd?.();
      return;
    }

    try {
      this.synth.cancel();

      const targetLocale = this.langMap[lang] || 'en-US';
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = targetLocale;
      utterance.rate = 0.98;
      utterance.pitch = 1.0;

      const assignAndSpeak = () => {
        if (!this.synth) return;
        const voices = this.synth.getVoices();
        const matchedVoice = this.pickBestVoice(voices, lang);
        if (matchedVoice) {
          utterance.voice = matchedVoice;
          // Preserve requested lang tag when a matching native voice exists; otherwise use fallback voice's compatible lang so utterance doesn't drop silently
          const voiceBase = matchedVoice.lang.toLowerCase().split('-')[0];
          utterance.lang = voiceBase === lang ? targetLocale : matchedVoice.lang || targetLocale;
        }

        utterance.onend = () => {
          this.isSpeaking = false;
          onEnd?.();
        };
        utterance.onerror = () => {
          this.isSpeaking = false;
          onEnd?.();
        };

        this.isSpeaking = true;
        this.synth.speak(utterance);
      };

      const initialVoices = this.synth.getVoices();
      if (initialVoices.length === 0 && typeof this.synth.addEventListener === 'function') {
        let spoken = false;
        const handler = () => {
          if (spoken) return;
          spoken = true;
          this.synth?.removeEventListener('voiceschanged', handler);
          assignAndSpeak();
        };
        this.synth.addEventListener('voiceschanged', handler);
        setTimeout(() => {
          if (!spoken) {
            spoken = true;
            this.synth?.removeEventListener('voiceschanged', handler);
            assignAndSpeak();
          }
        }, 120);
      } else {
        assignAndSpeak();
      }
    } catch (e) {
      console.warn('Speech synthesis error:', e);
      onEnd?.();
    }
  }

  public static stop() {
    if (this.synth) {
      this.synth.cancel();
      this.isSpeaking = false;
    }
  }

  /**
   * Play a clean, subtle Web Audio API chime for smart reminder nudges (no audio files needed)
   */
  public static playChime(type: 'subtle_nudge' | 'micro_break' | 'success' = 'subtle_nudge') {
    if (typeof window === 'undefined') return;

    try {
      const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioContextClass) return;

      const ctx = new AudioContextClass();
      if (ctx.state === 'suspended') {
        ctx.resume();
      }

      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.connect(gain);
      gain.connect(ctx.destination);

      if (type === 'subtle_nudge') {
        osc.type = 'sine';
        osc.frequency.setValueAtTime(659.25, now);
        osc.frequency.exponentialRampToValueAtTime(880, now + 0.15);

        gain.gain.setValueAtTime(0.001, now);
        gain.gain.exponentialRampToValueAtTime(0.12, now + 0.05);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.6);

        osc.start(now);
        osc.stop(now + 0.65);
      } else if (type === 'micro_break') {
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(523.25, now);
        osc.frequency.setValueAtTime(659.25, now + 0.15);
        osc.frequency.setValueAtTime(783.99, now + 0.3);

        gain.gain.setValueAtTime(0.001, now);
        gain.gain.linearRampToValueAtTime(0.15, now + 0.1);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 1.2);

        osc.start(now);
        osc.stop(now + 1.25);
      } else {
        osc.type = 'sine';
        osc.frequency.setValueAtTime(587.33, now);
        osc.frequency.exponentialRampToValueAtTime(880, now + 0.12);

        gain.gain.setValueAtTime(0.001, now);
        gain.gain.linearRampToValueAtTime(0.14, now + 0.08);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.5);

        osc.start(now);
        osc.stop(now + 0.55);
      }
    } catch {
      // Audio context might be restricted before user interaction
    }
  }
}
