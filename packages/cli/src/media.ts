/**
 * Placeholder media for `rose new`, so a fresh project runs immediately
 * with zero external assets. Pure byte generation — no dependencies.
 */

/** A 1920x1080 neutral gradient used as the default background. */
export const PLACEHOLDER_IMAGE_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="1080" viewBox="0 0 1920 1080">' +
  '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">' +
  '<stop offset="0" stop-color="#1b2440"/><stop offset="1" stop-color="#0a0e1c"/>' +
  '</linearGradient></defs>' +
  '<rect width="1920" height="1080" fill="url(#g)"/></svg>\n';

export interface WavOptions {
  seconds?: number;
  sampleRate?: number;
  frequency?: number;
  amplitude?: number;
}

function writeAscii(view: DataView, offset: number, text: string): void {
  for (let index = 0; index < text.length; index += 1) {
    view.setUint8(offset + index, text.charCodeAt(index));
  }
}

/**
 * Generates a short looping-friendly sine WAV (16-bit PCM, mono) with
 * fade-in/out, suitable as a placeholder BGM.
 */
export function generatePlaceholderWav(options: WavOptions = {}): Uint8Array {
  const seconds = options.seconds ?? 1;
  const sampleRate = options.sampleRate ?? 22050;
  const frequency = options.frequency ?? 220;
  const amplitude = options.amplitude ?? 0.12;
  const sampleCount = Math.max(1, Math.round(seconds * sampleRate));
  const dataSize = sampleCount * 2;

  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(view, 8, 'WAVE');
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true); // fmt chunk size
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeAscii(view, 36, 'data');
  view.setUint32(40, dataSize, true);

  for (let index = 0; index < sampleCount; index += 1) {
    const time = index / sampleRate;
    const fade = Math.min(1, time / 0.05, (seconds - time) / 0.05);
    const clamped = Math.max(0, Math.min(1, fade));
    const sample = Math.sin(2 * Math.PI * frequency * time) * amplitude * clamped;
    view.setInt16(44 + index * 2, Math.round(sample * 32767), true);
  }
  return new Uint8Array(buffer);
}
