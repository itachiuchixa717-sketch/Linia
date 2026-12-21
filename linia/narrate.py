"""Offline Russian speech. Output mono WAV for the app or raw 8 kHz phone PCM."""
import sys, os, json, io, base64, wave
from pathlib import Path
root = Path(os.environ["LOCALAPPDATA"]) / "LiniaLab"
sys.path.insert(0,str(root / "piper-vits"))
import numpy as np
import sherpa_onnx as sh

directory = root / "piper-files" / "vits-piper-ru_RU-dmitri-medium"
vits=sh.OfflineTtsVitsModelConfig(model=str(next(directory.glob("*.onnx"))),
    tokens=str(directory / "tokens.txt"), data_dir=str(directory / "espeak-ng-data"))
settings=sh.OfflineTtsConfig(model=sh.OfflineTtsModelConfig(vits=vits,num_threads=2,provider="cpu"))
synth=sh.OfflineTts(settings)

def speak(job):
    output=synth.generate(job["text"],sid=0,speed=float(job["speed"]))
    samples=np.array(output.samples,dtype=np.float32)
    hz=output.sample_rate
    if not samples.size or samples.size>hz*150:
        raise ValueError()
    if job["phone"]:
        if hz>8000:
            samples=np.convolve(samples, [0.0625,0.25,0.375,0.25,0.0625], mode='same')
        samples=np.interp(np.arange(0,len(samples),hz/8000), np.arange(len(samples)), samples)
    pcm=(np.clip(samples,-1,1)*32767).astype("<i2").tobytes()
    if job["phone"]:
        return pcm
    buffer=io.BytesIO()
    with wave.open(buffer,"wb") as file:
        file.setnchannels(1)
        file.setsampwidth(2)
        file.setframerate(hz)
        file.writeframes(pcm)
    return buffer.getvalue()

for line in sys.stdin.buffer:
    try:
        print(base64.b64encode(speak(json.loads(line))).decode("ascii"),flush=True)
    except Exception:
        print("!",flush=True)
