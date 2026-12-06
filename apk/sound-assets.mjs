import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const rate = 24000;
const wave = seconds => new Float32Array(Math.ceil(seconds * rate));
const tau = Math.PI * 2;

function tone(track, start, duration, frequency, level, plucked = false) {
  const samples = Math.round(duration * rate);
  const offset = Math.round(start * rate);
  const attack = plucked ? 0.075 : Math.min(0.65, duration * 0.17);
  const decay = plucked ? 5.6 : 3.2;
  for (let i = 0; i < samples && offset + i < track.length; i++) {
    const time = i / rate;
    const envelope = Math.min(1, time / attack) * Math.exp(-decay * time / duration) * Math.min(1, (duration - time) / 0.055);
    const phase = tau * frequency * time;
    const sample = Math.sin(phase) + (plucked ? (0.18 * Math.sin(2 * phase) + 0.055 * Math.sin(3 * phase)) * Math.exp(-3.4 * time) : 0);
    track[offset + i] += level * envelope * sample;
  }
}

function air(track, duration, level, frequency) {
  let seed = 163, fine = 0, low = 0;
  const coefficient = 1 - Math.exp(-tau * frequency / rate);
  for (let i = 0; i < duration * rate && i < track.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const white = seed / 2147483648 - 1;
    fine += coefficient * (white - fine);
    low += coefficient * 0.16 * (fine - low);
    const time = i / rate;
    const edge = Math.min(1, time / 0.032, (duration - time) / 0.12);
    track[i] += (fine - low * 0.7) * edge * level;
  }
}

function score() {
  const beat = 1.24;
  const track = wave(64 * beat);
  const phrases = [[62, 67], [69], [67, 63], [62], [55, 62], [63], [67, 69], [67],
    [58, 63], [62], [55, 57], [62], [63, 67], [69], [63, 62], [50]];
  const pitch = midi => 440 * 2 ** ((midi - 69) / 12);
  phrases.forEach((notes, bar) => {
    const time = bar * 4 * beat + 0.48;
    if (bar % 4 === 0) tone(track, time, 3.8, pitch([50, 43, 46, 50][bar / 4]), 0.032);
    notes.forEach((note, i) => {
      const start = time + (i ? 1.88 : 0.22) * beat;
      const level = i ? 0.055 : 0.069;
      tone(track, start, 2.15, pitch(note), level, true);
      tone(track, start + 0.24, 2.1, pitch(note), level * 0.14, true);
    });
    if ([3, 7, 11].includes(bar)) tone(track, time + 1.28, 2.64, pitch(notes[0] - 12), 0.024);
  });
  return track;
}

function wav(samples) {
  const data = Buffer.alloc(44 + samples.length * 2);
  data.write('RIFF', 0); data.writeUInt32LE(data.length - 8, 4);
  data.write('WAVEfmt ', 8); data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20); data.writeUInt16LE(1, 22);
  data.writeUInt32LE(rate, 24); data.writeUInt32LE(rate * 2, 28);
  data.writeUInt16LE(2, 32); data.writeUInt16LE(16, 34);
  data.write('data', 36); data.writeUInt32LE(data.length - 44, 40);
  for (let i = 0; i < samples.length; i++) {
    data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), 44 + i * 2);
  }
  return data;
}

export async function writeSoundAssets(folder) {
  await mkdir(folder, { recursive: true });
  const wind = wave(6);
  air(wind, 6, 1.25, 530);
  const cues = {
    select: [0.24, [0.095, 0.08, 740], [[0.007, 0.15, 392, 0.023]]],
    portal: [0.8, [0.76, 0.18, 635], [[0.12, 0.58, 293.66, 0.027], [0.23, 0.47, 440, 0.016]]],
    petals: [0.83, [0.8, 0.20, 1160], [[0.08, 0.42, 587.33, 0.033], [0.20, 0.44, 880, 0.022]]],
    cloth: [0.35, [0.32, 0.14, 890], [[0.02, 0.24, 392, 0.020]]],
    exhibit: [0.45, null, [[0, 0.25, 440, 0.026], [0.08, 0.35, 587.33, 0.012]]],
    stamp: [0.78, null, [[0, 0.55, 293.66, 0.037], [0.10, 0.55, 392, 0.037], [0.20, 0.55, 440, 0.037]]]
  };
  const assets = { music: score(), wind };
  for (const [name, [duration, breath, notes]] of Object.entries(cues)) {
    const track = wave(duration);
    if (breath) air(track, ...breath);
    for (const note of notes) tone(track, ...note);
    assets[name] = track;
  }
  await Promise.all(Object.entries(assets).map(([name, samples]) => writeFile(join(folder, name + '.wav'), wav(samples))));
}
