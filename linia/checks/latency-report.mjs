import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'

const isMs = n => Number.isFinite(n) && n >= 0
const isSignedMs = Number.isFinite
const round = n => Math.round(n * 10) / 10

export function describe(samples, limitMs) {
  const values = [...samples].sort((a, b) => a - b)
  const n = values.length
  if (!n) return { count: 0, mean: null, p50: null, p95: null, atOrBelowTarget: null }
  const center = (n - 1) / 2
  return {
    count: n,
    mean: round(values.reduce((sum, n) => sum + n, 0) / n),
    p50: round((values[Math.floor(center)] + values[Math.ceil(center)]) / 2),
    p95: round(values[Math.ceil(n * .95) - 1]),
    atOrBelowTarget: values.filter(n => n <= limitMs).length,
  }
}

export function summarize(records, { targetMs = 1000, muteTargetMs = 250 } = {}) {
  if (!isMs(targetMs) || !isMs(muteTargetMs)) throw new TypeError('Targets must be finite nonnegative milliseconds')
  const turns = Array.isArray(records) ? records : records?.turns
  if (!Array.isArray(turns)) throw new TypeError('Expected a turn array or an object containing turns')
  const answers = turns.filter(t => t && typeof t === 'object' && !t.user && typeof t.route === 'string' && t.route !== 'Приветствие')
  const endToServer = answers.map(t => t.pauseMs).filter(isMs)
  const endToOutput = answers.map(t => t.endToOutputMs).filter(isSignedMs)
  const mute = turns.map(t => t?.interruptionMuteMs).filter(isMs)
  return {
    answerCount: answers.length,
    targetMs,
    serverEstimate: { ...describe(endToServer, targetMs), missing: answers.length - endToServer.length },
    capturedOutput: {
      ...describe(endToOutput, targetMs),
      missing: answers.length - endToOutput.length,
      startsBeforeSpeechEnds: endToOutput.filter(n => n < 0).length,
    },
    interruptions: {
      flaggedTurns: turns.filter(t => t?.interrupted === true).length,
      muteTargetMs,
      capturedMuteLatency: describe(mute, muteTargetMs),
    },
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [file] = process.argv.slice(2)
  if (!file) {
    console.error('Usage: node checks/latency-report.mjs <report.json>')
    process.exitCode = 2
  } else {
    try {
      console.log(JSON.stringify(summarize(JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''))), null, 2))
    } catch (e) {
      console.error(e.message)
      process.exitCode = 1
    }
  }
}
