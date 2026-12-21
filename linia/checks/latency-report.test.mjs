import test from 'node:test'
import assert from 'node:assert/strict'
import { summarize } from './latency-report.mjs'

test('historic server sample reports percentiles, missing count and target failures', () => {
  const turns = [1300, 1625, 1831, 1301, null].map(pauseMs => ({route: 'Диагностика', pauseMs}))
  const result = summarize([{route: 'Приветствие', interrupted: true}, {user:true, pauseMs:10}, ...turns])
  assert.deepEqual(result.serverEstimate, {count:4, mean:1514.3, p50:1463, p95:1831, atOrBelowTarget:0, missing:1})
  assert.equal(result.capturedOutput.count, 0)
  assert.equal(result.capturedOutput.missing, 5)
  assert.equal(result.interruptions.flaggedTurns, 1)
  assert.equal(result.interruptions.capturedMuteLatency.count, 0)
})

test('captured output and mute delay stay separate from server approximation', () => {
  const result = summarize({turns:[
    {route:'Диагностика', pauseMs:800, endToOutputMs:1000, interrupted:true, interruptionMuteMs:220},
    {route:'Уточнение', pauseMs:1001, endToOutputMs:1200, interruptionMuteMs:300},
    {route:'Уточнение', endToOutputMs:-50, interruptionMuteMs:-1},
  ]})
  assert.equal(result.serverEstimate.atOrBelowTarget, 1)
  assert.equal(result.capturedOutput.startsBeforeSpeechEnds, 1)
  assert.equal(result.capturedOutput.atOrBelowTarget, 2)
  assert.equal(result.interruptions.capturedMuteLatency.p95, 300)
  assert.equal(result.interruptions.capturedMuteLatency.atOrBelowTarget, 1)
})

test('unmeasured delays are null, not zero or a passing result', () => {
  const result = summarize([{route:'Уточнение', pauseMs:'420', endToOutputMs:NaN}])
  assert.equal(result.serverEstimate.p95, null)
  assert.equal(result.capturedOutput.atOrBelowTarget, null)
  assert.equal(result.serverEstimate.missing, 1)
  assert.throws(() => summarize({other: []}), /Expected/)
})

test('returns only metrics, never recorded transcript or identifiers', () => {
  const json = JSON.stringify(summarize([{route:'Библиотека', text:'CUSTOMER_TEXT', contact:'CUSTOMER_ID', pauseMs:105}]))
  assert.doesNotMatch(json, /CUSTOMER_TEXT|CUSTOMER_ID|Библиотека/)
})
