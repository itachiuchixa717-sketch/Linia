"""Dependency-free integration of TTS worker JSON with a mock model.
No actual neural inference, hardware latency, or audio quality claim.
"""
import base64
import contextlib
import io
import json
from pathlib import Path
import runpy
import sys
import types
import unittest
from unittest.mock import patch
import wave

WORKER=Path(__file__).resolve().parents[1]/"live-speech-worker.py"

class Audio:
    def detach(self): return self
    def cpu(self): return self
    def clamp(self,*args): return self
    def __mul__(self,_): return self
    def to(self,_): return self
    def numpy(self): return self
    def astype(self,_): return self
    def tobytes(self): return b"\x10\x00"*2400

class Model:
    def __init__(self): self.calls=[]
    def to(self,device): assert device=="cpu"
    def apply_tts(self,**params): self.calls.append(params);return Audio()

def worker(input_commands):
    model=Model()
    torch=types.ModuleType("torch")
    torch.package=types.SimpleNamespace(PackageImporter=lambda _:types.SimpleNamespace(load_pickle=lambda *_:model))
    torch.set_num_threads=lambda count:assert_one(count)
    torch.set_num_interop_threads=lambda count:assert_one(count)
    torch.device=lambda name:name
    torch.inference_mode=contextlib.nullcontext
    torch.int16="int16"
    incoming=io.StringIO("\n".join(json.dumps(command,ensure_ascii=False) for command in input_commands))
    outgoing=io.StringIO()
    with patch.dict(sys.modules,{"torch":torch}),patch.object(sys,"argv",[str(WORKER),"tts","irrelevant-fake-lab"]),patch.object(sys,"stdin",incoming),contextlib.redirect_stdout(outgoing):
        runpy.run_path(str(WORKER),run_name="__main__")
    return model.calls,[json.loads(row) for row in outgoing.getvalue().splitlines()]

def assert_one(count): assert count==1

class TestWarmup(unittest.TestCase):
    def test_explicit_warmup_once_without_audio_then_normal_reply(self):
        text="Это реальный ответ из учебной методички."
        calls,rows=worker([{"warmup":True},{"warmup":True},{"text":text},{"warmup":True}])
        self.assertEqual(len(calls),2)
        self.assertEqual(rows[0],{"ready":True})
        self.assertEqual(rows[1],{"ok":True,"warmed":True})
        self.assertEqual(rows[2],rows[1]); self.assertEqual(rows[4],rows[1])
        self.assertEqual(calls[0],{"text":"Проверяю готовность голосовой модели.","speaker":"eugene","sample_rate":24000})
        self.assertEqual(calls[1],{"text":text,"speaker":"eugene","sample_rate":24000})
        with wave.open(io.BytesIO(base64.b64decode(rows[3]["wav"]))) as audio:
            self.assertEqual(audio.getnchannels(),1);self.assertEqual(audio.getframerate(),24000);self.assertEqual(audio.getnframes(),2400)
    def test_normal_first_turn_does_not_inject_extra_warmup(self):
        calls,rows=worker([{"text":"Настоящий ответ."},{"warmup":True}])
        self.assertEqual(len(calls),1);self.assertEqual(calls[0]["text"],"Настоящий ответ.")
        self.assertEqual(rows[2],{"ok":True,"warmed":True})
    def test_rejects_mixed_warmup_and_text(self):
        calls,rows=worker([{"warmup":True,"text":"payload"}])
        self.assertEqual(calls,[]);self.assertEqual(rows[1],{"ok":False,"error":"local-speech-failed"})

if __name__=="__main__":unittest.main()
