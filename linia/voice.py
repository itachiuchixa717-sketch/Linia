"""Local PCM recognition worker. Audio and transcripts never go to disk."""
import base64
import json
import os
import sys
import re
from pathlib import Path
from vosk import Model, KaldiRecognizer, SetLogLevel

SetLogLevel(-1)
root=Path(os.environ["LOCALAPPDATA"])/"LiniaLab"
short_model=root/"vosk-linia-short-turns"
fast="--fast" in sys.argv and (short_model/"am/final.mdl").is_file()
if fast:
    try:
        model=Model(str(short_model))
    except Exception:
        fast=False
if not fast:
    model=Model(str(root/"vosk-model-small-ru-0.22"))
assets=root/"audio-packages"
sys.path.insert(0,str(root/"piper-vits"))
try:
    import numpy as np
    import sherpa_onnx as sh
except (ImportError,OSError):
    sh=None

def voice_detector():
    if sh is None or not (assets/"silero_vad.onnx").is_file():
        return None
    cfg=sh.VadModelConfig()
    cfg.silero_vad.model=str(assets/"silero_vad.onnx")
    cfg.silero_vad.threshold=.55
    cfg.silero_vad.min_speech_duration=.095
    cfg.silero_vad.min_silence_duration=.19
    cfg.silero_vad.max_speech_duration=12
    return sh.VoiceActivityDetector(cfg,20) if cfg.validate() else None

def noise_filter():
    if sh is None or not (assets/"dpdfnet2.onnx").is_file():
        return None
    cfg=sh.OnlineSpeechDenoiserConfig()
    cfg.model.dpdfnet.model=str(assets/"dpdfnet2.onnx")
    cfg.model.num_threads=1
    return sh.OnlineSpeechDenoiser(cfg) if cfg.validate() else None

def optional(create):
    try:
        return create()
    except Exception:
        return None

class CallerFocus:
    """Keep only a few seconds of this call in memory. Never save a speaker profile."""
    def __init__(self):
        sys.path[:0]=[str(root/"e5-lib"),str(assets/"voxlock-1.3.1-py3-none-any.whl")]
        from voxlock.core import VoxLock
        self.net=VoxLock(model_dir=root/"voxlock-v2",threads=2)
        self.sample=bytearray()
        self.candidate=bytearray()
        self.stream=None
        self.slow=0
        self.retries=0

    def push(self,raw):
        if self.stream is None:
            samples=np.frombuffer(raw,dtype='<i2').astype(np.float32)
            if np.mean(samples*samples)>320**2:
                self.candidate.extend(raw)
                del self.candidate[:-160000]
            return raw
        from time import perf_counter
        started=perf_counter()
        x=np.frombuffer(raw,dtype='<i2').astype(np.float32)/32768
        y=self.stream.push(x,frames_per_run=10)
        if not np.isfinite(y).all():
            raise ValueError()
        self.slow=max(0,self.slow+(1 if perf_counter()-started>len(x)/16000 else -1))
        if self.slow>=4:
            raise RuntimeError("Audio backlog")
        return (np.clip(y,-1,1)*32767).astype('<i2').tobytes()

    def observe(self,valid):
        if self.stream is not None:
            self.retries=0 if valid else self.retries+1
            if self.retries>=2:
                raise ValueError("Unreliable separation")
            return
        if valid:
            self.sample.extend(self.candidate)
        self.candidate.clear()
        if len(self.sample)>=96000:
            reference=np.frombuffer(self.sample,dtype='<i2').astype(np.float32)/32768
            self.stream=self.net.stream(reference)
            self.sample.clear()

class SecondListener:
    """Decode independently of the DPDFNet noise filter."""
    def __init__(self):
        self.rec=sh.OnlineRecognizer.from_t_one_ctc(tokens=str(root/'t-one'/'tokens.txt'),
            model=str(root/'t-one'/'model.onnx'),num_threads=2)
        self.reset()

    def reset(self):
        self.stream=self.rec.create_stream()
        self.frames=0

    def add(self,raw):
        samples=np.frombuffer(raw,dtype='<i2')[::2].astype(np.float32)/32768
        self.frames+=len(samples)
        self.stream.accept_waveform(8000,samples)
        while self.rec.is_ready(self.stream):
            self.rec.decode_stream(self.stream)
        if self.frames>8000*30:
            self.reset()

    def finish(self):
        # Flush the right context of the last streaming chunk in memory.
        # No wall-clock wait, microphone reads or changes to VAD timestamps.
        self.stream.accept_waveform(8000,np.zeros(10560,dtype=np.float32))
        self.stream.input_finished()
        while self.rec.is_ready(self.stream):
            self.rec.decode_stream(self.stream)
        text=self.rec.get_result(self.stream).lower().strip()
        self.reset()
        return text

