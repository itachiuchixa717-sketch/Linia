import {spawn} from 'node:child_process'
import {join} from 'node:path'
import {createInterface} from 'node:readline'
import {fileURLToPath} from 'node:url'
import {randomUUID} from 'node:crypto'

// Do not treat "не ... помогло" as a positive answer when a pause splits it.
// The timeout follows audio duration, not processor speed.
export function joinSpeech(){
  let pending=null,ms=0
  return (result,duration)=>{
    if(!pending){
      if(!result.final||! /^(?:мне |это |всё равно |все равно )?не$/i.test(result.text))return result
      pending=result;ms=0
      return {...result,final:false}
    }
    ms+=duration
    const first=pending
    if(result.final&&result.text){
      pending=null
      const continuation=/^(?:помог|работа|получ|заработ|решен|приход|открыва|звони|перезвони|перезванива|надо|могу|вижу|слыш|хочу)/i.test(result.text)
      return {...result,text:first.text+' '+result.text,
        uncertain:!!(first.uncertain||result.uncertain||!continuation||ms>4000)}
    }
    if(ms>=1700&&!result.text&&!result.speech||ms>=6500){
      pending=null
      return {...first,focus:result.focus,uncertain:true,trailingMs:null}
    }
    return {...result,final:false,text:[first.text,result.text].filter(Boolean).join(' ')}
  }
}

export function recognizer(idle=15000,onFailure){
  let child,timer,waiting,session,seq=0,joinFrames
  function close(){
    clearTimeout(timer)
    child?.kill()
    child=null;session=null
    waiting?.reject(Error('Recognition ended'))
    waiting=null
  }
  async function send(command){
    if(waiting)throw Error('Busy')
    clearTimeout(timer)
    timer=setTimeout(()=>{close();onFailure?.()},15000)
    timer.unref()
    return new Promise((resolve,reject)=>{
      waiting={resolve,reject}
      if(command)child.stdin.write(JSON.stringify(command)+'\n')
    })
  }
  async function handle({op,id,pcm,index,denoise=true,dual=true,focus=false,fast=false}){
    if(op==='stop'){
      if(session&&session===id)close()
      return {stopped:true}
    }
    if(op==='start'){
      if(session||waiting)return {busy:true}
      session=randomUUID()
      joinFrames=joinSpeech()
      seq=0
      const proc=spawn(join(process.env.LOCALAPPDATA,'LiniaLab','env','Scripts','python.exe'),
        ['-I','-X','utf8',fileURLToPath(new URL('voice.py',import.meta.url)),...(fast===true?['--fast']:[])],
        {windowsHide:true,stdio:['pipe','pipe','ignore']})
      child=proc
      const failed=()=>{if(child===proc){close();onFailure?.()}}
      proc.once('error',failed);proc.once('exit',failed);proc.stdin.on('error',failed)
      createInterface({input:proc.stdout}).on('line',line=>{
        if(child!==proc||!waiting)return
        try{
          const data=JSON.parse(line)
          if(data.error)throw Error()
          waiting.resolve(data)
          waiting=null
        }catch{failed()}
      })
      try{
        if(!(await send()).ready)throw Error()
        const features=await send({op,denoise:denoise!==false,dual:dual!==false,focus:focus===true})
        if(!features.ready)throw Error()
        clearTimeout(timer)
        timer=setTimeout(()=>{close();onFailure?.()},idle)
        timer.unref()
        return {id:session,vad:features.vad,denoise:features.denoise,dual:features.dual,focus:features.focus,fast:features.fast}
      }catch{failed();throw Error('Unavailable')}
    }
    if(op!=='chunk'||!session||id!==session||index!==seq||waiting||
       typeof pcm!=='string'||pcm.length>22000||!/^[a-zA-Z0-9+/]+={0,2}$/.test(pcm))throw Error('Invalid chunk')
    seq++
    const combine=joinFrames
    return combine(await send({op,pcm}),Buffer.byteLength(pcm,'base64')/32)
  }
  return {handle,close}
}
