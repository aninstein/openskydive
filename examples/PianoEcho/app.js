import { PianoAudio, renderAudio, wavBlob, SAMPLE_RATE } from "./audio.js";
import { noteName, frequency } from "./music.js";
import { analyzeRun } from "./analysis.js";
import { randomQuestionIndex, questionDifficulty } from "./challenge.js";

const $ = (id) => document.getElementById(id);
const audio = new PianoAudio();
let tasks = [];
let current = 0;
let phase = "closed";
let run = null;
let results = [];
let animation = 0;
let replayTimer = 0;
let noticeTimer = 0;
let sessionId = null;

function notify(message) {
  $("notice").textContent = message;
  $("notice").hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => {
    $("notice").hidden = true;
  }, 4500);
}
const weightFor = (index) =>
  tasks.length === 1 ? 1 : 2 - index / (tasks.length - 1);
function setPhase(value) {
  phase = value;
  const busy = [
    "starting",
    "countdown",
    "running",
    "scoring",
    "replaying",
  ].includes(value);
  $("start").disabled = value !== "ready";
  $("stop").disabled = !["countdown", "running"].includes(value);
  $("replay").disabled =
    value !== "answered" || !run?.events.some((event) => event.type === "key");
  $("replay-stop").disabled = value !== "replaying";
  $("next").disabled = busy;
  $("exit-game").disabled = ["starting", "scoring", "loading"].includes(value);
  $("state").textContent = {
    closed: "准备就绪",
    loading: "载入挑战",
    ready: "准备就绪",
    starting: "启用声音",
    countdown: "准备中",
    running: "听音中",
    scoring: "计算相似度",
    answered: "本题结束",
    replaying: "回放中",
    finished: "挑战结束",
  }[value];
}
async function beginChallenge() {
  if (!["closed", "answered"].includes(phase)) return;
  $("game-start").disabled = true;
  setPhase("loading");
  try {
    // 进入挑战后才加载题库；入口页不展示任何单题信息。
    tasks = (await import("./songs.js")).builtInSongs;
    sessionId = crypto.randomUUID();
    results = [];
    current = randomQuestionIndex(tasks.length);
    run = null;
    $("challenge-summary").hidden = true;
    $("last-summary").hidden = true;
    prepareQuestion();
    if (!$("game-dialog").open) $("game-dialog").showModal();
  } catch (error) {
    setPhase("closed");
    notify(error.message);
  }
  $("game-start").disabled = false;
}
function prepareQuestion() {
  audio.stop();
  run = null;
  $("result").hidden = true;
  $("question-number").textContent = "随机听音挑战";
  $("instruction").textContent = "点击播放，开始本题";
  $("hint").textContent = "听见一个音，点击一次对应琴键。";
  setPhase("ready");
}
function makeKeyboard() {
  let whites = 0;
  for (let midi = 60; midi <= 84; midi++) {
    const name = noteName(midi),
      black = name.includes("#");
    const key = document.createElement("button");
    key.className = `key ${black ? "black" : "white"}`;
    key.dataset.midi = midi;
    key.textContent = name;
    key.setAttribute("aria-label", `${name} 琴键`);
    if (black)
      key.style.left = `calc(7px + (100% - 14px) * ${whites / 15} - 2.05%)`;
    else whites++;
    key.addEventListener("click", (event) => {
      if (event.detail && event.button === 0) void hitKey(midi, event, key);
    });
    $("keyboard").append(key);
  }
}
function hitKey(midi, event, key) {
  if (!["ready", "running"].includes(phase)) return;
  try {
    // 作答点击始终静音，只在正式听音时读取时钟并记录，避免干扰后续判断。
    const now = phase === "running" ? audio.context.currentTime : null;
    if (phase === "running" && now - run.start >= run.task.duration) {
      void finish(true);
      return;
    }
    key.classList.add("pressed");
    setTimeout(() => key.classList.remove("pressed"), 160);
    if (phase === "running")
      run.events.push({
        type: "key",
        midi,
        note: noteName(midi),
        frequency: frequency(midi),
        duration: 0.55,
        time: now - run.start,
        audioContextTime: now,
        eventTimestamp: event.timeStamp,
        x: event.clientX,
        y: event.clientY,
        button: event.button,
      });
  } catch (error) {
    notify(error.message);
  }
}
$("game-dialog").addEventListener("click", (event) => {
  if (
    phase !== "running" ||
    !event.detail ||
    event.button !== 0 ||
    event.target.closest("button,input,select,label,a")
  )
    return;
  const time = audio.context.currentTime - run.start;
  if (time >= 0 && time < run.task.duration)
    run.events.push({
      type: "empty",
      time,
      eventTimestamp: event.timeStamp,
      x: event.clientX,
      y: event.clientY,
    });
});
async function start() {
  if (phase !== "ready") return;
  setPhase("starting");
  try {
    await audio.ready();
    audio.stop();
    run = {
      task: tasks[current],
      question: current + 1,
      difficulty: questionDifficulty(current, tasks.length),
      date: new Date().toISOString(),
      events: [],
      weight: weightFor(current),
      start: audio.context.currentTime + 3,
      sampleRate: SAMPLE_RATE,
      audioSampleRate: audio.context.sampleRate,
      baseLatency: audio.context.baseLatency ?? null,
      outputLatency: audio.context.outputLatency ?? null,
      viewport: { width: innerWidth, height: innerHeight, devicePixelRatio },
    };
    for (const note of run.task.notes)
      audio.playNote(note.midi, run.start + note.time, note.duration);
    setPhase("countdown");
    $("instruction").textContent = "准备聆听";
    $("hint").textContent = "声音将在 3 秒后开始。";
    tick();
  } catch (error) {
    audio.stop();
    setPhase("ready");
    notify(error.message);
  }
}
function tick() {
  if (!["countdown", "running"].includes(phase)) return;
  const elapsed = audio.context.currentTime - run.start;
  if (elapsed >= 0 && phase === "countdown") {
    setPhase("running");
    $("instruction").textContent = "听见一个音，点击一次对应琴键";
    $("hint").textContent = "专注聆听，声音会自动结束。";
  }
  if (elapsed >= run.task.duration) {
    void finish(true);
    return;
  }
  animation = requestAnimationFrame(tick);
}
function calculate(task, events) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./scoring-worker.js", import.meta.url), {
      type: "module",
    });
    const timer = setTimeout(() => {
      worker.terminate();
      reject(new Error("评分超时，点击记录已保留。"));
    }, 30000);
    worker.onmessage = ({ data }) => {
      clearTimeout(timer);
      worker.terminate();
      data.error ? reject(new Error(data.error)) : resolve(data.result);
    };
    worker.onerror = (event) => {
      clearTimeout(timer);
      worker.terminate();
      reject(new Error(event.message || "评分失败"));
    };
    worker.postMessage({ song: task, events });
  });
}
async function finish(completed) {
  if (!["countdown", "running"].includes(phase)) return;
  cancelAnimationFrame(animation);
  audio.stop();
  setPhase("scoring");
  run.completed = completed;
  run.stoppedAt = Math.max(0, audio.context.currentTime - run.start);
  $("instruction").textContent = completed ? "正在比对两段音频" : "本题已停止";
  $("hint").textContent = completed
    ? "评分在本机完成。"
    : "未完成题目计 0 分。";
  try {
    run.metrics = completed
      ? await calculate(run.task, run.events)
      : { score: 0, rawScore: 0, latencyMs: null };
  } catch (error) {
    run.metrics = {
      score: 0,
      rawScore: 0,
      latencyMs: null,
      error: error.message,
    };
    notify(error.message);
  }
  run.weightedPoints =
    completed && !run.metrics.error ? run.metrics.score * run.weight : 0;
  run.analysis =
    run.metrics.analysis ??
    analyzeRun(run.task, run.events, run.metrics, completed, run.stoppedAt);
  delete run.metrics.analysis;
  results.push(run);
  setPhase("answered");
  renderResult();
  renderSummary();
}
function renderResult() {
  $("result").hidden = false;
  $("result-difficulty").textContent = run.difficulty;
  $("result-question").textContent = `本轮结果 · ${run.question}`;
  $("result-status").textContent = run.metrics.error
    ? "评分失败"
    : run.completed
      ? "本题完成"
      : "提前停止 · 不计分";
  $("score").textContent =
    run.completed && !run.metrics.error ? run.metrics.score.toFixed(1) : "0.0";
  $("raw-score").textContent = run.metrics.error
    ? "—"
    : `${run.metrics.rawScore.toFixed(1)}%`;
  $("latency").textContent =
    run.metrics.latencyMs === null ? "—" : `${run.metrics.latencyMs} ms`;
  $("click-count").textContent = run.events.filter(
    (event) => event.type === "key",
  ).length;
  $("weighted-score").textContent =
    `本题加权得分 ${run.weightedPoints.toFixed(1)} / ${(100 * run.weight).toFixed(1)} · 难度权重 ×${run.weight.toFixed(2)}`;
  renderAnalysis();
  $("next").textContent = "再来一题 ↻";
  $("event-count").textContent = `（${run.events.length} 次）`;
  $("events").replaceChildren();
  run.events.forEach((event, index) => {
    const row = document.createElement("tr");
    for (const text of [
      index + 1,
      `${event.time.toFixed(3)} s`,
      event.type === "key"
        ? `${event.note} / ${event.frequency.toFixed(1)} Hz`
        : "空白区域",
      `${Math.round(event.x)}, ${Math.round(event.y)}`,
    ]) {
      const cell = document.createElement("td");
      cell.textContent = text;
      row.append(cell);
    }
    $("events").append(row);
  });
}
function reasons(item) {
  if (!item) return "未作答";
  if (item.metrics.error) return "评分失败";
  if (!item.completed) return "提前停止";
  const diagnosis = item.analysis;
  const messages = [];
  for (const [key, label] of [
    ["wrong", "错音"],
    ["missed", "漏音"],
    ["extra", "多余音"],
    ["early", "节奏偏早"],
    ["late", "节奏偏晚"],
  ]) {
    if (diagnosis[key]) messages.push(`${label} ${diagnosis[key]} 次`);
  }
  return messages.length
    ? messages.join("；")
    : "未发现明显错音或节奏偏差；仍可能有音频细节差异";
}
function renderAnalysis() {
  const diagnosis = run.analysis;
  const lost = 100 * run.weight - run.weightedPoints;
  $("question-loss").textContent = `损失 ${lost.toFixed(1)} 加权分`;
  $("analysis-overview").textContent =
    diagnosis.status === "stopped"
      ? `本题提前停止，按整题 0 分处理。已记录 ${diagnosis.keyClicks} 次琴键点击，另有 ${diagnosis.notPlayed} 个声音尚未播放。`
      : diagnosis.status === "unavailable"
        ? "音频评分失败，暂时无法分析失分。点击记录仍可查看或导出。"
        : `相似度失分 ${(100 - run.metrics.score).toFixed(1)} / 100。${reasons(run)}。`;
  $("analysis-metrics").replaceChildren();
  $("analysis-rows").replaceChildren();
  if (diagnosis.status === "complete") {
    for (const [label, value] of [
      ["音高正确", diagnosis.correct],
      ["错音", diagnosis.wrong],
      ["漏音", diagnosis.missed],
      ["多余音", diagnosis.extra],
      ["节奏偏早", diagnosis.early],
      ["节奏偏晚", diagnosis.late],
    ]) {
      const item = document.createElement("div");
      item.className = "analysis-metric";
      const number = document.createElement("strong");
      number.textContent = value;
      const caption = document.createElement("span");
      caption.textContent = label;
      item.append(number, caption);
      $("analysis-metrics").append(item);
    }
    const signed = (value) => `${value > 0 ? "+" : ""}${value} ms`;
    for (const row of diagnosis.rows) {
      const element = document.createElement("tr");
      const judgement = {
        correct: "正确",
        wrong: "错音",
        missed: "漏音",
        extra: "多余音",
      }[row.kind];
      const timing =
        row.residualMs === undefined
          ? "—"
          : `${signed(row.residualMs)}${row.rhythm === "early" ? " · 偏早" : row.rhythm === "late" ? " · 偏晚" : ""}`;
      for (const text of [
        row.sound ? `#${row.sound}` : "—",
        row.click
          ? `第 ${row.click} 次 · ${noteName(row.actualMidi)}`
          : "未点击",
        judgement,
        row.deltaMs === undefined ? "—" : signed(row.deltaMs),
        timing,
      ]) {
        const cell = document.createElement("td");
        cell.textContent = text;
        element.append(cell);
      }
      $("analysis-rows").append(element);
    }
  }
  $("analysis-note").textContent =
    `空白区域点击 ${diagnosis.emptyClicks} 次，不产生音频、不另扣分。音高与节奏诊断可同时发生；分数来自整体频谱相似度，各原因没有固定的独立扣分。节奏偏差已校正整体反应延迟，超过 ±120 ms 才标记。`;
}
function summary() {
  const maximum = tasks.length ? 100 * weightFor(current) : 0;
  const earned = results.reduce((sum, item) => sum + item.weightedPoints, 0);
  return {
    questionCount: 1,
    poolSize: tasks.length,
    completed: results.filter((item) => item.completed && !item.metrics.error)
      .length,
    answered: results.length,
    earned,
    maximum,
    score: maximum ? (earned / maximum) * 100 : 0,
  };
}
function renderSummary() {
  const total = summary();
  $("challenge-summary").hidden = false;
  $("total-score").textContent =
    `${total.earned.toFixed(1)} / ${total.maximum.toFixed(1)}`;
  $("total-completed").textContent =
    `${run?.difficulty ?? "随机单题"} · ${total.completed ? "本轮完成" : "本轮未完成"}`;
  $("total-description").textContent =
    `本轮随机抽取 1 题，音频相似度 ${total.score.toFixed(1)} / 100，按本题难度权重计分；未完成为 0 分。`;
  $("total-loss").textContent =
    `损失 ${(total.maximum - total.earned).toFixed(1)} 加权分`;
  const counts = { wrong: 0, missed: 0, extra: 0, early: 0, late: 0 };
  for (const item of results) {
    if (item.analysis.status === "complete")
      for (const key of Object.keys(counts)) counts[key] += item.analysis[key];
  }
  $("challenge-analysis").textContent =
    `完整作答中：错音 ${counts.wrong} 次、漏音 ${counts.missed} 次、多余音 ${counts.extra} 次、节奏偏早 ${counts.early} 次、偏晚 ${counts.late} 次。未完成 ${total.questionCount - total.completed} 题按 0 分计算。`;
  $("challenge-analysis-rows").replaceChildren();
  results.forEach((item) => {
    const row = document.createElement("tr");
    for (const text of [
      item.question,
      item?.completed && !item.metrics.error
        ? item.metrics.score.toFixed(1)
        : "0.0",
      `×${item.weight.toFixed(2)}`,
      (100 * item.weight - item.weightedPoints).toFixed(1),
      reasons(item),
    ]) {
      const cell = document.createElement("td");
      cell.textContent = text;
      row.append(cell);
    }
    $("challenge-analysis-rows").append(row);
  });
}
function nextQuestion() {
  if (phase !== "answered") return;
  void beginChallenge();
  $("game-dialog").scrollTop = 0;
}
async function replay() {
  if (phase !== "answered" || !run) return;
  setPhase("starting");
  try {
    await audio.ready();
    audio.stop();
    audio.playSamples(
      renderAudio(
        run.events.filter((event) => event.type === "key"),
        run.task.duration + 0.8,
      ),
    );
    setPhase("replaying");
    replayTimer = setTimeout(
      stopReplay,
      (run.task.duration + 0.8) * 1000 + 100,
    );
  } catch (error) {
    setPhase("answered");
    notify(error.message);
  }
}
function stopReplay() {
  clearTimeout(replayTimer);
  audio.stop();
  setPhase("answered");
}
async function exitGame() {
  if (["starting", "scoring", "loading"].includes(phase)) return;
  if (phase === "replaying") stopReplay();
  if (["countdown", "running"].includes(phase)) await finish(false);
  audio.stop();
  cancelAnimationFrame(animation);
  const total = summary();
  $("last-summary").hidden = false;
  $("last-score").textContent =
    `${total.earned.toFixed(1)} / ${total.maximum.toFixed(1)} 加权分`;
  $("last-count").textContent =
    `${run?.difficulty ?? "随机单题"} · ${total.completed ? "本轮完成" : "本轮未完成"}`;
  $("game-dialog").close();
  setPhase("closed");
}
function download(blob, filename) {
  const url = URL.createObjectURL(blob),
    link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
// 对外记录只包含题号、成绩及点击，不导出参考音符或内部题库。
function publicRecord(item) {
  const { task, start, ...record } = item;
  return record;
}
function exportJson(value, filename) {
  download(
    new Blob([JSON.stringify(value, null, 2)], { type: "application/json" }),
    filename,
  );
}
$("game-start").addEventListener("click", () => void beginChallenge());
$("start").addEventListener("click", () => void start());
$("stop").addEventListener("click", () => void finish(false));
$("next").addEventListener("click", nextQuestion);
$("exit-game").addEventListener("click", () => void exitGame());
$("game-dialog").addEventListener("cancel", (event) => {
  event.preventDefault();
  void exitGame();
});
$("replay").addEventListener("click", () => void replay());
$("replay-stop").addEventListener("click", stopReplay);
$("help").addEventListener("click", () => $("help-dialog").showModal());
$("close-help").addEventListener("click", () => $("help-dialog").close());
$("export-json").addEventListener("click", () => {
  if (run) exportJson(publicRecord(run), `${run.question}.json`);
});
$("export-response").addEventListener("click", () => {
  if (run)
    download(
      wavBlob(
        renderAudio(
          run.events.filter((event) => event.type === "key"),
          run.task.duration + 0.8,
        ),
      ),
      `${run.question}.wav`,
    );
});
$("export-challenge").addEventListener("click", () =>
  exportJson(
    { id: sessionId, ...summary(), results: results.map(publicRecord) },
    "challenge.json",
  ),
);
document.addEventListener("visibilitychange", () => {
  if (document.hidden && ["countdown", "running"].includes(phase)) {
    void finish(false);
    notify("页面离开前台，本题已停止。");
  }
  if (document.hidden && phase === "replaying") stopReplay();
});
if (
  window.top === window.self &&
  location.pathname.includes("/challenges/pianoecho/")
) {
  $("home-link").hidden = false;
  $("home-link").href =
    new URLSearchParams(location.search).get("lang") === "en"
      ? "../../index.html"
      : "../../index.zh.html";
}
makeKeyboard();
setPhase("closed");