def second_listener():
    if sh is not None and (root/'t-one'/'tokens.txt').is_file() and (root/'t-one'/'model.onnx').is_file():
        return SecondListener()

# Normalized, ordered anchors prevent one model's high confidence from masking
# a lost site/device/network or a change in which result was negated.
_NETWORK_ANCHORS = re.compile(
    r"\b(?:(?P<site>сайт[а-я]*)|(?P<phone>телефон[а-я]*|смартфон[а-я]*)"
    r"|(?P<computer>компьютер[а-я]*|ноутбук[а-я]*)"
    r"|(?P<mobile>мобильн[а-я]*|сотов[а-я]*)"
    r"|(?P<home>домашн[а-я]*)"
    r"|(?P<wifi>wi[\s\-‐‑–]*fi|вай[\s\-‐‑–]*фай)"
    r"|(?P<network>сет[ьи]|сетью|сетях|интернет[а-я]*)"
    r"|(?P<negative>не|нет)|(?P<opens>открыва[а-я]*|загружа[а-я]*)"
    r"|(?P<works>работа[а-я]*|заработа[а-я]*))\b"
)

def network_anchors(text):
    return tuple(m.lastgroup for m in _NETWORK_ANCHORS.finditer(text))

def reconcile(text,alternative,confidence,uncertain):
    if alternative is None:
        return text,uncertain
    clean=lambda s: ' '.join(s.lower().replace("ё","е").split())
    a,b=clean(text),clean(alternative)
    if a==b:
        return text,False
    if not b:
        return text,True
    # Keep a high-confidence introductory "да" when the other model
    # only loses its leading consonant. Never strip a negation.
    first,_,tail=a.partition(' ')
    if (confidence or 0)>=.9 and first=='да' and tail and b in (tail,'а '+tail,'я '+tail):
        return text,False
    # Disagreement on a short decision, a number or a negation is material.
    critical=r'(?:^| )(?:да|нет|не|решена|помогло|заработало|получилось|работает|перезвоните|звоните|включить|отключить|[0-9]+)(?= |$)'
    # A missing spoken digit or a different device changes the action even
    # when most of the sentence is identical.
    details=r'\b(?:ноль|нуль|один|одна|два|две|три|четыре|пять|шесть|семь|восемь|девять|десять|одиннадцать|двенадцать|[а-я]+надцать|двадцать|тридцать|сорок|[а-я]+десят|девяносто|сто|двести|триста|четыреста|[а-я]+сот|тысяч[аиу]?|никогда|нельзя|без|только|все|всех|браузер[ае]?|телефон[ае]?|почт[аеу]|ноутбук[ае]?)\b'
    if re.findall(critical,a)!=re.findall(critical,b) or re.findall(details,a)!=re.findall(details,b):
        if re.search(r'(?:^| )не (?:помог|звон|перезвон|перезванива|работа|заработ|получ|решен)',a):
            return text,True
        return alternative,True
    # A speech-recognition score is not a factual confidence score. Treat
    # network evidence conflicts as provisional even with high word overlap.
    na,nb=network_anchors(a),network_anchors(b)
    if ({'site','network','home','mobile','wifi'} & set(na+nb)) and na!=nb:
        # Keep the hypothesis with more explicit network evidence so the
        # planner can ask for confirmation, but do not assert that fact.
        context={'site','network','home','mobile','wifi','phone','computer'}
        return (text if len(context.intersection(na))>=len(context.intersection(nb)) else alternative),True
    shared=len(set(a.split()) & set(b.split()))
    if shared>=max(1,max(len(a.split()),len(b.split()))*.6):
        return alternative,uncertain and (confidence or 0)<.6
    return alternative,True

