# OpenSkydive demos

[Home](README.en.md) · [简体中文](demos.md) · [PianoEcho](#pianoecho) · [LiveClick](#liveclick) · [Browser](#browser-guidance) · [Games](#visual-tasks) · [Models](#model-browser) · [Retries](#retries) · [Offline evaluation](#offline-evaluation)

Each preview comes from the linked recording. Erupt combines macOS window recordings and shows the local demo address. Some early recordings show an older task panel.

[Evaluation notes in Chinese](benchmarks.md#录屏与核验) · [Floating result cards](https://github.com/aninstein/openskydive-desktop/blob/main/docs/guide.en.md#result-cards)

## PianoEcho

Listen to the question first. Each silent click records a key and a time. **At 01:25 the game replays the AI’s performance** using those recorded clicks.

[Watch the full run with audio · 02:13](media/pianoecho.mp4) · [Listen to the replay](media/pianoecho-replay.m4a) · [Scorecard](media/pianoecho-result.png) · [Run log](media/pianoecho-run.json)

Qwen3-VL read the rules, selected pitch matching and located the keyboard. The controller analyzed system audio and clicked with the native macOS pointer. All 32 notes matched on question 9 (hard). The game measured 73.6% spectral similarity before correcting for a 120 ms response delay. The corrected score was **99.3 / 100**, or 171.2 / 172.4 with difficulty weighting.

## Erupt

[From cloning the project to saving a form](media/erupt.mp4) · [Test setup](../examples/EruptLab/README.md) · [Sign in and verify the record after a restart](media/erupt-recheck.mp4)

![Saving a new record in the Erupt data dictionary](media/erupt.gif)

## LiveClick

[Full 15-round recording · 1:17](media/liveclick.mp4) · [Scorecard](media/liveclick-result.png) · [Gesture details](media/liveclick-gestures.png) · [Scoring rules](../examples/LiveClick/README.md)

This run scored **819/820 (99.9%)**. Eight click rounds covered 40 targets with 120 valid clicks, zero misses and a median time to first hit of 199 ms.

| Time | Task | Result |
| --- | --- | --- |
| 0:07 | Drag a watermelon along an S-curve to the end | 70/70 |
| 0:10 | Hold the ring for 1 second | 1.000 s |
| 0:32 and 1:00 | Drag to the end of a curved track | 100% both times |
| 0:47 | Release at the dashed line at 44% | 44.1%, 69/70 |
| 0:56 and 1:03 | Hold for 2 and 2.5 seconds | 2.002 s and 2.507 s |

The local Qwen3-VL 4B model chose the click strategy and timing parameters. A dedicated vision controller used practice screenshots, text recognition and pattern matching to locate targets. It detected tracks and dashed lines from the screen and sent macOS mouse events without reading answers from the page internals. This is one complete run. The controller is not part of the app.

## Browser guidance

[Find SwiftUI and Python documentation in Chrome · 32 seconds](media/browser.mp4)

![Highlighting the search box and opening SwiftUI documentation](media/browser.gif)

The first task used guided mode and the second used direct execution. Each started with a single request through the packaged `ask` entry point. The worker read Chrome accessibility controls, located the search button again after suggestions appeared and checked the destination. This local test did not go through Codex or Claude Code.

[See the on-screen guidance demo](https://github.com/aninstein/openskydive-desktop/blob/main/docs/README.en.md#on-screen-guidance) · [Watch the 27-second recording](https://github.com/aninstein/openskydive-desktop/raw/refs/heads/main/docs/media/guide.mp4)

## Visual tasks

[Match three words across windows · 13 seconds](media/visual-practice.mp4)

![LiveWord updates the target and buttons while the panel shows progress](media/visual-practice.gif)

After a request from the DSH Web panel, local Qwen3-VL 4B switched to LiveWord and selected SNOW, MOON and STAR until the window displayed `Round complete`. The replay pairs timed captures of the exercise window and the progress panel.

[Adjust an Orbit Lab drawing · 22 seconds](media/openskydive.mp4)

![The drawing changes with petal count, color and lighting](media/orbit.gif)

Qwen3-VL chose nine petals, celadon and a band of light. Each click changed an [Orbit Lab](../examples/OrbitLab) parameter and JavaScriptCore redrew the pattern. Clicks were restricted to the example window.

## Model browser

[Open native windows from the CLI · 19 seconds](media/catalog-tour.mp4)

![Refreshing recommendations, finding qwen3 in Ollama and opening Settings](media/catalog-tour.gif)

Run `openskydive config` to check installed models, refresh recommendations or copy the local path from the filename menu. Run `openskydive store` to open the vision model store. The demo Mac already had the 2B model installed. [Catalog and offline behavior](cli.en.md#recommended-models-and-the-ollama-store).

## Retries

[When suggestions move the search button · 70 seconds](media/browser-retries.mp4)

![Submitting with Return after the search button moved](media/browser-retries.gif)

This early recording combines separate tasks. Search suggestions moved the button and interrupted the original click. A separate instruction to press Return opened the results. The video also shows repeated attempts and missing speech permissions.

## Offline evaluation

[Conversation, interruption and two page layouts · 68 seconds with narration](media/offline-review.mp4)

![Finding fields and buttons in book search and package tracking layouts](media/offline-review.gif)

This test replayed speech recognition events and used simulated control trees to check how the local model handled different layouts. Live microphone interruption and clicks on real pages require separate tests. [Test conditions in Chinese](realtime.md).
