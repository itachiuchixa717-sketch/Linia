class MonoCapture extends AudioWorkletProcessor {
  constructor(){
    super()
    this.block=new Int16Array(1600)
    this.offset=0
  }
  process(inputs){
    const channel=inputs[0]?.[0]
    if(channel){
      for(const sample of channel){
        this.block[this.offset++]=Math.round(32767*Math.min(1,Math.max(-1,sample)))
        if(this.offset===this.block.length){
          this.port.postMessage(this.block.buffer,[this.block.buffer])
          this.block=new Int16Array(1600)
          this.offset=0
        }
      }
    }
    return true
  }
}
registerProcessor('mono-capture',MonoCapture)
