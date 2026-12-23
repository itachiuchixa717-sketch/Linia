// Local, bounded energy endpoint for turn-taking; not a speech classifier.
// The owner explicitly activates microphone. Caller must stop feeding this
// helper during ASR/TTS and discard it when the live session stops.
export function createEndpoint({
  sampleRate, endSilenceMs=650, onsetMs=120, preRollMs=200,
  maxUtteranceMs=12000, noSpeechMs=10000, calibrationMs=160,
  postRollMs=160, minRms=.012, noiseRatio=2.8, onCommittedPCM=null
}={}){
  if(!Number.isFinite(sampleRate)||sampleRate<8000||sampleRate>96000)throw Error('invalid sample rate')
  const valid=(n,min,max)=>Number.isFinite(n)&&n>=min&&n<=max
  if(!valid(endSilenceMs,300,1500)||!valid(onsetMs,60,350)||!valid(preRollMs,80,500)||
     !valid(maxUtteranceMs,1000,12000)||!valid(noSpeechMs,1000,20000)||!valid(calibrationMs,0,500)||
     !valid(postRollMs,0,500)||postRollMs>endSilenceMs||!valid(minRms,.003,.08)||!valid(noiseRatio,1.5,5))
    throw Error('invalid endpoint parameters')
  const toSamples=ms=>Math.ceil(sampleRate*ms/1000)
  const onset=toSamples(onsetMs),pre=toSamples(preRollMs),max=toSamples(maxUtteranceMs)
  const end=toSamples(endSilenceMs),timeout=toSamples(noSpeechMs),calibration=toSamples(calibrationMs)
  const tail=toSamples(postRollMs), maxBlock=toSamples(500)
  let ring,ringSize,utterance,utteranceSize,heard,voiced,silence,noise,active,committed
  function reset(){
    ring=[];ringSize=0;utterance=[];utteranceSize=0;committed=0;heard=0;voiced=0;silence=0;noise=.003;active=false
  }
  reset()
  function trimFront(blocks,count,limit){
    let excess=count-limit
    while(excess>0&&blocks.length){
      if(blocks[0].length<=excess){excess-=blocks.shift().length}
      else{blocks[0]=blocks[0].slice(excess);excess=0}
    }
    return Math.min(count,limit)
  }
  // A growing silence can later be trimmed to post-roll. Never give the
  // streaming decoder any samples that the batch recognizer would discard.
  function commitPrefix(limit){
    if(!onCommittedPCM||limit<=committed)return
    let at=0
    for(const block of utterance){
      const end=at+block.length
      if(end>committed&&at<limit){
        onCommittedPCM(block.subarray(Math.max(0,committed-at),Math.min(block.length,limit-at)))
      }
      at=end
      if(at>=limit)break
    }
    committed=limit
  }
  function finish(reason){
    const limit=reason==='silence'?Math.min(max,utteranceSize-Math.max(0,silence-tail)):max
    commitPrefix(limit)
    const blocks=[];let remaining=limit
    for(const block of utterance){
      if(remaining<=0)break
      const part=block.length<=remaining?block:block.slice(0,remaining)
      blocks.push(part);remaining-=part.length
    }
    const silenceMs=reason==='silence'?Math.round(silence/sampleRate*1000):0
    reset()
    return {type:'utterance',blocks,reason,silenceMs}
  }
  function push(input){
    if(!(input instanceof Float32Array)||!input.length||input.length>maxBlock)throw Error('invalid PCM block')
    // Copy immediately: browser audio buffers are reused after each callback.
    const block=input.slice(),n=block.length
    let energy=0
    for(let i=0;i<n;i++){const value=Number.isFinite(block[i])?Math.max(-1,Math.min(1,block[i])):0;block[i]=value;energy+=value*value}
    const rms=Math.sqrt(energy/n)
    const threshold=Math.max(minRms,Math.min(.10,noise*noiseRatio+.002))
    const above=rms>=threshold
    if(!active){
      // Initial short background sample: only modest energy can establish
      // the adaptive noise baseline. Loud speech can still trigger immediately.
      const calibrating=heard<calibration&&rms<.03
      const isVoice=above&&!calibrating
      heard+=n
      ring.push(block);ringSize+=n
      ringSize=trimFront(ring,ringSize,pre+onset+maxBlock)
      if(!isVoice){
        voiced=0
        const rate=calibrating?.65:1-Math.exp(-n/(sampleRate*.65))
        noise=Math.max(.001,Math.min(.04,noise+(rms-noise)*rate))
      }else voiced+=n
      if(voiced>=onset){
        active=true;silence=0
        ringSize=trimFront(ring,ringSize,pre+voiced)
        utterance=ring;utteranceSize=ringSize;ring=[];ringSize=0
        commitPrefix(Math.min(max,utteranceSize))
        return {type:'speech'}
      }
      if(heard>=timeout){reset();return {type:'timeout'}}
      return null
    }
    utterance.push(block);utteranceSize+=n
    silence=above?0:silence+n
    if(utteranceSize>=max)return finish('max')
    if(silence>=end)return finish('silence')
    commitPrefix(Math.min(max,utteranceSize-Math.max(0,silence-tail)))
    return null
  }
  return {push,reset}
}
