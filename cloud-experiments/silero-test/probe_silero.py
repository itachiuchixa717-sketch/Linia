"""Generate repeatable synthetic Russian TTS probes without network I/O."""
import argparse
import array
import json
import sys
from pathlib import Path
import statistics
import time
import wave

import torch

PHRASES = {
    "greeting": ("Здравствуйте! Чем могу помочь?", "Здр+авствуйте! Чем мог+у пом+очь?"),
    "clarification": ("Скажите, индикатор интернета сейчас горит или мигает?",
        "Скаж+ите, индик+атор интерн+ета сейч+ас гор+ит +или миг+ает?"),
    "empathy": ("Понимаю, что это неприятно. Давайте проверим статус.",
        "Поним+аю, что +это непри+ятно. Дав+айте пров+ерим ст+атус."),
    "stress": ("В старом замке заклинило дверной замок. Сотрудник уже звонит мастеру.",
        "В ст+аром з+амке закл+инило дверн+ой зам+ок. Сотр+удник уж+е звон+ит м+астеру."),
}
SR = 24000

def save(path, signal):
    values = array.array("h", (round(max(-1., min(1., x)) * 32767) for x in signal.tolist()))
    if sys.byteorder != "little":
        values.byteswap()
    with wave.open(str(path), "wb") as w:
        w.setparams((1, 2, SR, 0, "NONE", "not compressed"))
        w.writeframes(values.tobytes())

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("checkpoint", type=Path)
    parser.add_argument("out", type=Path)
    parser.add_argument("--speakers", nargs="+", required=True)
    opt = parser.parse_args()
    torch.set_num_threads(2)
    torch.manual_seed(417)
    opt.out.mkdir(exist_ok=True, parents=True)
    start = time.perf_counter()
    # Only load the trusted first-party checkpoint from Silero's models.yml.
    model = torch.package.PackageImporter(str(opt.checkpoint)).load_pickle("tts_models", "model")
    model.to(torch.device("cpu"))
    duration_load_ms = round((time.perf_counter() - start) * 1000, 1)
    available = getattr(model, "speakers", ())
    print("available:", available, flush=True)
    voices = opt.speakers
    if not available or any(v not in available for v in voices):
        parser.error("Use a supported speaker ID from the listing")
    rows = []
    with torch.inference_mode():
        model.apply_tts(text="Пров+ерка зв+ука.", speaker=voices[0], sample_rate=SR)
        for i, speaker in enumerate(voices, start=1):
            combined = []
            for key, (original, marked) in PHRASES.items():
                start = time.perf_counter()
                signal = model.apply_tts(text=marked, speaker=speaker, sample_rate=SR).detach().cpu().flatten()
                ms = (time.perf_counter() - start) * 1000
                if not signal.numel() or not torch.isfinite(signal).all() or signal.abs().max().item() < .001:
                    raise RuntimeError(f"Signal invalid: {speaker} / {key}")
                filename = f"silero-{i}-{key}.wav"
                save(opt.out / filename, signal)
                combined.append(signal)
                combined.append(torch.zeros(int(.65 * SR)))
                rows.append(dict(file=filename, speaker=speaker, text=original, input=marked,
                    audio_s=round(signal.numel() / SR, 3), full_pcm_ms=round(ms, 1),
                    peak=round(signal.abs().max().item(), 3)))
            save(opt.out / f"Silero-{i}-compare.wav", torch.cat(combined[:-1]))
    report = dict(model="v5_cis_base", license_source="https://github.com/snakers4/silero-models/blob/master/LICENSE_CIS",
        sample_hz=SR, torch=str(torch.__version__), cpu_threads=2, seed=417, load_ms=duration_load_ms,
        scope="Warm full PCM synthesis on cloud CPU; no playback, call timing, or listening score",
        median_full_pcm_ms=round(statistics.median(r["full_pcm_ms"] for r in rows), 1), probes=rows)
    (opt.out / "report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, ensure_ascii=False))

if __name__ == "__main__":
    main()
