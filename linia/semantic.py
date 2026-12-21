"""Local E5 question matching. No network or saved transcripts."""
import sys, os, json
from pathlib import Path
from functools import lru_cache

root = Path(os.environ["LOCALAPPDATA"]) / "LiniaLab"
sys.path.insert(0, str(root / "e5-lib"))
os.environ["TOKENIZERS_PARALLELISM"] = "false"
import numpy as np
import onnxruntime as ort
from tokenizers import Tokenizer

assets = root / "e5-files"
tok = Tokenizer.from_file(str(assets / "tokenizer.json"))
if hasattr(tok, "compile"):
    tok = tok.compile()
options = ort.SessionOptions()
options.intra_op_num_threads = 2
options.inter_op_num_threads = 1
model = ort.InferenceSession(str(assets / "model_quantized.onnx"), sess_options=options,
                             providers=["CPUExecutionProvider"])
names = [x.name for x in model.get_inputs()]
second = root / "rerank-files"
ranker = None
try:
    rank_tok = Tokenizer.from_file(str(second / "tokenizer.json"))
    if hasattr(rank_tok, "compile"):
        rank_tok = rank_tok.compile()
    ranker = ort.InferenceSession(str(second / "model_quint8_avx2.onnx"), sess_options=options,
                                  providers=["CPUExecutionProvider"])
except Exception:
    ranker = None

def compare(query, passage):
    a = rank_tok.encode(query, add_special_tokens=False).ids[:60]
    b = rank_tok.encode(passage, add_special_tokens=False).ids[:96]
    ids = np.asarray([[0] + a + [2,2] + b + [2]], dtype=np.int64)
    batch = {"input_ids": ids, "attention_mask": np.ones_like(ids), "token_type_ids": np.zeros_like(ids)}
    out = ranker.run(None, {k.name: batch[k.name] for k in ranker.get_inputs()})
    return round(float(out[0].reshape(-1)[0]), 3)

def encode(text):
    ids = tok.encode("query: " + text).ids
    if len(ids) > 96:
        ids = ids[:95] + ids[-1:]
    ids = np.asarray([ids], dtype=np.int64)
    inputs = {"input_ids": ids, "attention_mask": np.ones_like(ids), "token_type_ids": np.zeros_like(ids)}
    out = model.run(None, {k: inputs[k] for k in names})[0]
    vector = out[0].mean(axis=0) if out.ndim == 3 else out[0]
    return vector / max(np.linalg.norm(vector), 1e-8)

cached = lru_cache(maxsize=4096)(encode)
for line in sys.stdin.buffer:
    try:
        job = json.loads(line)
        vectors = [cached(question) for question in job["questions"]]
        result = []
        if job.get("text") and vectors:
            scores = np.stack(vectors) @ encode(job["text"])
            result = [[int(i), round(float(scores[i]), 4)] for i in np.argsort(-scores)[:5]]
            if ranker and result[0][1] > 0.79 and (job.get("complex") or result[0][1]<0.9 or
                (len(result)>1 and result[0][1]-result[1][1]<0.04)):
                try:
                    for pair in result[:3]:
                        pair.append(compare(job["text"], job["questions"][pair[0]]))
                except Exception:
                    result = [p[:2] for p in result]
        print(json.dumps(result, allow_nan=False), flush=True)
    except Exception:
        print("null", flush=True)
