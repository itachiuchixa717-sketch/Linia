"""Read-only LiniaLab inventory, with explicit opt-in public CPU asset restoration.

No credentials, system modification, installed application changes, model execution,
voice reference copying or automatic download. Requires Python 3.10+ standard library.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import stat
import sys
import tarfile
import tempfile
import urllib.parse
import urllib.request
import zipfile

HERE = Path(__file__).resolve().parent
MIB = 1024 ** 2

# The compact model and Windows CPU binary have publisher-verified SHA-256.
# Vosk and T-One archive hashes were not available in the handoff or source
# documentation; the installed model member hashes were captured read-only from the original Windows lab.
SOURCES = {
    "qwen15": {
        "url": "https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/dd26da440ef0330c47919d1ecae0966d24022222/qwen2.5-1.5b-instruct-q4_k_m.gguf",
        "sha": "6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e",
        "bytes": 1117320736,
        "max_bytes": 1117320736,
        "dest": "qwen-local/qwen2.5-1.5b-instruct-q4_k_m.gguf",
        "type": "file",
    },
    "qwen3-4b": {
        "url": "https://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF/resolve/18727206c51467496bfba014368bd0a30e97f411/Qwen3-4B-Instruct-2507-Q4_K_M.gguf",
        "sha": "3605803b982cb64aead44f6c1b2ae36e3acdb41d8e46c8a94c6533bc4c67e597",
        "bytes": 2497281120, "max_bytes": 2497281120,
        "dest": "qwen-local/Qwen3-4B-Instruct-2507-Q4_K_M.gguf", "type": "file",
    },
    "qwen35-4b": {
        "url": "https://huggingface.co/unsloth/Qwen3.5-4B-GGUF/resolve/720bb031aae5488eae5d6a78768e6d826662b2ae/Qwen3.5-4B-Q4_K_M.gguf",
        "sha": "00fe7986ff5f6b463e62455821146049db6f9313603938a70800d1fb69ef11a4",
        "bytes": 2740937888, "max_bytes": 2740937888,
        "dest": "qwen-local/Qwen3.5-4B-Q4_K_M.gguf", "type": "file",
    },
    "llama-cpu": {
        "url": "https://github.com/ggml-org/llama.cpp/releases/download/b13468/llama-b13468-bin-win-cpu-x64.zip",
        "sha": "5706b68670a49b95b18ef7a4d2a35accc9c6d1ab8c3bf1829facec4979f3692c",
        "max_bytes": 50 * MIB,
        "max_unpacked": 180 * MIB,
        "dest": "llama-b13468",
        "type": "llama_zip",
    },
    "vosk22": {
        "url": "https://alphacephei.com/vosk/models/vosk-model-small-ru-0.22.zip",
        "sha": None,
        "observed_archive_sha": "961d5ff98a17f4aa6de69864d0aa71fa5bac682301d2b5d17a3f24c5c99a46d4",
        "bytes": 46236750,
        "max_bytes": 64 * MIB,
        "max_unpacked": 140 * MIB,
        "dest": "vosk-model-small-ru-0.22",
        "archive_root": "vosk-model-small-ru-0.22",
        "type": "vosk_zip",
        "expected": {"am/final.mdl": 15862383, "conf/model.conf": None,
                     "conf/mfcc.conf": None, "graph/Gr.fst": None, "graph/HCLr.fst": None},
    },
    "t-one": {
        "url": "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-streaming-t-one-russian-2025-09-08.tar.bz2",
        "sha": None,
        "max_bytes": 180 * MIB,
        "max_unpacked": 160 * MIB,
        "dest": "t-one",
        "archive_root": "sherpa-onnx-streaming-t-one-russian-2025-09-08",
        "type": "tone_tar",
        "expected": {"model.onnx": 144193702, "tokens.txt": 202},
    },
}
PYTHON = "env/Scripts/python.exe"
VOSK = [PYTHON, "env/Lib/site-packages/vosk/__init__.py",
        "vosk-model-small-ru-0.22/am/final.mdl",
        "vosk-model-small-ru-0.22/conf/model.conf",
        "vosk-model-small-ru-0.22/conf/mfcc.conf"]
SHERPA = VOSK + ["piper-vits/sherpa_onnx", "env/Lib/site-packages/numpy"]
DIRECT = VOSK + ["e5-lib/onnxruntime", "mat-lib/scipy", "mat-lib/soundfile.py",
                 "mat-lib/num2words", "mat-lib/typing_extensions.py"] + [
    "mat-v2/" + name for name in [
        "onnx/infer_onnx.py", "ncm_tts/phonemizer.py", "voxceleb_CAM++_LM.onnx",
        "dictionary/accents_nn.json.gz", "dictionary/yo_words.json.gz",
        "nn/nn_accent/model.onnx", "nn/nn_accent/vocab.txt", "onnx/stage2_aux.npz",
        "onnx/stage1_enc.onnx", "onnx/stage2_prefix.onnx", "onnx/stage2_blocks.onnx",
        "onnx/cfm_cond.onnx", "onnx/cfm_step.onnx", "onnx/vocos.onnx",
    ]
]
QWEN_ENGINE = ["llama-b13468/llama-server.exe"]
GROUPS = {
    "ASR Vosk (Windows)": VOSK,
    "ASR shorter profile": VOSK + ["vosk-linia-short-turns/am/final.mdl",
                                  "vosk-linia-short-turns/conf/model.conf"],
    "ASR Vosk + T-One": SHERPA + ["t-one/model.onnx", "t-one/tokens.txt"],
    "VAD Silero": SHERPA + ["audio-packages/silero_vad.onnx"],
    "Noise reduction DPDFNet2": SHERPA + ["audio-packages/dpdfnet2.onnx"],
    "Speaker focus (experimental)": SHERPA + ["audio-packages/voxlock-1.3.1-py3-none-any.whl",
        "voxlock-v2/enroll.onnx", "voxlock-v2/chunk_int8.onnx", "e5-lib/onnxruntime"],
    "Piper baseline voice": SHERPA + [
        "piper-files/vits-piper-ru_RU-dmitri-medium/tokens.txt",
        "piper-files/vits-piper-ru_RU-dmitri-medium/espeak-ng-data",
        "piper-files/vits-piper-ru_RU-dmitri-medium/ru_RU-dmitri-medium.onnx"],
    "Voice tone conversion": ["e5-lib/onnxruntime",
        "tone-files/tone_color_extract_model.onnx","tone-files/tone_clone_model.onnx"],
    "Mat-TTS direct voice": DIRECT,
    "Mat-TTS synthetic studio voice": DIRECT + ["mat-v2/voice_prior_gmm.npz"],
    "Mat-TTS GPU (not restored automatically)": DIRECT + ["linia-cuda1244/verified.txt",
        "mat-gpu-mixed-v1/cfm_step.onnx", "mat-gpu-mixed-v1/stage2_blocks.onnx"],
    "Semantic E5": [PYTHON, "e5-lib/onnxruntime", "e5-lib/tokenizers",
                      "e5-files/model_quantized.onnx", "e5-files/tokenizer.json"],
    "Semantic reranking": ["rerank-files/tokenizer.json", "rerank-files/model_quint8_avx2.onnx"],
    "Local Qwen 2.5 1.5B": QWEN_ENGINE + [SOURCES["qwen15"]["dest"]],
    "Local Qwen 3 4B (Unsloth candidate pinned)": QWEN_ENGINE + ["qwen-local/Qwen3-4B-Instruct-2507-Q4_K_M.gguf"],
    "Local Qwen 3.5 4B (Unsloth candidate pinned)": QWEN_ENGINE + ["qwen-local/Qwen3.5-4B-Q4_K_M.gguf"],
    "Local test CRM (fresh SQLite only)": [PYTHON, "django-crm/manage.py",
        "django-crm/webcrm/linia_settings.py", "django-crm/linia-lab.sqlite3"],
}

# Never inspect arbitrary configuration, personal audio, or the database contents.
# Presence of the CRM DB alone says NOTHING about its actual deployment/safety.

def local_fingerprints():
    data=json.loads((HERE / "model-local-fingerprints.json").read_text(encoding="utf-8-sig"))
    return {entry["path"]:entry for entry in data["files"]}

def inventory_sizes():
    items = json.loads((HERE / "model-files.json").read_text(encoding="utf-8-sig"))
    sizes={entry["path"].replace(chr(92), "/"): entry["bytes"] for entry in items}
    sizes.update({path:entry["bytes"] for path,entry in local_fingerprints().items()})
    return sizes

def detect_path(path):
    if path.is_symlink() or getattr(path, "is_junction", lambda:False)():
        raise ValueError(f"linked path refused: {path.name}")
    return path

def checked_lab(value):
    path = Path(value).expanduser()
    if not path.is_absolute() or path.name.lower() != "linialab":
        raise ValueError("use an absolute, separate directory named LiniaLab")
    if os.name == "nt" and not re.fullmatch(r"[a-zA-Z]:", path.drive):
        raise ValueError("local drive only; UNC paths refused")
    if path.resolve(strict=False) != path:
        raise ValueError("noncanonical or redirected directory refused")
    for p in (path, *path.parents):
        detect_path(p)
    return path

def path_parts(name):
    # Reject malformed, Windows reserved/alternate stream, traversal and
    # ambiguous paths before touching disk. Archives use '/' separators.
    if not isinstance(name, str) or chr(92) in name or ":" in name or len(name)>240:
        raise ValueError("unsafe archive name")
    raw = name.rstrip("/").split("/")
    if not raw or any(not p or p in (".","..") or p[-1] in ("."," ") or
        any(ord(c)<32 or c in '<>"|?*' for c in p) or
        p.split(".")[0].upper() in {"CON","PRN","AUX","NUL",*(f"COM{i}" for i in range(1,10)),*(f"LPT{i}" for i in range(1,10))}
        for p in raw):
        raise ValueError("unsafe archive name")
    return PurePosixPath(*raw).parts

def child(path, rel):
    target=path
    for part in path_parts(rel):
        target=detect_path(target / part)
    return target

def sha256_file(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest() if hasattr(hashlib,"file_digest") else hash_stream(f)

def hash_stream(stream):
    h=hashlib.sha256()
    for chunk in iter(lambda:stream.read(1024*1024),b""):
        h.update(chunk)
    return h.hexdigest()

def inspect_file(lab, rel, sizes, check_hash=False, check_local=False):
    try:
        p = child(lab, rel)
        if not p.exists():
            return {"path":rel,"status":"missing"}
        if p.is_dir():
            if rel in sizes:
                return {"path":rel,"status":"wrong-kind"}
            return {"path":rel,"status":"present-directory"}
        if not p.is_file():
            return {"path":rel,"status":"wrong-kind"}
        n=p.stat().st_size
        r={"path":rel,"bytes":n,"status":"present-unverified"}
        expected=sizes.get(rel)
        if expected is not None:
            r["expected_bytes"]=expected
            r["status"]="size-match-not-hash" if n==expected else "wrong-size"
        if rel==SOURCES["qwen15"]["dest"] and check_hash and n==SOURCES["qwen15"]["bytes"]:
            digest=sha256_file(p)
            r["sha256"]=digest
            r["status"]="publisher-hash-match" if digest==SOURCES["qwen15"]["sha"] else "wrong-hash"
        local=local_fingerprints().get(rel) if check_local else None
        if local and n==local["bytes"]:
            digest=sha256_file(p)
            r["sha256"]=digest
            r["status"]="local-reference-hash-match" if digest==local["sha256"] else "wrong-hash"
        return r
    except (ValueError,OSError) as exc:
        return {"path":rel,"status":"unreadable-refused","error":type(exc).__name__}

def diagnostic(lab, check_hash=False, check_local=False):
    sizes = inventory_sizes()
    known = set(sizes)
    for paths in GROUPS.values():
        known.update(paths)
    files={p:inspect_file(lab,p,sizes,check_hash,check_local) for p in sorted(known)}
    good={"present-directory","present-unverified","size-match-not-hash","publisher-hash-match","local-reference-hash-match"}
    groups={}
    for name, paths in GROUPS.items():
        missing=[p for p in paths if files[p]["status"] not in good]
        groups[name]={"paths_present":not missing,"issues":missing}
    return {"platform":sys.platform, "windows_workers_supported":sys.platform=="win32",
            "note":"Presence/size checks do not prove compatibility, licenses, or working inference.",
            "groups": groups, "files":list(files.values())}

ALLOWED_HOSTS={"alphacephei.com","huggingface.co","cdn-lfs.huggingface.co",
               "cas-bridge.xethub.hf.co","github.com","release-assets.githubusercontent.com",
               "objects.githubusercontent.com"}

def validate_url(url):
    p=urllib.parse.urlsplit(url)
    if p.scheme!="https" or p.hostname not in ALLOWED_HOSTS or p.username or p.password or p.port not in (443,None):
        raise ValueError("unapproved download host/protocol")

class CheckedRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,req,fp,code,msg,headers,newurl):
        validate_url(newurl)
        return super().redirect_request(req,fp,code,msg,headers,newurl)

def download(source, target):
    validate_url(source["url"])
    opener=urllib.request.build_opener(CheckedRedirect())
    h=hashlib.sha256()
    n=0
    req=urllib.request.Request(source["url"],headers={"User-Agent":"LiniaLab-restore/1"})
    with opener.open(req,timeout=45) as response, target.open("xb") as out:
        validate_url(response.geturl())
        while True:
            buf=response.read(1024*1024)
            if not buf:break
            n+=len(buf)
            if n>source["max_bytes"]:
                raise ValueError("download byte limit exceeded")
            h.update(buf)
            out.write(buf)
    if "bytes" in source and n!=source["bytes"]:
        raise ValueError("download size does not match publisher")
    if source["sha"] is not None and h.hexdigest()!=source["sha"]:
        raise ValueError("publisher SHA-256 mismatch; asset not installed")
    if source.get("observed_archive_sha") and h.hexdigest()!=source["observed_archive_sha"]:
        raise ValueError("archive differs from verified 2026-12-23 vendor download")
    return n,h.hexdigest()

def copy_limited(src,dst,expected):
    n=0
    dst.parent.mkdir(parents=True,exist_ok=True)
    with dst.open("xb") as out:
        for buf in iter(lambda:src.read(1024*1024),b""):
            n+=len(buf)
            if n>expected:raise ValueError("member exceeds expected size")
            out.write(buf)
    if n!=expected:raise ValueError("truncated member")

def unzip_safe(archive,out,limit):
    total=0
    seen=set()
    with zipfile.ZipFile(archive) as z:
        if len(z.infolist())>10000:raise ValueError("too many zip entries")
        for entry in z.infolist():
            parts=path_parts(entry.filename)
            key="/".join(parts).casefold()
            if key in seen:raise ValueError("duplicate or case-conflicting zip path")
            seen.add(key)
            mode=(entry.external_attr>>16)&0xFFFF
            if stat.S_ISLNK(mode) or (stat.S_IFMT(mode) not in (0,stat.S_IFREG,stat.S_IFDIR)):
                raise ValueError("nonregular zip member")
            dst=out.joinpath(*parts)
            if entry.is_dir():
                dst.mkdir(parents=True,exist_ok=True)
            else:
                total+=entry.file_size
                if total>limit:raise ValueError("unpacked size limit exceeded")
                with z.open(entry) as src:
                    copy_limited(src,dst,entry.file_size)

def untar_tone(archive,out,source):
    allowed={"model.onnx","tokens.txt","LICENSE","README.md"}
    seen=set()
    total=0
    with tarfile.open(archive,mode="r:bz2") as f:
        for index,member in enumerate(f):
            if index>1000:raise ValueError("too many tar entries")
            parts=path_parts(member.name)
            if member.isdir():continue
            if not member.isfile():raise ValueError("nonregular tar member")
            if len(parts)!=2 or parts[0]!=source["archive_root"]:
                raise ValueError("unexpected T-One archive path")
            name=parts[1]
            if name in seen:raise ValueError("duplicate tar member")
            seen.add(name)
            total+=member.size
            if total>source["max_unpacked"]:raise ValueError("unpacked size limit exceeded")
            # Deliberately omit publisher audio or unexpected files.
            if name in allowed:
                with f.extractfile(member) as src:
                    copy_limited(src,out/name,member.size)

def check_members(path,expected):
    for name,n in expected.items():
        p=child(path,name)
        if not p.is_file() or (n is not None and p.stat().st_size!=n) or not p.stat().st_size:
            raise ValueError("unexpected/missing extracted member: "+name)

def verify_reference_files(path, prefix):
    expected={name[len(prefix)+1:]:row for name,row in local_fingerprints().items() if name.startswith(prefix+"/")}
    if not expected:raise ValueError("no local reference fingerprint")
    found={str(p.relative_to(path)).replace(chr(92),"/") for p in path.rglob("*") if p.is_file()}
    if found!=set(expected):raise ValueError("archive members differ from recorded original")
    for rel,row in expected.items():
        p=child(path,rel)
        if p.stat().st_size!=row["bytes"] or sha256_file(p)!=row["sha256"]:
            raise ValueError("original lab fingerprint mismatch: "+rel)

def restore_one(lab, name, allow_size_only=False):
    s=SOURCES[name]
    if s["sha"] is None and not allow_size_only:
        raise ValueError("publisher archive hash not confirmed; add --allow-unpinned-archive after source/license review (local file SHA-256 will still be enforced)")
    if name=="llama-cpu" and (sys.platform!="win32" or __import__("platform").machine().lower() not in ("amd64","x86_64")):
        raise ValueError("llama-cpu is Windows x64 only")
    if not lab.parent.is_dir():
        raise ValueError("create the explicitly selected parent folder first")
    target=child(lab,s["dest"])
    if target.exists():
        raise FileExistsError("will not replace existing destination "+s["dest"])
    # Estimate staging space conservatively. Large downloads are opt-in only.
    if shutil.disk_usage(lab.parent).free < s["max_bytes"] + s.get("max_unpacked",0) + 32*MIB:
        raise ValueError("insufficient free disk space")
    lab.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="linia-restore-",dir=lab) as temp:
        stage=Path(temp)
        archive=stage/"download"
        n,digest=download(s,archive)
        if s["type"]=="file":
            artifact=archive
        else:
            unpack=stage/"unpack"
            unpack.mkdir()
            if s["type"]=="tone_tar":
                untar_tone(archive,unpack,s)
                artifact=unpack
            else:
                unzip_safe(archive,unpack,s["max_unpacked"])
                if s["type"]=="vosk_zip":
                    artifact=unpack/s["archive_root"]
                    if [x.name for x in unpack.iterdir()]!=[s["archive_root"]]:
                        raise ValueError("unexpected Vosk archive root")
                else:
                    # CPU release may use a wrapper directory; require precisely
                    # one llama-server.exe and keep supporting DLLs together.
                    matches=list(unpack.rglob("llama-server.exe"))
                    if len(matches)!=1:raise ValueError("expected exactly one llama-server.exe")
                    artifact=matches[0].parent
            if "expected" in s:
                check_members(artifact,s["expected"])
            if s["type"] in ("vosk_zip","tone_tar"):
                verify_reference_files(artifact,s["dest"])
        if target.exists():raise FileExistsError("destination appeared; no overwrite")
        target.parent.mkdir(parents=True,exist_ok=True)
        if artifact.is_file():
            # Atomic no-overwrite on the same filesystem.
            os.link(artifact,target)
        else:
            artifact.rename(target)
    return {"asset":name, "destination":s["dest"], "download_bytes":n, "download_sha256":digest,
            "verification":"publisher-sha256" if s["sha"] else "original-lab-member-sha256 (archive hash unpublished)"}

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--lab",type=Path,help="absolute isolated LiniaLab directory")
    parser.add_argument("--json",action="store_true",help="emit diagnostic as JSON")
    parser.add_argument("--hash-qwen15",action="store_true",help="explicitly hash existing 1.1 GB compact model")
    parser.add_argument("--fetch",choices=SOURCES,help="select one exact public asset only")
    parser.add_argument("--allow-download",action="store_true",help="explicitly allow selected download and disk writes")
    parser.add_argument("--allow-unpinned-archive",dest="allow_size_only",action="store_true",help="accept absent publisher archive digest; verify original lab member SHA-256")
    parser.add_argument("--hash-local",action="store_true",help="explicitly hash small recorded ASR/Piper model files")
    args=parser.parse_args()
    default=Path(os.environ["LOCALAPPDATA"])/"LiniaLab" if os.name=="nt" and "LOCALAPPDATA" in os.environ else None
    if args.lab is None and default is None:parser.error("--lab required outside Windows")
    try:
        lab=checked_lab(args.lab or default)
        if args.fetch:
            if not args.allow_download:
                print(json.dumps({"dry_run":True,"asset":args.fetch,**SOURCES[args.fetch]},ensure_ascii=False,indent=2))
                return
            if args.lab is None:
                raise ValueError("explicit --lab required for downloads")
            print(json.dumps(restore_one(lab,args.fetch,args.allow_size_only),ensure_ascii=False,indent=2))
            return
        report=diagnostic(lab,args.hash_qwen15,args.hash_local)
        if args.json:
            print(json.dumps(report,ensure_ascii=False,indent=2))
        else:
            print("LiniaLab: read-only path and size inventory. No runtime started.")
            for name,group in report["groups"].items():
                print(("[PATHS OK]" if group["paths_present"] else "[MISSING / MISMATCH]"), name)
                for p in group["issues"]:
                    print("  "+p)
            print(report["note"])
    except (ValueError,OSError,tarfile.TarError,zipfile.BadZipFile) as exc:
        # Never echo URLs with transient signed query parameters.
        print("Restore refused: "+str(exc).split("?")[0],file=sys.stderr)
        raise SystemExit(2)

if __name__=="__main__":
    main()
