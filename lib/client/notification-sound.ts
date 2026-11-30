const SOUND_PREF_KEY = "hinex_notification_sound_enabled_v1";

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new Ctx();
  }
  return sharedAudioCtx;
}

export function isNotificationSoundEnabled(): boolean {
  if (typeof window === "undefined") return true;
  try {
    const raw = window.localStorage.getItem(SOUND_PREF_KEY);
    return raw !== "false";
  } catch {
    return true;
  }
}

export function setNotificationSoundEnabled(enabled: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(SOUND_PREF_KEY, enabled ? "true" : "false");
  } catch {
    // ignore storage errors
  }
}

/**
 * Unlock Web AudioContext on the first user gesture so browsers allow
 * notification chimes when orders arrive asynchronously.
 */
export function unlockNotificationAudio(): void {
  try {
    const ctx = getAudioContext();
    if (ctx && ctx.state === "suspended") {
      void ctx.resume();
    }
  } catch {
    // ignore
  }
}

/**
 * Synthesize a crisp "tinh!" bell chime using Web Audio API.
 */
export function playNotificationChime(): void {
  if (typeof window === "undefined" || !isNotificationSoundEnabled()) return;
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    if (ctx.state === "suspended") {
      void ctx.resume();
    }

    const now = ctx.currentTime;

    // Primary bright bell tone (C6 = 1046.5 Hz)
    const osc1 = ctx.createOscillator();
    const gain1 = ctx.createGain();
    osc1.type = "sine";
    osc1.frequency.setValueAtTime(1046.5, now);
    gain1.gain.setValueAtTime(0.001, now);
    gain1.gain.linearRampToValueAtTime(0.28, now + 0.015);
    gain1.gain.exponentialRampToValueAtTime(0.0008, now + 0.45);
    osc1.connect(gain1);
    gain1.connect(ctx.destination);
    osc1.start(now);
    osc1.stop(now + 0.46);

    // Shimmer harmonic overtone (E6 = 1318.5 Hz, slight delay for crisp "tinh")
    const osc2 = ctx.createOscillator();
    const gain2 = ctx.createGain();
    osc2.type = "triangle";
    osc2.frequency.setValueAtTime(1567.98, now + 0.06);
    gain2.gain.setValueAtTime(0.001, now + 0.06);
    gain2.gain.linearRampToValueAtTime(0.18, now + 0.08);
    gain2.gain.exponentialRampToValueAtTime(0.0008, now + 0.55);
    osc2.connect(gain2);
    gain2.connect(ctx.destination);
    osc2.start(now + 0.06);
    osc2.stop(now + 0.56);
  } catch {
    // ignore audio playback restrictions
  }
}

/**
 * Speak a Vietnamese phrase using the browser's built-in SpeechSynthesis API.
 */
export function speakVietnameseNotice(text: string): void {
  if (typeof window === "undefined" || !isNotificationSoundEnabled()) return;
  if (!("speechSynthesis" in window) || !text.trim()) return;
  try {
    const synth = window.speechSynthesis;
    synth.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = "vi-VN";
    utter.rate = 1.0;
    utter.pitch = 1.05;
    utter.volume = 1.0;

    const voices = synth.getVoices();
    const viVoice =
      voices.find((v) => v.lang.toLowerCase().startsWith("vi")) ||
      voices.find((v) => v.name.toLowerCase().includes("vietnam"));
    if (viVoice) {
      utter.voice = viVoice;
    }
    synth.speak(utter);
  } catch {
    // ignore speech synthesis errors
  }
}

/**
 * Play "tinh!" chime, optionally followed by spoken Vietnamese announcement
 * (e.g. "Bạn có đơn hàng mới").
 */
export function triggerNotificationAlert(options?: { speakText?: string }): void {
  if (!isNotificationSoundEnabled()) return;
  playNotificationChime();
  if (options?.speakText) {
    const text = options.speakText;
    window.setTimeout(() => {
      speakVietnameseNotice(text);
    }, 340);
  }
}