def process(raw):
    global detector,denoiser,filter_frames
    speech=None
    if detector is None and denoiser is None:
        return raw,speech
    audio=np.frombuffer(raw,dtype="<i2").astype(np.float32)/32768
    if denoiser is not None:
        try:
            clean=np.asarray(denoiser.run(audio,16000).samples,dtype=np.float32)
            if not np.isfinite(clean).all():
                raise ValueError()
            # Run continuously for filter state, use its output only when
            # several short frames have a high, fairly steady noise floor.
            n=len(audio)//160
            if n>=4:
                blocks=audio[:160*n].reshape(-1,160)
                rms=np.sqrt(np.mean(blocks**2,axis=1))
                crossing=np.mean(blocks[:,1:]*blocks[:,:-1]<0,axis=1)
                high=(rms>.009)&(crossing>.16)
                if high.sum()>=max(3,n//3) and np.percentile(rms,20)>.008:
                    filter_frames=7
            if np.count_nonzero(audio==0)>.12*len(audio):
                filter_frames=0
            if filter_frames and len(clean):
                filter_frames-=1
                audio=clean
                raw=(np.clip(clean,-1,1)*32767).astype('<i2').tobytes()
        except Exception:
            denoiser=None
    if detector is not None and len(audio):
        try:
            detector.accept_waveform(audio)
            speech=bool(detector.is_speech_detected())
            while not detector.empty():
                detector.pop()
        except Exception:
            detector=None
    return raw,speech

def respond(**data):
    print(json.dumps(data),flush=True)

recognizer=None
focus=None
focus_mode=None
def focus_step(fn,value):
    global focus,focus_mode
    try:
        result=getattr(focus,fn)(value)
        focus_mode='active' if focus.stream is not None else 'waiting'
        return result
    except Exception:
        focus=None
        focus_mode='fallback'
        return value

respond(ready=True)
for command in sys.stdin.buffer:
    try:
        job=json.loads(command)
        if job["op"]=="start":
            recognizer=KaldiRecognizer(model,16000)
            recognizer.SetWords(True)
            samples_seen=0
            detector=optional(voice_detector)
            denoiser=optional(noise_filter) if job.get('denoise',True) else None
            second=optional(second_listener) if job.get('dual',True) else None
            requested=job.get("focus") is True
            focus=optional(CallerFocus) if requested and second is not None else None
            focus_mode='waiting' if focus else ('fallback' if requested else None)
            filter_frames=0
            respond(ready=True,vad=detector is not None,denoise=denoiser is not None,dual=second is not None,focus=focus_mode,fast=fast)
        elif job["op"]=="stop":
            recognizer=focus=None
            respond(stopped=True)
        elif job["op"]=="chunk" and recognizer is not None:
            raw=base64.b64decode(job['pcm'],validate=True)
            if not (0<len(raw)<=16000) or len(raw)%2:
                raise ValueError()
            if focus is not None:
                raw=focus_step('push',raw)
                if not raw:
                    respond(text='',final=False,focus=focus_mode)
                    continue
            if second is not None:
                try:
                    second.add(raw)
                except Exception:
                    second=None
            raw,speech=process(raw)
            samples_seen+=len(raw)//2
            if raw and recognizer.AcceptWaveform(raw):
                result=json.loads(recognizer.Result())
                text=result.get('text','').strip()
                words=[x.get('conf',0) for x in result.get('result',[])]
                # Vosk timestamps are relative to the beginning of this stream.
                # Discard implausible offsets instead of guessing at a latency.
                last_word=result['result'][-1].get('end') if words else None
                trailing=round(samples_seen/16-last_word*1000) if last_word is not None else None
                if trailing is not None and not 0<=trailing<=3000:
                    trailing=None
                confidence=round(sum(words)/len(words),3) if words else None
                uncertain=bool(text and (not words or confidence<.76 or min(words)<.43))
                alt=None
                if second is not None:
                    try:
                        alt=second.finish()
                    except Exception:
                        second=None
                chosen,uncertain=reconcile(text,alt,confidence,uncertain)
                if focus is not None:
                    focus_step('observe',bool(chosen and not uncertain and alt and (confidence or 0)>=.76))
                respond(text=chosen,final=True,speech=speech,confidence=confidence,uncertain=uncertain,
                        disagreement=alt is not None and alt!=text,dual=second is not None,focus=focus_mode,trailingMs=trailing)
            else:
                respond(text=json.loads(recognizer.PartialResult())['partial'].strip(),final=False,speech=speech,focus=focus_mode)
        else:
            respond(error=True)
    except (ValueError,TypeError,KeyError,RuntimeError):
        respond(error=True)
