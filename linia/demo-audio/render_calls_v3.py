import os, sys, json, time, wave, hashlib, re
from pathlib import Path
from difflib import SequenceMatcher
os.environ.update(OMP_NUM_THREADS="1", OPENBLAS_NUM_THREADS="1", MKL_NUM_THREADS="1", CUDA_VISIBLE_DEVICES="")
lab=Path(os.environ["LOCALAPPDATA"])/"LiniaLab"
sys.path.extend([str(lab/"env"/"Lib"/"site-packages"),str(lab/"piper-vits")])
import torch
torch.set_num_threads(1)
torch.set_num_interop_threads(1)
import numpy as np
import sherpa_onnx as sh

def init():
    sil=torch.package.PackageImporter(str(lab/"sil56"/"v5_6_ru.pt")).load_pickle("tts_models","model")
    sil.to(torch.device("cpu"))
    d=lab/"piper-files"/"vits-piper-ru_RU-dmitri-medium"
    vits=sh.OfflineTtsVitsModelConfig(model=str(next(d.glob("*.onnx"))),tokens=str(d/"tokens.txt"),data_dir=str(d/"espeak-ng-data"))
    piper=sh.OfflineTts(sh.OfflineTtsConfig(model=sh.OfflineTtsModelConfig(vits=vits,num_threads=1,provider="cpu")))
    return sil,piper

rate=24000
def pronounce(text):
    # Transliterate abbreviations and model names for intelligible Russian speech;
    # leave the original workflow text intact in the report.
    return text.replace('Toyota Corolla','Тойота Королла').replace('Kia K5','Киа ка пять').replace('СТС','эс тэ эс').replace('CRM','си эр эм').replace('Т-Банк','Тэ-банк').replace('Т‑Банк','Тэ-банк')

