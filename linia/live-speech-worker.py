"""Local-only bounded demo speech worker. No audio/transcript files, no network."""
import base64, contextlib, io, json, os, re, sys, wave
from pathlib import Path
MODE=sys.argv[1]
LAB=Path(sys.argv[2])
os.environ['CUDA_VISIBLE_DEVICES']=''
for key in ('OMP_NUM_THREADS','MKL_NUM_THREADS','OPENBLAS_NUM_THREADS','NUMEXPR_NUM_THREADS'):
    os.environ[key]='1'

def output(value):
    print(json.dumps(value,ensure_ascii=False),flush=True)

with contextlib.redirect_stdout(sys.stderr):
    if MODE=='asr':
        from vosk import Model, KaldiRecognizer, SetLogLevel
        SetLogLevel(-1)
        model=Model(str(LAB/'vosk-model-small-ru-0.22'))
        dual=None
        try:
            sys.path.insert(0,str(LAB/'piper-vits'))
            import numpy as np
            import sherpa_onnx
            dual=sherpa_onnx.OnlineRecognizer.from_t_one_ctc(tokens=str(LAB/'t-one'/'tokens.txt'),model=str(LAB/'t-one'/'model.onnx'),num_threads=1)
        except Exception:
            dual=None
    elif MODE=='tts':
        sys.path.append(str(LAB/'env'/'Lib'/'site-packages'))
        import torch
        torch.set_num_threads(1)
        torch.set_num_interop_threads(1)
        model=torch.package.PackageImporter(str(LAB/'sil56'/'v5_6_ru.pt')).load_pickle('tts_models','model')
        model.to(torch.device('cpu'))
        tts_warmed=False
    else:
        raise ValueError('unsupported mode')
output({'ready':True})

class ASRSession:
    """Incremental dual ASR. Stores only decoder state and <250ms pending PCM."""
    def __init__(self, strict_dual=False):
        self.strict_dual=strict_dual
        self.rec=KaldiRecognizer(model,16000)
        self.rec.SetWords(True)
        self.rows=[]
        self.pending=b''
        self.size=0
        self.stream=None
        if dual is not None:
            try: self.stream=dual.create_stream()
            except Exception:
                if self.strict_dual: raise

    def feed(self, raw):
        if not raw or len(raw)%2 or self.size+len(raw)>384000:
            raise ValueError('invalid audio chunk')
        previous_samples=self.size//2
        self.size+=len(raw)
        self.pending+=raw
        # Identical Vosk packet boundaries to the old complete-utterance path.
        while len(self.pending)>=8000:
            chunk,self.pending=self.pending[:8000],self.pending[8000:]
            if self.rec.AcceptWaveform(chunk): self.rows.append(json.loads(self.rec.Result()))
        if self.stream is not None:
            try:
                # Preserve global 16kHz -> 8kHz conversion phase across chunks.
                samples=np.frombuffer(raw,dtype='<i2')[previous_samples%2::2].astype(np.float32)/32768
                if len(samples): self.stream.accept_waveform(8000,samples)
                # Batch fallback retains the old feed-all, pad, finish, drain
                # order; only streaming sessions decode prior to finalization.
                if self.strict_dual:
                    while dual.is_ready(self.stream): dual.decode_stream(self.stream)
            except Exception:
                self.stream=None
                if self.strict_dual: raise

    def finish(self):
        if self.size<8000:
            raise ValueError('invalid utterance length')
        if self.pending and self.rec.AcceptWaveform(self.pending):
            self.rows.append(json.loads(self.rec.Result()))
        self.pending=b''
        self.rows.append(json.loads(self.rec.FinalResult()))
        text=' '.join(r.get('text','') for r in self.rows).strip()
        words=[w for r in self.rows for w in r.get('result',[])]
        confidence=round(sum(w['conf'] for w in words)/len(words),3) if words else None
        alternate=''
        if self.stream is not None:
            try:
                self.stream.accept_waveform(8000,np.zeros(10560,dtype=np.float32))
                self.stream.input_finished()
                while dual.is_ready(self.stream): dual.decode_stream(self.stream)
                alternate=dual.get_result(self.stream).lower().strip()
            except Exception:
                if self.strict_dual: raise
                alternate=''
        uncertain=not text or confidence is None or confidence<.78 or any(w['conf']<.55 for w in words)
        if alternate:
            # Even high-confidence recognition can lose a negation, number or key product word.
            norm=lambda s: ' '.join(re.findall(r'[а-яa-z0-9]+',s.lower().replace('ё','е')))
            uncertain=uncertain or norm(text)!=norm(alternate)
        return {'text':text or alternate,'confidence':confidence,'uncertain':uncertain,'alternate':alternate,'dual':bool(dual)}

active_stream=None
active_stream_id=None
def asr(cmd):
    global active_stream, active_stream_id
    op=cmd.get('op','batch')
    if op=='batch':
        active_stream=None
        active_stream_id=None
        raw=base64.b64decode(cmd['pcm'],validate=True)
        session=ASRSession()
        session.feed(raw)
        return session.finish()
    token=cmd.get('id')
    if not isinstance(token,str) or not re.fullmatch(r'[a-zA-Z0-9-]{8,80}',token):
        raise ValueError('invalid stream id')
    if op=='chunk':
        if active_stream is None:
            active_stream=ASRSession(strict_dual=True)
            active_stream_id=token
        if active_stream_id!=token: raise ValueError('stream busy')
        raw=base64.b64decode(cmd['pcm'],validate=True)
        active_stream.feed(raw)
        return {'received':active_stream.size}
    if op=='final':
        if active_stream is None or active_stream_id!=token: raise ValueError('no active stream')
        session=active_stream
        active_stream=None
        active_stream_id=None
        return session.finish()
    if op=='cancel':
        if active_stream_id==token:
            active_stream=None
            active_stream_id=None
        return {'cancelled':True}
    raise ValueError('invalid ASR operation')

def tts(cmd):
    global tts_warmed
    # Model loading does not execute the synthesis graph. An explicit prepare
    # request executes one harmless synthetic utterance using exactly the same
    # Silero voice/rate, then discards it. No audio or text is saved or played.
    if cmd.get('warmup') is True:
        if set(cmd)!= {'warmup'}:
            raise ValueError('invalid warmup request')
        if not tts_warmed:
            with torch.inference_mode():
                model.apply_tts(text='Проверяю готовность голосовой модели.',speaker='eugene',sample_rate=24000)
            tts_warmed=True
        return {'warmed':True}
    text=cmd['text']
    if not isinstance(text,str) or not text.strip() or len(text)>800:
        raise ValueError('invalid reply')
    with torch.inference_mode():
        audio=model.apply_tts(text=text,speaker='eugene',sample_rate=24000)
    tts_warmed=True
    pcm=(audio.detach().cpu().clamp(-1,1)*32767).to(torch.int16).numpy().astype('<i2').tobytes()
    if not pcm or len(pcm)>24000*2*90:
        raise ValueError('invalid rendered audio')
    buf=io.BytesIO()
    with wave.open(buf,'wb') as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(24000)
        wav.writeframes(pcm)
    return {'wav':base64.b64encode(buf.getvalue()).decode('ascii')}

for line in sys.stdin:
    try:
        if len(line)>530000:
            raise ValueError('oversize')
        cmd=json.loads(line)
        with contextlib.redirect_stdout(sys.stderr):
            reply=(asr if MODE=='asr' else tts)(cmd)
        output({'ok':True,**reply})
    except Exception:
        output({'ok':False,'error':'local-speech-failed'})
