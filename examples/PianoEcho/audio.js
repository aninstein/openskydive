import { frequency } from "./music.js";

export const SAMPLE_RATE = 12000;
// 实时播放、WAV 导出及评分共用这些确定性的钢琴音样本。
export function pianoSamples(midi, duration = 0.55) {
  const samples = new Float32Array(Math.ceil((duration + 0.12) * SAMPLE_RATE));
  const fundamental = frequency(midi);
  for (let index = 0; index < samples.length; index++) {
    const time = index / SAMPLE_RATE;
    const attack = Math.min(1, time / 0.008);
    const release =
      time > duration ? Math.max(0, 1 - (time - duration) / 0.12) : 1;
    let value = 0;
    for (
      let harmonic = 1;
      harmonic <= 5 && fundamental * harmonic < SAMPLE_RATE / 2;
      harmonic++
    ) {
      value +=
        Math.sin(2 * Math.PI * fundamental * harmonic * time) *
        (1 / harmonic ** 1.8) *
        Math.exp(-time * (3 + harmonic * 0.5));
    }
    samples[index] = value * attack * release * 0.35;
  }
  return samples;
}
export function renderAudio(notes, duration) {
  const output = new Float32Array(Math.ceil(duration * SAMPLE_RATE));
  for (const note of notes) {
    const samples = pianoSamples(note.midi, note.duration);
    const offset = Math.round(note.time * SAMPLE_RATE);
    for (
      let index = Math.max(0, -offset);
      index < samples.length && offset + index < output.length;
      index++
    ) {
      output[offset + index] += samples[index];
    }
  }
  // 限幅与实时音频的压缩器保持大音量下可播放，正常单声部不会触及限幅。
  for (let index = 0; index < output.length; index++)
    output[index] = Math.max(-1, Math.min(1, output[index]));
  return output;
}
export class PianoAudio {
  constructor() {
    this.sources = new Set();
    this.level = 0.65;
  }
  async ready() {
    if (!this.context) {
      this.context = new AudioContext({ latencyHint: "interactive" });
      this.gain = this.context.createGain();
      this.gain.gain.value = this.level;
      this.gain.connect(this.context.destination);
    }
    await this.context.resume();
    if (this.context.state !== "running")
      throw new Error("音频未能启动，请检查浏览器声音权限。");
  }
  setVolume(value) {
    this.level = value;
    if (this.gain)
      this.gain.gain.setTargetAtTime(value, this.context.currentTime, 0.02);
  }
  playSamples(samples, when = this.context.currentTime) {
    const buffer = this.context.createBuffer(1, samples.length, SAMPLE_RATE);
    buffer.copyToChannel(samples, 0);
    const source = this.context.createBufferSource();
    source.buffer = buffer;
    source.connect(this.gain);
    this.sources.add(source);
    source.onended = () => {
      this.sources.delete(source);
      source.disconnect();
    };
    source.start(when);
    return source;
  }
  playNote(midi, when, duration = 0.55) {
    return this.playSamples(pianoSamples(midi, duration), when);
  }
  stop() {
    for (const source of this.sources) {
      try {
        source.stop();
      } catch {
        /* 已自然结束的音源无需再次停止。 */
      }
    }
    this.sources.clear();
  }
}
export function wavBlob(samples) {
  const data = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(data);
  const write = (offset, text) =>
    [...text].forEach((character, index) =>
      view.setUint8(offset + index, character.charCodeAt(0)),
    );
  write(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  write(8, "WAVE");
  write(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, SAMPLE_RATE, true);
  view.setUint32(28, SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  write(36, "data");
  view.setUint32(40, samples.length * 2, true);
  samples.forEach((value, index) =>
    view.setInt16(
      44 + index * 2,
      Math.round(Math.max(-1, Math.min(1, value)) * 32767),
      true,
    ),
  );
  return new Blob([data], { type: "audio/wav" });
}
