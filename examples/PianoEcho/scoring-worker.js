import { scoreRun } from "./scoring.js";
self.onmessage = ({ data }) => {
  try {
    self.postMessage({ result: scoreRun(data.song, data.events) });
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
