"""Offline T-One replay of a synthetic 8 kHz test tape. No recording or external requests."""
import argparse
import sys
import time
import wave
from pathlib import Path

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("audio", type=Path)
parser.add_argument("--lab", required=True, type=Path)
parser.add_argument("--turns", type=int, default=4)
args = parser.parse_args()
sys.dont_write_bytecode = True
sys.path.insert(0, str(args.lab / "piper-vits"))
import numpy as np
import sherpa_onnx as sh

with wave.open(str(args.audio), "rb") as f:
    if (f.getframerate(), f.getnchannels(), f.getsampwidth()) != (8000, 1, 2):
        raise SystemExit("Expected synthetic mono PCM at 8 kHz, 16-bit")
    raw = np.frombuffer(f.readframes(f.getnframes()), dtype="<i2").astype(np.float32) / 32768
a = raw[: len(raw) // 160 * 160].reshape(-1, 160)
voice = np.flatnonzero(np.mean(a * a, axis=1) > (110 / 32768) ** 2)
if not len(voice):
    raise SystemExit("No speech frames")
segments = np.split(voice, np.where(np.diff(voice) > 65)[0] + 1)
if len(segments) != args.turns:
    raise SystemExit(f"Expected {args.turns} synthetic utterances, found {len(segments)}; model not loaded")
start = time.perf_counter()
rec = sh.OnlineRecognizer.from_t_one_ctc(
    tokens=str(args.lab / "t-one" / "tokens.txt"), model=str(args.lab / "t-one" / "model.onnx"), num_threads=1
)
print("model_init_ms", round((time.perf_counter() - start) * 1000), flush=True)
for i, segment in enumerate(segments, 1):
    start = time.perf_counter()
    stream = rec.create_stream()
    clip = raw[max(0, int(segment[0] - 5)) * 160 : min(len(a), int(segment[-1] + 6)) * 160]
    for off in range(0, len(clip), 800):
        stream.accept_waveform(8000, clip[off : off + 800])
        while rec.is_ready(stream):
            rec.decode_stream(stream)
    stream.accept_waveform(8000, np.zeros(10560, dtype=np.float32))
    stream.input_finished()
    while rec.is_ready(stream):
        rec.decode_stream(stream)
    print(i, round((time.perf_counter() - start) * 1000), rec.get_result(stream), flush=True)
