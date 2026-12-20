// 拒绝采样避免取模偏差；每轮独立抽题，允许再次抽到同一道题。
export function randomQuestionIndex(count) {
  if (!Number.isInteger(count) || count < 1) throw new Error("题库为空。");
  const ceiling = Math.floor(2 ** 32 / count) * count;
  const sample = new Uint32Array(1);
  do {
    crypto.getRandomValues(sample);
  } while (sample[0] >= ceiling);
  return sample[0] % count;
}
export function questionDifficulty(index, count) {
  const rank = index / count;
  return rank < 1 / 3 ? "难题" : rank < 2 / 3 ? "中等题" : "简单题";
}
