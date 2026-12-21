// A synthetic PCM endpoint probe. It does not record, retain, or play samples.
// AudioSocket type 16: 20 ms, 8 kHz, signed 16-bit mono.
const FRAME_MS = 20
const FRAME_BYTES = 320

function voiced(frame) {
  if (!Buffer.isBuffer(frame) || frame.length !== FRAME_BYTES) throw new TypeError('Expected 320-byte PCM frame')
  let sum = 0
  for (let i=0; i<frame.length; i+=2) sum += frame.readInt16LE(i) ** 2
  return sum > frame.length / 2 * 110 ** 2
}

export function endpointProbe({quietFrames=3}={}) {
  if (!Number.isInteger(quietFrames) || quietFrames < 1) throw new TypeError('quietFrames must be positive')
  let inputEnd, outputOnset, interruptionAt, mutedAt, silentStart, quietRun=0
  let inputAt=-Infinity, outputAt=-Infinity, priorOutputVoiced=false
  const verifyTime = (at, prior) => {
    if (!Number.isFinite(at) || at < prior) throw new TypeError('Frames need monotonic timestamps in milliseconds')
  }
  return {
    input(frame, at, {bargeIn=false}={}) {
      verifyTime(at,inputAt); inputAt=at
      if (!voiced(frame)) return
      inputEnd=at+FRAME_MS
      if (bargeIn && priorOutputVoiced && interruptionAt==null) interruptionAt=at
    },
    output(frame, at, {response=false}={}) {
      verifyTime(at,outputAt); outputAt=at
      const audible=voiced(frame)
      if (response && audible && outputOnset==null) outputOnset=at
      if (interruptionAt!=null && at>=interruptionAt && mutedAt==null) {
        if (audible) {silentStart=undefined;quietRun=0}
        else {
          if (silentStart==null) silentStart=at
          if (++quietRun>=quietFrames) mutedAt=silentStart
        }
      }
      priorOutputVoiced=audible
    },
    result() {
      return {
        pcmEndToFirstOutputMs: inputEnd==null || outputOnset==null ? null : outputOnset-inputEnd,
        pcmInterruptionToMuteMs: interruptionAt==null || mutedAt==null ? null : mutedAt-interruptionAt,
      }
    },
  }
}