def render(sil,piper,text,role,caseidx):
    # All text originates directly from the actual workflow report.
    # No attempts to imitate a person. Both voices are existing synthetic stock TTS.
    t=time.monotonic()
    speak_text=pronounce(text)
    if role=="operator" or (role=="client" and caseidx==2):
        speaker="eugene" if role=="operator" else "kseniya"
        with torch.inference_mode():
            y=sil.apply_tts(text=speak_text,speaker=speaker,sample_rate=rate)
        y=y.detach().cpu().numpy().astype(np.float32)
    elif role=="client":
        # Male client voice in cases 001 and 003.
        q=piper.generate(speak_text,sid=0,speed=1.0)
        y=np.asarray(q.samples,dtype=np.float32)
        sr=q.sample_rate
        if sr!=rate:
            y=np.interp(np.arange(round(len(y)*rate/sr))*sr/rate,np.arange(len(y)),y).astype(np.float32)
    else:
        raise ValueError(f"Unknown speaker {role}")
    if not len(y) or not np.isfinite(y).all(): raise ValueError("Invalid generated samples")
    peak=np.max(np.abs(y))
    if peak<0.0005: raise ValueError("Silent generated speech")
    active=np.flatnonzero(np.abs(y)>max(.001,peak*.012))
    if not len(active): raise ValueError("No speech activity")
    y=y[max(0,active[0]-int(.05*rate)):min(len(y),active[-1]+int(.10*rate)+1)].copy()
    rms=float(np.sqrt(np.mean(y*y)))
    y*=min(.078/max(rms,1e-8),.88/max(float(np.max(np.abs(y))),1e-8),2.5)
    n=min(round(.008*rate),len(y)//2)
    if n: ramp=np.linspace(0,1,n,dtype=np.float32); y[:n]*=ramp; y[-n:]*=ramp[::-1]
    result=(y,round(time.monotonic()-t,4))
    return result

def asr_batch(calls):
    from vosk import Model, KaldiRecognizer, SetLogLevel
    SetLogLevel(-1)
    model=Model(str(lab/"vosk-model-small-ru-0.22"))
    def normalize(s):
        return " ".join(re.sub(r"[^a-zA-Zа-яА-ЯёЁ0-9 ]"," ",s.lower().replace("ё","е")).split())
    for call in calls:
        for seg in call["segments"]:
            y=seg.pop("_samples")
            x=np.interp(np.arange(round(len(y)*16000/rate))*rate/16000,np.arange(len(y)),y)
            pcm=(np.clip(x,-1,1)*32767).astype("<i2").tobytes()
            a=KaldiRecognizer(model,16000)
            texts=[]
            for pos in range(0,len(pcm),8000):
                if a.AcceptWaveform(pcm[pos:pos+8000]): texts.append(json.loads(a.Result()).get("text",""))
            texts.append(json.loads(a.FinalResult()).get("text",""))
            heard=" ".join(t for t in texts if t).strip()
            seg["offline_vosk_recognized"]=heard
            seg["offline_vosk_text_similarity"]=round(SequenceMatcher(None,normalize(seg["text"]),normalize(heard)).ratio(),3)
    return calls

def main():
    if len(sys.argv)!=3: raise SystemExit("usage: render_calls.py WORKFLOW.json OUTDIR")
    inp,out=Path(sys.argv[1]),Path(sys.argv[2])
    raw=inp.read_bytes()
    reports=json.loads(raw)
    assert isinstance(reports,list) and len(reports)>=2
    assert all(r.get("turns") and r.get("card") for r in reports)
    out.mkdir(parents=True,exist_ok=True)
    t0=time.monotonic()
    sil,piper=init()
    startup=round(time.monotonic()-t0,3)
    calls=[]
    for j,c in enumerate(reports,1):
        pieces=[np.zeros(round(.18*rate),dtype=np.float32)]
        count=len(pieces[0]); segs=[]
        role_prev=None
        for i,z in enumerate(c["turns"]):
            role,text=z["speaker"],z["text"]
            assert isinstance(text,str) and text.strip() and role in ("client","operator")
            if role_prev:
                gap=.30 if role!=role_prev else .17
                silence=np.zeros(round(gap*rate),dtype=np.float32)
                pieces.append(silence); count+=len(silence)
            y,wall=render(sil,piper,text,role,j)
            pieces.append(y)
            segs.append({"sequence":i+1,"speaker":role,"text":text,"tts_text":pronounce(text),"voice":"Silero v5.6 eugene" if role=="operator" else ("Silero v5.6 kseniya" if j==2 else "Piper Dmitri"),"source":z.get("source"),"start_s":round(count/rate,3),"end_s":round((count+len(y))/rate,3),"tts_wall_s":wall,"_samples":y})
            count+=len(y)
            role_prev=role
            print(f"Rendered case {j} turn {i+1}: {role}, {len(y)/rate:.2f}s, wall {wall:.3f}s",flush=True)
        pieces.append(np.zeros(round(.25*rate),dtype=np.float32))
        y=np.concatenate(pieces)
        p=out/f"LINIA-AUTOLOAN-CALL-{j:02d}.wav"
        pcm=(np.clip(y,-1,1)*32767).astype("<i2")
        with wave.open(str(p),"wb") as w:
            w.setparams((1,2,rate,len(pcm),"NONE","not compressed"))
            w.writeframes(pcm.tobytes())
        with wave.open(str(p),"rb") as w:
            assert w.getnframes()==len(pcm) and w.getframerate()==rate and w.getnchannels()==1
            q=np.frombuffer(w.readframes(w.getnframes()),dtype="<i2")
            assert np.array_equal(q,pcm) and len(q)>rate
        calls.append({"caseId":c["caseId"],"name":c["name"],"file":p.name,"duration_s":round(len(y)/rate,3),"turn_count":len(segs),"segments":segs,"crm_card":c["card"],"sha256":hashlib.sha256(p.read_bytes()).hexdigest(),"peak_fs":round(float(np.max(np.abs(pcm.astype(float))))/32768,5),"clipped_samples":int(np.count_nonzero(np.abs(pcm.astype(float))>=32767))})
    try: calls=asr_batch(calls)
    except Exception as e:
        print("Offline ASR check failed",repr(e))
        for c in calls:
            for s in c["segments"]: s.pop("_samples",None)
    result={"classification":"PRERECORDED TWO-ROLE SYNTHETIC WORKFLOW DEMONSTRATION. Text workflow ran, TTS rendered its exact ordered turns. CRM cards are synthetic workflow output. No live call, ASR-to-bot loopback, real CRM, approval, offers or payments; no end-to-end latency proof.","voices":{"operator":"Silero v5.6 RU (stock eugene)","client":"Piper ru_RU-dmitri-medium; Silero kseniya in case 002 (female customer)","compute":"CPU only; each model limited to one thread"},"workflow_report_sha256":hashlib.sha256(raw).hexdigest(),"model_init_s":startup,"render_batch_time_s":round(time.monotonic()-t0,3),"calls":calls}
    (out/"audio-report.json").write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding="utf-8")
    print("DONE",[(c["file"],c["duration_s"],c["turn_count"],c["clipped_samples"]) for c in calls],flush=True)

if __name__=="__main__":main()
