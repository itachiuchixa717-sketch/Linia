"""Replay a synthetic 8 kHz tape into the actual local voice.py JSON protocol."""
import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import struct
import subprocess
import sys
import time
import wave

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("audio", type=Path)
    parser.add_argument("--lab", required=True, type=Path)
    parser.add_argument("--out", required=True, type=Path)
    args = parser.parse_args()
    with wave.open(str(args.audio), "rb") as wav:
        if (wav.getframerate(), wav.getnchannels(), wav.getsampwidth()) != (8000, 1, 2):
            raise SystemExit("Synthetic 8 kHz PCM16 mono expected")
        tape = wav.readframes(wav.getnframes())
    env = dict(os.environ, LOCALAPPDATA=str(args.lab.resolve().parent),
               CUDA_VISIBLE_DEVICES="-1", OMP_NUM_THREADS="1", OPENBLAS_NUM_THREADS="1")
    worker = Path(__file__).resolve().parents[1] / "voice.py"
    result = {"audioSha256": hashlib.sha256(args.audio.read_bytes()).hexdigest(),
              "workerSha256": hashlib.sha256(worker.read_bytes()).hexdigest(),
              "mode": "Offline CPU replay; not live call, no playback, no real data", "runs": []}
    for dual in (False, True):
        start = time.perf_counter()
        proc = subprocess.Popen([sys.executable, "-B", "-I", "-X", "utf8", str(worker)],
                                stdin=subprocess.PIPE, stdout=subprocess.PIPE, env=env)
        rows = []
        def read():
            raw = proc.stdout.readline()
            if not raw:
                raise RuntimeError(f"Worker exited: {proc.poll()}")
            return json.loads(raw)
        def send(**request):
            proc.stdin.write(json.dumps(request).encode() + b"\n")
            proc.stdin.flush()
            return read()
        try:
            assert read().get("ready")
            ready = send(op="start", dual=dual, denoise=False, focus=False)
            init_ms = round((time.perf_counter() - start) * 1000)
            if not ready.get("ready") or ready.get("dual") != dual:
                raise RuntimeError(f"Unexpected start: {ready}")
            started = time.perf_counter()
            # Match AudioSocket input format: 100 ms batches at 8 kHz,
            # upsample to 16 kHz exactly like the JS gateway across each 20 ms frame.
            for off in range(0, len(tape), 1600):
                batch = tape[off:off+1600]
                pcm = bytearray()
                for frame_start in range(0, len(batch), 320):
                    frame = batch[frame_start:frame_start+320]
                    samples = struct.unpack("<" + "h"*(len(frame)//2), frame)
                    for i, sample in enumerate(samples):
                        nxt = samples[i+1] if i+1 < len(samples) else sample
                        pcm.extend(struct.pack("<hh", sample, (sample+nxt)>>1))
                reply = send(op="chunk", pcm=base64.b64encode(pcm).decode("ascii"))
                if reply.get("error"):
                    raise RuntimeError(f"Worker error at byte {off}")
                if reply.get("final") and reply.get("text"):
                    rows.append({"tapeMs": round((off+len(batch))/16), **reply})
            report = {"requestedDual": dual, "runtime": ready, "initMs": init_ms,
                      "computeMs": round((time.perf_counter()-started)*1000), "turns": rows}
            result["runs"].append(report)
            print(json.dumps(report, ensure_ascii=False), flush=True)
            send(op="stop")
        finally:
            proc.stdin.close()
            try:
                proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait()
    with args.out.open("x", encoding="utf-8", newline="\n") as f:
        json.dump(result, f, ensure_ascii=False, indent=2)
        f.write("\n")

if __name__ == "__main__":
    main()
