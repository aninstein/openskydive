// 逐音诊断与频谱分数分别计算；诊断不输出参考音高，避免展示完整答案。
export function analyzeRun(
  task,
  events,
  metrics,
  completed = true,
  stoppedAt = 0,
) {
  const clicks = events
    .map((event, index) => ({ ...event, click: index + 1 }))
    .filter((event) => event.type === "key")
    .sort((first, second) => first.time - second.time);
  const emptyClicks = events.filter((event) => event.type === "empty").length;
  if (!completed || metrics.error) {
    return {
      status: metrics.error ? "unavailable" : "stopped",
      emptyClicks,
      keyClicks: clicks.length,
      rows: [],
      notPlayed: task.notes.filter((note) => note.time >= stoppedAt).length,
    };
  }
  const latency = (metrics.latencyMs ?? 0) / 1000;
  const references = task.notes;
  const columns = clicks.length + 1;
  const costs = new Float64Array((references.length + 1) * columns);
  const choices = new Uint8Array(costs.length);
  for (let index = 1; index <= references.length; index++) {
    costs[index * columns] = index;
    choices[index * columns] = 1;
  }
  for (let index = 1; index <= clicks.length; index++) {
    costs[index] = index;
    choices[index] = 2;
  }
  // 保持旋律与点击的先后顺序，一次点击最多对应一个声音；窗口外不强行配对。
  for (let reference = 1; reference <= references.length; reference++) {
    for (let click = 1; click <= clicks.length; click++) {
      const position = reference * columns + click;
      const offset =
        clicks[click - 1].time - latency - references[reference - 1].time;
      const paired =
        Math.abs(offset) <= 0.75
          ? costs[position - columns - 1] +
            Math.abs(offset) / 0.75 +
            (references[reference - 1].midi === clicks[click - 1].midi
              ? 0
              : 0.65)
          : Infinity;
      const missed = costs[position - columns] + 1;
      const extra = costs[position - 1] + 1;
      costs[position] = Math.min(paired, missed, extra);
      choices[position] =
        paired <= missed && paired <= extra ? 0 : missed <= extra ? 1 : 2;
    }
  }
  let reference = references.length,
    click = clicks.length;
  const rows = [];
  while (reference || click) {
    const choice = choices[reference * columns + click];
    if (reference && click && choice === 0) {
      const note = references[reference - 1],
        event = clicks[click - 1];
      const deltaMs = (event.time - note.time) * 1000;
      const residualMs = deltaMs - latency * 1000;
      rows.push({
        sound: reference,
        click: event.click,
        clickTime: event.time,
        actualMidi: event.midi,
        kind: event.midi === note.midi ? "correct" : "wrong",
        deltaMs: Math.round(deltaMs),
        residualMs: Math.round(residualMs),
        rhythm:
          residualMs > 120 ? "late" : residualMs < -120 ? "early" : "aligned",
      });
      reference--;
      click--;
    } else if (reference && (choice === 1 || !click)) {
      rows.push({ sound: reference, kind: "missed" });
      reference--;
    } else {
      const event = clicks[click - 1];
      rows.push({
        click: event.click,
        clickTime: event.time,
        actualMidi: event.midi,
        kind: "extra",
      });
      click--;
    }
  }
  rows.reverse();
  const paired = rows.filter((row) => ["correct", "wrong"].includes(row.kind));
  return {
    status: "complete",
    rows,
    emptyClicks,
    keyClicks: clicks.length,
    correct: rows.filter((row) => row.kind === "correct").length,
    wrong: rows.filter((row) => row.kind === "wrong").length,
    missed: rows.filter((row) => row.kind === "missed").length,
    extra: rows.filter((row) => row.kind === "extra").length,
    early: paired.filter((row) => row.rhythm === "early").length,
    late: paired.filter((row) => row.rhythm === "late").length,
    meanReactionMs: paired.length
      ? Math.round(
          paired.reduce((sum, row) => sum + row.deltaMs, 0) / paired.length,
        )
      : null,
    meanRhythmErrorMs: paired.length
      ? Math.round(
          paired.reduce((sum, row) => sum + Math.abs(row.residualMs), 0) /
            paired.length,
        )
      : null,
    rhythmToleranceMs: 120,
    matchWindowMs: 750,
  };
}
