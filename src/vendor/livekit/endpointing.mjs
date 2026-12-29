// SPDX-FileCopyrightText: 2024, 2026 LiveKit, Inc.
// SPDX-License-Identifier: Apache-2.0
// Adapted by OpenSkydive. Extracted ExpFilter and bundled the endpointing
// module with types removed. Source livekit/agents-js f45d63ad06d10bf97b0702e84aeb8836ee5d3f63
// agents/src/utils.ts and agents/src/voice/turn_config/endpointing.ts
class ExpFilter {
  #alpha;
  #min;
  #max;
  #filtered = void 0;
  constructor(alphaOrOpts, max) {
    if (typeof alphaOrOpts === "number") {
      this.#alpha = alphaOrOpts;
      this.#max = max;
      return;
    }
    this.#validateAlpha(alphaOrOpts.alpha);
    this.#alpha = alphaOrOpts.alpha;
    this.#filtered = alphaOrOpts.initial;
    this.#min = alphaOrOpts.minVal;
    this.#max = alphaOrOpts.maxVal;
  }
  reset(alphaOrOpts) {
    if (typeof alphaOrOpts === "object") {
      if (alphaOrOpts.alpha !== void 0) {
        this.#validateAlpha(alphaOrOpts.alpha);
        this.#alpha = alphaOrOpts.alpha;
      }
      if (alphaOrOpts.initial !== void 0) {
        this.#filtered = alphaOrOpts.initial;
      }
      if (alphaOrOpts.minVal !== void 0) {
        this.#min = alphaOrOpts.minVal;
      }
      if (alphaOrOpts.maxVal !== void 0) {
        this.#max = alphaOrOpts.maxVal;
      }
      return;
    }
    if (alphaOrOpts) {
      this.#alpha = alphaOrOpts;
    }
    this.#filtered = void 0;
  }
  apply(exp, sample) {
    if (this.#filtered !== void 0) {
      const a = this.#alpha ** exp;
      this.#filtered = a * this.#filtered + (1 - a) * sample;
    } else {
      this.#filtered = sample;
    }
    if (this.#max !== void 0 && this.#filtered > this.#max) {
      this.#filtered = this.#max;
    }
    if (this.#min !== void 0 && this.#filtered < this.#min) {
      this.#filtered = this.#min;
    }
    return this.#filtered;
  }
  get filtered() {
    return this.#filtered;
  }
  get value() {
    return this.#filtered;
  }
  set alpha(alpha) {
    this.#alpha = alpha;
  }
  #validateAlpha(alpha) {
    if (alpha <= 0 || alpha > 1) {
      throw new Error("alpha must be in (0, 1].");
    }
  }
}
const defaultEndpointingOptions = {
  mode: "fixed",
  minDelay: 500,
  maxDelay: 3e3,
  alpha: 0.9
};
const streamingEndpointingOptions = {
  mode: "fixed",
  minDelay: 300,
  maxDelay: 2500,
  alpha: 0.9
};
const AGENT_SPEECH_LEADING_SILENCE_GRACE_PERIOD = 250;
class BaseEndpointing {
  _minDelay;
  _maxDelay;
  _overlapping = false;
  constructor({ minDelay, maxDelay }) {
    this._minDelay = minDelay;
    this._maxDelay = maxDelay;
  }
  updateOptions({ minDelay, maxDelay }) {
    if (minDelay !== void 0) {
      this._minDelay = minDelay;
    }
    if (maxDelay !== void 0) {
      this._maxDelay = maxDelay;
    }
  }
  get minDelay() {
    return this._minDelay;
  }
  get maxDelay() {
    return this._maxDelay;
  }
  get overlapping() {
    return this._overlapping;
  }
  onStartOfSpeech(_startedAt, overlapping = false) {
    this._overlapping = overlapping;
  }
  onEndOfSpeech(_endedAt, _interruption) {
    this._overlapping = false;
  }
  onStartOfAgentSpeech(_startedAt) {
  }
  onEndOfAgentSpeech(_endedAt) {
  }
}
class DynamicEndpointing extends BaseEndpointing {
  #utterancePause;
  #utteranceStartedAt;
  #utteranceEndedAt;
  #agentSpeechStartedAt;
  #agentSpeechEndedAt;
  #agentSpeaking = false;
  #speaking = false;
  constructor({
    minDelay,
    maxDelay,
    alpha = 0.9
  }) {
    super({ minDelay, maxDelay });
    this.#utterancePause = new ExpFilter({
      alpha,
      initial: minDelay,
      minVal: minDelay,
      maxVal: maxDelay
    });
  }
  get minDelay() {
    return Math.min(this.#utterancePause.value ?? this._minDelay, this.maxDelay);
  }
  get betweenUtteranceDelay() {
    if (this.#utteranceStartedAt === void 0 || this.#utteranceEndedAt === void 0) {
      return 0;
    }
    return Math.max(0, this.#utteranceStartedAt - this.#utteranceEndedAt);
  }
  get betweenTurnDelay() {
    if (this.#agentSpeechStartedAt === void 0 || this.#utteranceEndedAt === void 0) {
      return 0;
    }
    return Math.max(0, this.#agentSpeechStartedAt - this.#utteranceEndedAt);
  }
  get immediateInterruptionDelay() {
    if (this.#utteranceStartedAt === void 0 || this.#agentSpeechStartedAt === void 0) {
      return [0, 0];
    }
    return [this.betweenTurnDelay, Math.abs(this.betweenUtteranceDelay - this.betweenTurnDelay)];
  }
  onStartOfAgentSpeech(startedAt) {
    if (!this.#agentSpeaking && this.#speaking && this.#utteranceStartedAt !== void 0 && this.#utteranceEndedAt !== void 0 && this.#utteranceEndedAt < this.#utteranceStartedAt) {
      this.#utteranceEndedAt = startedAt - 1;
    }
    this.#agentSpeechStartedAt = startedAt;
    this.#agentSpeechEndedAt = void 0;
    this.#agentSpeaking = true;
    this._overlapping = this.#speaking;
  }
  onEndOfAgentSpeech(endedAt) {
    if (this.#agentSpeaking) {
      this.#agentSpeechEndedAt = endedAt;
    }
    this.#agentSpeaking = false;
    this._overlapping = false;
  }
  onStartOfSpeech(startedAt, overlapping = false) {
    if (this._overlapping) {
      return;
    }
    this.#utteranceStartedAt = startedAt;
    this._overlapping = overlapping;
    this.#speaking = true;
  }
  onEndOfSpeech(endedAt, interruption) {
    if (interruption === false && this._overlapping) {
      if (this.#utteranceStartedAt === void 0 || this.#agentSpeechStartedAt === void 0 || Math.abs(this.#utteranceStartedAt - this.#agentSpeechStartedAt) >= AGENT_SPEECH_LEADING_SILENCE_GRACE_PERIOD) {
        this._overlapping = false;
        this.#speaking = false;
        this.#utteranceStartedAt = void 0;
        this.#utteranceEndedAt = void 0;
        return;
      }
    }
    const agentStillSpeaking = this.#agentSpeechStartedAt !== void 0 && this.#agentSpeechEndedAt === void 0;
    const betweenUtteranceDelay = this.betweenUtteranceDelay;
    if (this._overlapping || agentStillSpeaking) {
      const [turnDelay, interruptionDelay] = this.immediateInterruptionDelay;
      const isImmediateInterruption = interruptionDelay > 0 && interruptionDelay <= this.minDelay && turnDelay > 0 && turnDelay <= this.maxDelay && betweenUtteranceDelay > 0;
      if (isImmediateInterruption) {
        this.#utterancePause.apply(1, betweenUtteranceDelay);
      }
    } else {
      const noAgentSpeechAroundPause = this.#agentSpeechEndedAt === void 0 && this.#agentSpeechStartedAt === void 0;
      if (betweenUtteranceDelay > 0 && noAgentSpeechAroundPause) {
        this.#utterancePause.apply(1, betweenUtteranceDelay);
      }
    }
    this.#utteranceEndedAt = endedAt;
    if (!this.#agentSpeaking) {
      this.#agentSpeechStartedAt = void 0;
      this.#agentSpeechEndedAt = void 0;
    }
    this.#speaking = false;
    this._overlapping = false;
  }
  updateOptions({
    minDelay,
    maxDelay,
    alpha
  }) {
    if (minDelay !== void 0) {
      this._minDelay = minDelay;
      this.#utterancePause.reset({ initial: minDelay, minVal: minDelay });
    }
    if (maxDelay !== void 0) {
      this._maxDelay = maxDelay;
      this.#utterancePause.reset({ maxVal: maxDelay });
    }
    if (alpha !== void 0) {
      this.#utterancePause.reset({ alpha });
    }
  }
}
function createEndpointing(options) {
  if (options.mode === "dynamic") {
    return new DynamicEndpointing({
      minDelay: options.minDelay,
      maxDelay: options.maxDelay,
      alpha: options.alpha
    });
  }
  return new BaseEndpointing({ minDelay: options.minDelay, maxDelay: options.maxDelay });
}
export {
  BaseEndpointing,
  DynamicEndpointing,
  ExpFilter,
  createEndpointing,
  defaultEndpointingOptions,
  streamingEndpointingOptions
};
