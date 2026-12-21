import {voiceOnset} from '../phone.mjs'

const RATE=8000, FRAME=320

export function wave(frames, channels=1) {
  if(![1,2].includes(channels) || frames.some(f=>!Buffer.isBuffer(f)||f.length!==FRAME*channels))
    throw new TypeError('Expected complete 8 kHz PCM frames')
  const pcm=Buffer.concat(frames), header=Buffer.alloc(44)
  header.write('RIFF'); header.writeUInt32LE(pcm.length+36,4); header.write('WAVEfmt ',8)
  header.writeUInt32LE(16,16); header.writeUInt16LE(1,20); header.writeUInt16LE(channels,22)
  header.writeUInt32LE(RATE,24); header.writeUInt32LE(RATE*channels*2,28)
  header.writeUInt16LE(channels*2,32); header.writeUInt16LE(16,34)
  header.write('data',36); header.writeUInt32LE(pcm.length,40)
  return Buffer.concat([header,pcm])
}

const delta=(end,start)=>end==null||start==null?null:Math.round(end-start)

export function createCaseTrace(expected,limitFrames=4500) {
  const turns=Array.from({length:expected},(_,i)=>({turn:i+1}))
  const input=[], output=[]
  let lastAt=-Infinity
  return {
    add({input:a,output:b,clientTurn,outputTurn,at}){
      if(a.length!==FRAME||b.length!==FRAME||!Number.isFinite(at)||at<lastAt||input.length>=limitFrames)
        throw new TypeError('Unexpected or excessive loopback audio')
      lastAt=at
      input.push(Buffer.from(a)); output.push(Buffer.from(b))
      const q=turns[clientTurn-1], reply=turns[outputTurn-1]
      if(q&&voiceOnset(a)){q.start??=at; q.end=at+20}
      if(reply&&voiceOnset(b))reply.output??=at
    },
    finish(){
      const stereo=[], mixed=[]
      for(let f=0;f<input.length;f++){
        const pair=Buffer.alloc(FRAME*2), mix=Buffer.alloc(FRAME)
        for(let i=0;i<FRAME;i+=2){
          const a=input[f].readInt16LE(i), b=output[f].readInt16LE(i)
          pair.writeInt16LE(a,i*2); pair.writeInt16LE(b,i*2+2)
          mix.writeInt16LE(Math.max(-32768,Math.min(32767,a+b)),i)
        }
        stereo.push(pair); mixed.push(mix)
      }
      const metrics=turns.map(row=>({turn:row.turn, clientHeard:row.start!=null,
        firstSoundAtTestClientMs:delta(row.output,row.end)}))
      const values=metrics.map(t=>t.firstSoundAtTestClientMs)
        .filter(n=>Number.isFinite(n)&&n>=0).sort((a,b)=>a-b)
      const n=values.length, center=(n-1)/2
      return {audio:{input:wave(input), output:wave(output), stereo:wave(stereo,2), listen:wave(mixed)},metrics,
        summary:{scheduledTurns:expected, capturedFrames:input.length, durationSec:input.length/50, usableTimings:n,
          timingMissing:metrics.filter(m=>m.firstSoundAtTestClientMs==null).length,
          earlyOutput:metrics.filter(m=>m.firstSoundAtTestClientMs<0).length,
          p50Ms:n?(values[Math.floor(center)]+values[Math.ceil(center)])/2:null,
          p95Ms:n?values[Math.ceil(.95*n)-1]:null, maxMs:n?values[n-1]:null,
          within1s:values.filter(n=>n<=1000).length}}
    },
  }
}
