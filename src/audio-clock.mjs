// Join two independent pipes by sample count, not arrival time. A gap invalidates
// the unfinished 60 ms detector window. Never synthesize a clock for legacy PCM.
export class AudioClock {
  #meta=[]
  #pcm=Buffer.alloc(0)
  #last
  #expected
  #detect
  constructor(emit,makeDetector){this.emit=emit;this.makeDetector=makeDetector}
  metadata(frame) {
    if(frame?.version!==1 || typeof frame.instance!=='string' || !frame.instance ||
      !Number.isSafeInteger(frame.seq) || frame.seq<1 ||
      !Number.isSafeInteger(frame.samples) || frame.samples<=0 || frame.samples>48000 ||
      !Number.isFinite(frame.startMs) || frame.startMs<0 || this.#meta.length>=128)
      throw Error('Unreliable audio clock')
    this.#meta.push(frame)
    return this.#drain()
  }
  pcm(chunk) {
    if(this.#pcm.length+chunk.length>384000)throw Error('Missing audio timestamps')
    this.#pcm=Buffer.concat([this.#pcm,chunk])
    return this.#drain()
  }
  #drain() {
    let ready=false
    while(this.#meta.length && this.#pcm.length>=this.#meta[0].samples*4){
      const frame=this.#meta.shift()
      const prev=this.#last
      if (prev && (frame.instance!==prev.instance || frame.seq!==prev.seq+1 || frame.startMs<=prev.startMs))
        throw Error('Audio capture changed')
      if (!prev || Math.abs(frame.startMs-this.#expected)>2) {
        this.#expected=frame.startMs
        this.#detect=this.makeDetector(event=>this.emit(event,{
          instance:frame.instance,seq:this.#last.seq,startMs:frame.startMs+event.onsetMs
        }))
      }
      this.#expected+=frame.samples/48
      this.#last=frame
      const bytes=frame.samples*4
      const buffer=this.#pcm
      this.#pcm=buffer.subarray(bytes)
      this.#detect(new Float32Array(buffer.buffer,buffer.byteOffset,frame.samples))
      ready=true
    }
    return ready
  }
}

export function sameRound(round,cue,frame) {
  return Boolean(round && cue && frame && round.scope && round.instance &&
    Number.isSafeInteger(round.pageRev) && Number.isSafeInteger(round.controlRev) &&
    Number.isFinite(round.startMs) && Number.isFinite(cue.startMs) && Number.isFinite(frame.observedMs) && round.scope===frame.scope &&
    round.instance===cue.instance && round.controlRev===frame.controlRev &&
    round.pageRev===frame.pageRev && cue.startMs>=round.startMs &&
    frame.observedMs>=cue.startMs && frame.observedMs-cue.startMs<=250)
}
