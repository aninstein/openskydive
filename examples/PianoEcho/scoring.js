import { SAMPLE_RATE, renderAudio } from "./audio.js";
import { frequency } from "./music.js";
import { analyzeRun } from "./analysis.js";

const SIZE = 2048;
const HOP = 240; // 20 ms 的时间分辨率。
function fftPower(real, imaginary) {
  for (let index = 1, reversed = 0; index < SIZE; index++) {
    let bit = SIZE >> 1;
    for (; reversed & bit; bit >>= 1) reversed ^= bit;
    reversed ^= bit;
    if (index < reversed)
      [real[index], real[reversed]] = [real[reversed], real[index]];
  }
  for (let length = 2; length <= SIZE; length <<= 1) {
    const angle = (-2 * Math.PI) / length;
    for (let start = 0; start < SIZE; start += length) {
      for (let index = 0; index < length / 2; index++) {
        const cosine = Math.cos(angle * index);
        const sine = Math.sin(angle * index);
        const first = start + index;
        const second = first + length / 2;
        const realPart = real[second] * cosine - imaginary[second] * sine;
        const imaginaryPart = real[second] * sine + imaginary[second] * cosine;
        real[second] = real[first] - realPart;
        imaginary[second] = imaginary[first] - imaginaryPart;
        real[first] += realPart;
        imaginary[first] += imaginaryPart;
      }
    }
  }
}
export function spectralFeatures(samples) {
  const frames = Math.ceil(samples.length / HOP);
  const features = new Float32Array(frames * 25);
  const window = Float32Array.from(
    { length: SIZE },
    (_, index) => 0.5 - 0.5 * Math.cos((2 * Math.PI * index) / (SIZE - 1)),
  );
  const bands = Array.from({ length: 25 }, (_, pitch) => {
    const hz = frequency(pitch + 60);
    return [
      Math.ceil((hz * 2 ** (-0.4 / 12) * SIZE) / SAMPLE_RATE),
      Math.floor((hz * 2 ** (0.4 / 12) * SIZE) / SAMPLE_RATE),
    ];
  });
  const real = new Float64Array(SIZE);
  const imaginary = new Float64Array(SIZE);
  for (let frame = 0; frame < frames; frame++) {
    imaginary.fill(0);
    let energy = 0;
    for (let index = 0; index < SIZE; index++) {
      const sample = samples[frame * HOP + index - SIZE / 2] ?? 0;
      real[index] = sample * window[index];
      energy += real[index] ** 2;
    }
    if (energy < 1e-10) continue;
    fftPower(real, imaginary);
    for (let pitch = 0; pitch < 25; pitch++) {
      let power = 0;
      for (let bin = bands[pitch][0]; bin <= bands[pitch][1]; bin++)
        power += real[bin] ** 2 + imaginary[bin] ** 2;
      features[frame * 25 + pitch] = Math.sqrt(power);
    }
  }
  return features;
}
export function compareAudio(reference, response) {
  const original = spectralFeatures(reference);
  const performed = spectralFeatures(response);
  let originalNorm = 0;
  let performedNorm = 0;
  for (const value of original) originalNorm += value * value;
  for (const value of performed) performedNorm += value * value;
  if (!originalNorm || !performedNorm)
    return { score: 0, rawScore: 0, latencyMs: null };
  const denominator = Math.sqrt(originalNorm * performedNorm);
  let best = 0,
    bestShift = 0,
    raw = 0;
  // 仅校正一次整体反应延迟；不逐音移动，不压缩节奏，完整能量惩罚漏音与多余音。
  for (let shift = 0; shift <= 30; shift++) {
    let dot = 0;
    for (
      let index = 0;
      index < original.length && index + shift * 25 < performed.length;
      index++
    ) {
      dot += original[index] * performed[index + shift * 25];
    }
    const similarity = dot / denominator;
    if (!shift) raw = similarity;
    if (similarity > best) {
      best = similarity;
      bestShift = shift;
    }
  }
  return {
    score: Math.min(100, best * 100),
    rawScore: Math.min(100, raw * 100),
    latencyMs: bestShift * 20,
  };
}
export function scoreRun(song, events) {
  const notes = events.filter((event) => event.type === "key");
  const duration = song.duration + 0.8;
  const metrics = compareAudio(
    renderAudio(song.notes, duration),
    renderAudio(notes, duration),
  );
  return { ...metrics, analysis: analyzeRun(song, events, metrics) };
}
