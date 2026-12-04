/**
 * Generates placeholder WAV files for the demo.
 * Run with `bun run generate:audio`; the output is committed under the demo assets.
 */

const SAMPLE_RATE = 22050;
const OUT_DIR = 'apps/demo/public/assets/audio';

/** Writes ASCII into a DataView (used for WAV chunk ids). */
function writeString(view: DataView, offset: number, value: string): void {
  for (let index = 0; index < value.length; index += 1) {
    view.setUint8(offset + index, value.charCodeAt(index));
  }
}

/** Encodes mono 16-bit PCM samples as a minimal WAV file. */
function encodeWav(samples: Float32Array): Uint8Array {
  const dataSize = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  writeString(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeString(view, 8, 'WAVE');
  writeString(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, SAMPLE_RATE, true);
  view.setUint32(28, SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(view, 36, 'data');
  view.setUint32(40, dataSize, true);
  for (let index = 0; index < samples.length; index += 1) {
    const value = Math.max(-1, Math.min(1, samples[index] ?? 0));
    view.setInt16(44 + index * 2, Math.round(value * 0x7fff), true);
  }
  return new Uint8Array(buffer);
}

function synthTrack(chords: number[][], seconds: number, root: number): Float32Array {
  const total = Math.floor(seconds * SAMPLE_RATE);
  const samples = new Float32Array(total);
  const segment = seconds / chords.length;

  for (let index = 0; index < total; index += 1) {
    const time = index / SAMPLE_RATE;
    const chordIndex = Math.min(chords.length - 1, Math.floor(time / segment));
    const chord = chords[chordIndex] ?? [];
    const progress = (time - chordIndex * segment) / segment;
    const padEnvelope = Math.sin(Math.PI * Math.max(0, Math.min(1, progress)));

    let value = Math.sin(2 * Math.PI * root * time) * 0.035;
    for (const frequency of chord) {
      value +=
        Math.sin(2 * Math.PI * frequency * time + Math.sin(time * 0.17) * 0.4) *
        0.055 *
        padEnvelope;
      value += Math.sin(2 * Math.PI * frequency * 2 * time + 0.7) * 0.014 * padEnvelope;
    }

    const beat = Math.floor(time * 2) / 2;
    const noteIndex = Math.floor(time * 2) % Math.max(1, chord.length);
    const arpeggio = chord[noteIndex] ?? root;
    const sinceBeat = time - beat;
    const noteEnvelope = Math.exp(-sinceBeat * 3.4);
    value += Math.sin(2 * Math.PI * arpeggio * 2 * time) * 0.03 * noteEnvelope;

    const fadeIn = Math.min(1, time / 1.2);
    const fadeOut = Math.min(1, Math.max(0, (seconds - time) / 1.4));
    samples[index] = value * fadeIn * fadeOut;
  }
  return samples;
}

function synthChime(): Float32Array {
  const seconds = 0.55;
  const total = Math.floor(seconds * SAMPLE_RATE);
  const samples = new Float32Array(total);
  const notes = [880, 1318.5];
  for (let index = 0; index < total; index += 1) {
    const time = index / SAMPLE_RATE;
    let value = 0;
    notes.forEach((frequency, noteIndex) => {
      const start = noteIndex * 0.09;
      if (time < start) return;
      const local = time - start;
      const envelope = Math.exp(-local * 7.5);
      value += Math.sin(2 * Math.PI * frequency * local) * 0.17 * envelope;
      value += Math.sin(2 * Math.PI * frequency * 2.01 * local) * 0.04 * envelope;
    });
    samples[index] = value;
  }
  return samples;
}

function synthClick(): Float32Array {
  const seconds = 0.16;
  const total = Math.floor(seconds * SAMPLE_RATE);
  const samples = new Float32Array(total);
  for (let index = 0; index < total; index += 1) {
    const time = index / SAMPLE_RATE;
    const envelope = Math.exp(-time * 28);
    samples[index] =
      Math.sin(2 * Math.PI * 520 * time) * 0.16 * envelope +
      Math.sin(2 * Math.PI * 1040 * time) * 0.05 * envelope;
  }
  return samples;
}

const tracks: Array<[string, Float32Array]> = [
  [
    'bgm-desert.wav',
    synthTrack(
      [
        [110, 164.81, 220, 261.63],
        [98, 146.83, 196, 246.94],
        [87.31, 130.81, 174.61, 220],
      ],
      16,
      55,
    ),
  ],
  [
    'bgm-rose.wav',
    synthTrack(
      [
        [261.63, 329.63, 392, 493.88],
        [246.94, 329.63, 415.3, 493.88],
        [220, 293.66, 349.23, 440],
      ],
      16,
      65.41,
    ),
  ],
  [
    'bgm-fox.wav',
    synthTrack(
      [
        [146.83, 185, 220, 293.66],
        [164.81, 207.65, 246.94, 329.63],
        [130.81, 164.81, 196, 261.63],
      ],
      16,
      73.42,
    ),
  ],
  [
    'bgm-journey.wav',
    synthTrack(
      [
        [220, 277.18, 329.63, 415.3],
        [196, 246.94, 293.66, 369.99],
        [174.61, 220, 261.63, 329.63],
        [196, 246.94, 293.66, 369.99],
      ],
      16,
      87.31,
    ),
  ],
  [
    'bgm-earth.wav',
    synthTrack(
      [
        [110, 130.81, 164.81, 196],
        [98, 116.54, 146.83, 174.61],
        [87.31, 103.83, 130.81, 155.56],
      ],
      16,
      55,
    ),
  ],
  [
    'bgm-farewell.wav',
    synthTrack(
      [
        [220, 261.63, 329.63, 392],
        [196, 246.94, 293.66, 349.23],
        [174.61, 220, 261.63, 349.23],
        [164.81, 207.65, 246.94, 329.63],
      ],
      16,
      65.41,
    ),
  ],
  ['se-choice.wav', synthChime()],
  ['se-page.wav', synthClick()],
];

for (const [name, samples] of tracks) {
  const path = `${OUT_DIR}/${name}`;
  await Bun.write(path, encodeWav(samples));
  console.log(`wrote ${path} (${(samples.length / SAMPLE_RATE).toFixed(1)}s)`);
}
