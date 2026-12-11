export const narrationVoices = [
  "george",
  "mary",
  "jane",
  "fantine",
  "eponine",
  "azelma",
  "javert",
  "marius",
] as const;
export type NarrationVoice = (typeof narrationVoices)[number];
export const defaultVoice: NarrationVoice = "george";
export function isNarrationVoice(value: unknown): value is NarrationVoice {
  return narrationVoices.some((voice) => voice === value);
}
export function voiceName(voice: NarrationVoice) {
  return voice[0].toUpperCase() + voice.slice(1);
}
