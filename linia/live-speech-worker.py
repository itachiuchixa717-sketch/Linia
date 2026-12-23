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
    else:
        raise ValueError('unsupported mode')
output({'ready':True})

def asr(cmd):
    raw=base64.b64decode(cmd['pcm'],validate=True)
    if len(raw)<8000 or len(raw)>384000 or len(raw)%2:
        raise ValueError('invalid utterance length')
    rec=KaldiRecognizer(model,16000)
    rec.SetWords(True)
    rows=[]
    for offset in range(0,len(raw),8000):
        if rec.AcceptWaveform(raw[offset:offset+8000]):
            rows.append(json.loads(rec.Result()))
    rows.append(json.loads(rec.FinalResult()))
    text=' '.join(r.get('text','') for r in rows).strip()
    words=[w for r in rows for w in r.get('result',[])]
    confidence=round(sum(w['conf'] for w in words)/len(words),3) if words else None
    alternate=''
    if dual is not None:
        try:
            stream=dual.create_stream()
            samples=np.frombuffer(raw,dtype='<i2')[::2].astype(np.float32)/32768
            stream.accept_waveform(8000,samples)
            stream.accept_waveform(8000,np.zeros(10560,dtype=np.float32))
            stream.input_finished()
            while dual.is_ready(stream):
                dual.decode_stream(stream)
            alternate=dual.get_result(stream).lower().strip()
        except Exception:
            alternate=''
    uncertain=not text or confidence is None or confidence<.78 or any(w['conf']<.55 for w in words)
    if alternate:
        # Even high-confidence recognition can lose a negation, number or key product word.
        # Show a confirmation prompt rather than silently choose one differing transcript.
        norm=lambda s: ' '.join(re.findall(r'[а-яa-z0-9]+',s.lower().replace('ё','е')))
        uncertain=uncertain or norm(text)!=norm(alternate)
    return {'text':text or alternate,'confidence':confidence,'uncertain':uncertain,'alternate':alternate,'dual':bool(dual)}

def tts(cmd):
    text=cmd['text']
    if not isinstance(text,str) or not text.strip() or len(text)>800:
        raise ValueError('invalid reply')
    with torch.inference_mode():
        audio=model.apply_tts(text=text,speaker='eugene',sample_rate=24000)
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
