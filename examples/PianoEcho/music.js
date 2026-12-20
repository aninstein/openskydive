// 键盘标识与音高换算独立于题库，入口页无需提前载入题目。
export const NOTE_NAMES = [
  "C",
  "C#",
  "D",
  "D#",
  "E",
  "F",
  "F#",
  "G",
  "G#",
  "A",
  "A#",
  "B",
];
export const noteName = (midi) =>
  `${NOTE_NAMES[midi % 12]}${Math.floor(midi / 12) - 1}`;
export const frequency = (midi) => 440 * 2 ** ((midi - 69) / 12);
