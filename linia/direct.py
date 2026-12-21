import os,sys,json,base64,io,wave,re,gzip,hashlib,time,struct
from pathlib import Path
from functools import lru_cache
from concurrent.futures import ThreadPoolExecutor

root = Path(os.environ["LOCALAPPDATA"]) / "LiniaLab"
bundle = root / "mat-v2"
os.environ.update(OPENBLAS_NUM_THREADS="1", OMP_NUM_THREADS="1", HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1")
sys.dont_write_bytecode = True
sys.path[:0] = [str(bundle / "onnx"), str(root / "mat-lib"), str(root / "e5-lib")]
import numpy as np
gpu_dir = root / "linia-cuda1244"
gpu_wanted = (gpu_dir/"verified.txt").is_file() and os.environ.get("LINIA_CPU_ONLY")!="1"
library_dirs = []
if gpu_wanted:
    try:
        library_dirs = [os.add_dll_directory(str(p)) for p in (gpu_dir/"nvidia").glob("*/bin")]
        os.environ["PATH"]=os.pathsep.join(str(p) for p in (gpu_dir/"nvidia").glob("*/bin"))+os.pathsep+os.environ.get("PATH","")
        sys.path.insert(0,str(gpu_dir))
        import onnxruntime as ort
    except (ImportError,OSError):
        gpu_wanted = False
        if str(gpu_dir) in sys.path:
            sys.path.remove(str(gpu_dir))
import onnxruntime as ort
from scipy.signal import resample_poly
import infer_onnx as ncm
from ncm_tts.phonemizer import normalize_ru_text

# Local backend for Mat-TTS v2, revision 0a5d8bd3.
# Based on matreek/mat-tts-v2/onnx/infer_onnx.py (Apache 2.0).
# Changes: in-memory speaker extraction, pause-aware clip selection, local word stress.
class LocalRussian(ncm.RussianPhonemizer):
    support_stress = {s.replace("+",""):s for s in (
        "как+ая", "проп+али", "звон+ок", "звонк+и", "п+очту",
        "запуст+ите", "восстанов+ите",
        # Stress one-syllable content words explicitly: the phonemizer
        # otherwise reduces their vowels like unstressed function words.
        "с+айт", "ф+айл", "к+од", "ч+ат", "зв+ук", "ч+ек", "с+еть",
        "вх+од", "сб+ой", "сч+ёт", "п+ин", "л+ог", "д+иск", "кл+юч",
    )}
    def __init__(self, **_):
        def read(name):
            with gzip.open(bundle / "dictionary" / (name + ".json.gz")) as fd:
                return json.load(fd)
        self.accents = read("accents_nn")
        self.yo = read("yo_words")
        path = bundle / "nn" / "nn_accent"
        self.vocab = {s:i for i,s in enumerate((path / "vocab.txt").read_text(encoding="utf-8").splitlines())}
        options = ort.SessionOptions()
        options.intra_op_num_threads = 1
        self.model = ort.InferenceSession(str(path / "model.onnx"), options, providers=["CPUExecutionProvider"])

    @lru_cache(maxsize=1024)
    def stress(self, word):
        if "+" in word or "ё" in word or len(word)>56:
            return word
        if word in self.support_stress:
            return self.support_stress[word]
        if word in self.yo:
            return self.yo[word]
        if word in self.accents:
            return self.accents[word]
        vowels = [i for i,c in enumerate(word) if c in "аеёиоуыэюя"]
        if len(vowels) < 2:
            return word
        ids = np.array([[self.vocab[t] for t in ["[bos]", *word, "[eos]"]]], dtype=np.int64)
        scores = self.model.run(["logits"], dict(input_ids=ids, attention_mask=np.ones_like(ids),
                                                 token_type_ids=np.zeros_like(ids)))[0][0, 1:-1]
        pos = max(vowels, key=lambda i:scores[i,1]-max(scores[i,0],scores[i,2]))
        return word[:pos]+"+"+word[pos:]

    def phonemize(self, text, strip_existing_stress=False):
        clean = normalize_ru_text(text, strip_stress=strip_existing_stress)
        stressed = re.sub(r"[а-яё+]+", lambda m:self.stress(m[0]), clean.lower())
        result = self.phonemize_stressed(stressed)
        if not result.phoneme_ids or len(result.phoneme_ids)>352:
            raise ValueError("Invalid phrase")
        return result

def choose_voice(ref):
    # Score overlapping 8 s windows using 20 ms frames. Prefer natural pauses
    # at boundaries, speech coverage and dynamics, reject clipped/noisy windows.
    ref = ref - np.mean(ref)
    frames = ref[:len(ref)//441*441].reshape(-1,441)
    level = np.sqrt(np.mean(frames**2,axis=1))
    peak = np.max(np.abs(frames),axis=1)
    p95 = np.percentile(level,95)
    if p95 < .002:
        raise ValueError("Quiet reference")
    active = level>max(.001,p95*.10)
    if active.sum()<145:
        raise ValueError("Insufficient speech")
    width = min(len(level),400)
    def score(i):
        sl = slice(i,i+width)
        curve = level[sl] / p95
        edges = curve[:3].mean()+curve[-3:].mean()
        return (min(.78, active[sl].mean()) - .12*edges - 1.7*(peak[sl]>.99).mean()
                - .25*np.percentile(curve,10) + .11*np.minimum(curve,1).std())
    best = max(range(0,len(level)-width+1,4),key=score)
    clip = frames[best:best+width].reshape(-1).copy()
    if active[best:best+width].sum()<135:
        raise ValueError("Insufficient voiced reference")
    fade = np.linspace(0,1,220,dtype=np.float32)
    clip[:220] *= fade
    clip[-220:] *= fade[::-1]
    return clip

def pitch_signature(samples):
    # 24 kHz. Estimate the centre and variation of voiced frames in semitones.
    # Do not stretch waveforms or infer a target from unvoiced audio.
    if samples.size<24000:
        return None
    frames=np.lib.stride_tricks.sliding_window_view(samples[::3],400)[::160]
    frames=frames-frames.mean(axis=1,keepdims=True)
    energy=(frames**2).mean(axis=1)
    frames=frames[energy>max(1e-6,np.percentile(energy,90)*.05)]
    if len(frames)<16:
        return None
    power=np.abs(np.fft.rfft(frames,n=1024,axis=1))**2
    corr=np.fft.irfft(power,axis=1)[:,:118]
    corr/=corr[:,0:1].copy()+1e-10
    peaks=(corr[:,1:-1]>corr[:,:-2]) & (corr[:,1:-1]>=corr[:,2:])
    values=np.where(peaks[:,20:],corr[:,21:-1],0)
    periods=values.argmax(axis=1)[values.max(axis=1)>.43]+21
    if len(periods)<14:
        return None
    lo,mid,hi=np.percentile(12*np.log2(8000/periods),[15,50,85])
    return mid,hi-lo


class LocalSynth(ncm.NCMv31OnnxSynthesizer):
    windows = 1
    _voice = None
    def extract_reference_voice(self, raw):
        if isinstance(raw,str):
            return self.studio_voice(raw),None
        if not 22050*2*8 <= len(raw) <= 22050*2*92:
            raise ValueError("Invalid sample length")
        count = self.windows
        key = (hashlib.sha256(raw).digest(),count)
        if self._voice and self._voice[0] == key:
            return self._voice[1:]
        if self._campp is None:
            self._campp = ort.InferenceSession(str(bundle / "voxceleb_CAM++_LM.onnx"), self._sess_opts,
                                               providers=["CPUExecutionProvider"])
        samples = np.frombuffer(raw, dtype="<i2").astype(np.float32)/32768
        waves, vectors = [], []
        for source in np.split(samples,count):
            clip = choose_voice(source)
            wav = resample_poly(clip,160,147).astype(np.float32)
            wav *= min(.075/np.sqrt(np.mean(wav**2)+1e-12), .89/np.max(np.abs(wav)),10)
            fbank = ncm._kaldi_fbank80_np(resample_poly(wav,2,3).astype(np.float32))
            emb, = self._campp.run(None,{self._campp.get_inputs()[0].name:fbank})
            length = np.linalg.norm(emb)
            if not np.isfinite(length) or length < 1e-8:
                raise ValueError("Invalid voice")
            vectors.append(emb.astype(np.float32)/length)
            waves.append(wav)
        # Keep one continuous acoustic prompt. Average only compatible timbre
        # vectors, so a noisy or atypical excerpt cannot dominate the profile.
        matrix = np.stack(vectors).reshape(count,-1)
        affinity = matrix @ matrix.T
        center = int(np.argmax(affinity.sum(axis=1)))
        wav = waves[center]
        self.pitch=pitch_signature(wav)
        peers = affinity[center] >= .50
        if count>1 and peers.sum()<2:
            raise ValueError("Dissimilar voice excerpts")
        emb = np.mean(np.stack(vectors)[peers],axis=0)
        emb /= max(np.linalg.norm(emb),1e-8)
        mel = ncm._vocos_mel_np(wav)
        start,end = ncm._compute_mel_trim_bounds(mel,pad_frames=11)
        mel = mel[:,start:min(end,start+1280)]
        if mel.shape[1]%2:
            mel = np.pad(mel,((0,0),(0,1)))
        z, = self._get_stage1_enc().run(None, {"mel":mel[None].astype(np.float32)})
        self._voice = key,emb,self._quantize_z_to_zq(z)
        return self._voice[1:]

    def studio_voice(self,profile):
        if self.voice_prior is None:
            path=bundle/"voice_prior_gmm.npz"
            payload=path.read_bytes()
            if hashlib.sha256(payload).hexdigest()!="b04d16b8e8fd19d88f26c994048225a349cf05b0ddf39beb9fe18518e578696e":
                raise ValueError("Invalid voice prior")
            with np.load(io.BytesIO(payload),allow_pickle=False) as data:
                self.voice_prior=dict(data)
        _,gender,seed=profile.split(":")
        return ncm.sample_seed_voice_np(self.voice_prior,int(seed),gender=gender,novelty=.12)[None,:]

class DeviceCache:
    def __init__(self,value):
        self.value=value
        self.shape=value.shape()


class DeviceBlocks:
    # Mat-TTS uses one candidate per call. Only the hidden states are
    # consumed by NumPy. Keep both attention caches on the device.
    def __init__(self,session):
        self.session=session
        self.names=[item.name for item in session.get_outputs()]

    def run(self,outputs,inputs):
        io=self.session.io_binding()
        for key,value in inputs.items():
            if isinstance(value,DeviceCache):
                io.bind_ortvalue_input(key,value.value)
            else:
                io.bind_cpu_input(key,np.ascontiguousarray(value))
        for i,name in enumerate(self.names):
            io.bind_output(name,"cuda" if i else "cpu")
        self.session.run_with_iobinding(io)
        h,k,v=io.get_outputs()
        return h.numpy(),DeviceCache(k),DeviceCache(v)


fast_dir=root/"mat-gpu-mixed-v1"
fast_hashes={
    "stage2_blocks":"0ca6a6bcc64d7446d6acd047257a1522a70961dad641411d5bb505d796447f1e",
    "cfm_step":"06dfcd32e657d1336d77eba58e6f948ae3511b03b7f35be116241ff16ff46374",
}

def fast_ready():
    if os.environ.get("LINIA_ORIGINAL_VOICE")=="1":
        return False
    try:
        for name,digest in fast_hashes.items():
            with (fast_dir/(name+".onnx")).open("rb") as stream:
                if hashlib.file_digest(stream,"sha256").hexdigest()!=digest:
                    return False
        return True
    except OSError:
        return False

def accelerate(synth,folder):
    if "CUDAExecutionProvider" not in ort.get_available_providers():
        return False
    options=ort.SessionOptions()
    options.intra_op_num_threads=2
    options.add_session_config_entry("session.intra_op.allow_spinning","0")
    options.log_severity_level=3
    providers=[("CUDAExecutionProvider",dict(device_id="0",cudnn_conv_algo_search="HEURISTIC",
                 arena_extend_strategy="kSameAsRequested")), "CPUExecutionProvider"]
    sessions={}
    for key,name in (("s2_blocks","stage2_blocks"),("cfm_step","cfm_step")):
        session=ort.InferenceSession(str(folder/(name+".onnx")),options,providers=providers)
        if session.get_providers()[0]!="CUDAExecutionProvider":
            return False
        sessions[key]=DeviceBlocks(session) if key=="s2_blocks" else session
    synth.__dict__.update(sessions)
    return True


def create_synth():
    ncm.RussianPhonemizer = LocalRussian
    synth=LocalSynth(bundle / "onnx",num_threads=4,providers=["CPUExecutionProvider"])
    synth.gpu=False
    synth.mixed=False
    if gpu_wanted:
        folders=[bundle/"onnx"]
        if fast_ready():
            folders.insert(0,fast_dir)
        for folder in folders:
            try:
                if accelerate(synth,folder):
                    synth.gpu=True
                    synth.mixed=folder==fast_dir
                    break
            except Exception:
                continue
    return synth

def phrases(text):
    # Avoid an overlong, densely spoken phrase or silent truncation on long numbers.
    text = normalize_ru_text(text)
    if not re.search("[А-ЯЁа-яё]",text) or len(text)>3000:
        raise ValueError("Invalid text")
    chunks = []
    while len(text)>128:
        cut = max((i for i in range(55,128) if text[i].isspace() and text[i-1] in ".!?…"),default=-1)
        if cut<0:
            cut = max((i for i in range(65,128) if text[i].isspace() and text[i-1] in ",—:"),default=-1)
        if cut<0:
            cut = text.rfind(" ",0,128)
        if cut<1:
            raise ValueError("Phrase too long")
        chunks.append(text[:cut])
        text = text[cut:].strip()
    if text:
        chunks.append(text)
    return chunks


def delivery(chunk, speed, mode, studio=False):
    if mode != "adaptive":
        return speed, mode, 180
    s = chunk.lower().replace("ё","е").strip()
    sensitive = re.search(r"ошиб|не получ|не работа|не помог|не слыш|не расслыш|проблем|извин|понимаю|к сожалению",s)
    precise = re.search(r"\d|номер|рубл|парол|код |минут|процент|тысяч|ноль",s)
    warm = re.match(r"(здравствуйте|добрый (день|вечер)|доброе утро|отлично|рад[а]? помочь|хорошего дня|спасибо за разговор)\b",s)
    question = s.endswith("?")
    style = "happy" if warm and not (sensitive or precise or question) else "neutral"
    factor = .95 if precise else .99 if sensitive else .98 if question else 1.025 if warm else 1
    if studio:
        # Keep a question in the same breath as its short introduction.
        # Leave space for an answer, and slow down only detailed instructions.
        options = question and " или " in s
        if not precise:
            factor = .96 if options else .98 if sensitive else 1.02 if question else 1.01
        if re.match(r"^(?:хорошо|отлично|спасибо|здорово|приятно)\b",s) and not (sensitive or precise or question):
            style = "happy"
    pause = 95 if s.endswith((",","—",":",";")) else 245 if question else 205 if precise else 155
    return round(max(.85,min(1.15,speed*factor)),3), style, pause


class Listener:
    def __init__(self):
        import vosk
        vosk.SetLogLevel(-1)
        self.model = vosk.Model(str(root / "vosk-model-small-ru-0.22"))
        self.recognizer = vosk.KaldiRecognizer
        self.fast = None
        self.tried_fast = False

    def load_fast(self):
        if not self.tried_fast:
            self.tried_fast=True
            directory=root/"t-one"
            if (directory/"model.onnx").is_file() and (directory/"tokens.txt").is_file():
                sys.path.append(str(root/"piper-vits"))
                import sherpa_onnx as sh
                self.fast=sh.OnlineRecognizer.from_t_one_ctc(tokens=str(directory/"tokens.txt"),
                    model=str(directory/"model.onnx"),num_threads=2)

    def exact(self,wav,text):
        # Independent check on generated speech only. Never feed expected
        # words to the decoder; disagreement retains the full onset check.
        self.load_fast()
        if self.fast is None or not spelling(text):
            return False
        stream=self.fast.create_stream()
        # Give the decoder left context before a word at sample zero.
        # Padding is processed offline, never appended to playback.
        stream.accept_waveform(8000,np.pad(resample_poly(wav,1,3),(1920,10560)))
        stream.input_finished()
        while self.fast.is_ready(stream):
            self.fast.decode_stream(stream)
        words=lambda s:re.findall("[а-яё]+",s.lower().replace("ё","е").replace("+",""))
        return words(text)==words(self.fast.get_result(stream))

    def inspect(self,wav):
        pcm = resample_poly(wav,2,3).clip(-1,1)
        rec = self.recognizer(self.model,16000)
        rec.SetWords(True)
        rec.AcceptWaveform((pcm*32767).astype('<i2').tobytes())
        return json.loads(rec.FinalResult())

    def decode(self,wav):
        return self.inspect(wav).get("text","")

    def check_onset(self,wav,expected):
        result=self.inspect(wav)
        heard=result.get("text","")
        words=result.get("result") or []
        if len(words)<3 or not re.match(r"^(добрый|доброе|здравствуйте|подскажите|откройте|проверьте|пожалуйста|давайте|спасибо)\b",expected.lower()):
            return wav,heard
        prefix,first=words[:2]
        extra=prefix["word"]
        if not (1<=len(extra)<=3 and first["word"].startswith(extra) and first["conf"]>.88
                and first["start"]-prefix["end"]>.16 and first["start"]<1.3
                and spelling(" ".join(w["word"] for w in words[1:]))==spelling(expected)):
            return wav,heard
        # Only trim an isolated false start in generated audio, never caller audio.
        between=wav[int(prefix["end"]*24000):int((first["start"]-.06)*24000)]
        if len(between)<1200:
            return wav,heard
        power=np.mean(between[:len(between)//480*480].reshape(-1,480)**2,axis=1)
        if power.min()>.00001:
            return wav,heard
        cut=int(prefix["end"]*24000)+int(power.argmin())*480+240
        candidate=wav[cut:]
        verified=self.decode(candidate)
        return (candidate,verified) if spelling(verified)==spelling(expected) else (wav,heard)

def spelling(text):
    return "".join(re.findall(r"[а-яё]+",text.lower())).replace("ё","е")

def distance(expected,heard):
    # Levenshtein on letters: ignore case, punctuation, word breaks and manual stresses.
    a,b = spelling(expected),spelling(heard)
    previous = list(range(len(b)+1))
    for i,x in enumerate(a,1):
        row = [i]
        for j,y in enumerate(b,1):
            row.append(min(previous[j]+1,row[-1]+1,previous[j-1]+int(x!=y)))
        previous = row
    return previous[-1]

def voice_similarity(synth,wav):
    if wav.size < 24000 or synth._voice is None:
        return -1
    spectrum = ncm._kaldi_fbank80_np(resample_poly(wav,2,3).astype(np.float32))
    emb, = synth._campp.run(None,{synth._campp.get_inputs()[0].name:spectrum})
    score=float(np.dot(emb.ravel(),synth._voice[1].ravel())/max(np.linalg.norm(emb),1e-8))
    measured=pitch_signature(wav)
    if measured and synth.pitch:
        score-=.018*min(6,abs(measured[0]-synth.pitch[0]))
        score-=.012*min(5,abs(measured[1]-synth.pitch[1]))
    return score


def select_take(synth,listener,chunk,raw,speed,style,quick=False,compare=False):
    best = None
    best_error = float("inf")
    studio=isinstance(raw,str)
    for seed in (42,71):
        # After a failed reading separate rushed syllables in the next take.
        pace=max(.85,speed*.94) if seed==71 and quick and best_error>2 else speed
        params=dict(ref_wav=raw,style=style,speed=pace,n_candidates=1,
                    cfm_steps=8 if quick and seed==42 else 14,cfm_method="midpoint" if studio else "euler",seed=seed)
        try:
            wav,_=synth.synthesize(chunk,**params)
            if synth.mixed and (not np.isfinite(wav).all() or wav.size<2400 or np.max(np.abs(wav))<.005):
                raise ArithmeticError("Invalid GPU output")
        except Exception as error:
            if not synth.gpu or isinstance(error,ValueError):
                raise
            synth.gpu=False
            synth.mixed=False
            for key,name in (("s2_blocks","stage2_blocks"),("cfm_step","cfm_step")):
                setattr(synth,key,ort.InferenceSession(str(bundle/"onnx"/(name+".onnx")),
                        synth._sess_opts,providers=["CPUExecutionProvider"]))
            wav,_=synth.synthesize(chunk,**params)
        if (wav.size<2400 or wav.size>24000*20 or not np.isfinite(wav).all() or
            np.max(np.abs(wav))<.005):
            continue
        if quick:
            try:
                if listener.exact(wav,chunk):
                    return wav
            except Exception:
                listener.fast=None
        wav,heard = listener.check_onset(wav,chunk)
        error = distance(chunk,heard)
        if error<best_error or (compare and error==best_error and
                voice_similarity(synth,wav)>voice_similarity(synth,best)):
            best_error,best = error,wav
        if not error and (not compare or quick or wav.size<24000):
            break
        # The optional speed preset can skip a retry for small spelling
        # differences. Always retry changes to short words, negations or numbers.
        if quick and seed==42 and error<=3 and len(spelling(chunk))>=32:
            expected_words = re.findall("[а-яё]+",chunk.lower().replace("ё","е"))
            heard_words = re.findall("[а-яё]+",heard.lower().replace("ё","е"))
            sensitive = r"^(?:не|нет|без|нол|один|одн|дв|три|тре|четыр|пят|шест|сем|вос|дев|деся|сто|сот|тысяч|милли|сорок|код|руб|минут|час|процент)"
            if (not re.search(r"\d",chunk) and len(expected_words)==len(heard_words)
                and all(a==b or (min(len(a),len(b))>=6 and a[:4]==b[:4]
                        and not re.match(sensitive,a) and not re.match(sensitive,b))
                        for a,b in zip(expected_words,heard_words))):
                break
    if best is None:
        raise ValueError("Invalid audio")
    return best

def conversational_clip(wav):
    # 10 ms envelopes, preserving weak syllables and breaths inside the phrase.
    frames=wav[:wav.size//240*240].reshape(-1,240)
    if len(frames)<10:
        return wav
    levels=np.sqrt(np.mean(frames**2,axis=1))
    high=float(np.percentile(levels,92))
    speech=np.flatnonzero(levels>max(.00045,high*.008))
    if high<.002 or speech.size<6:
        return wav
    start=max(0,(int(speech[0])-5)*240)
    end=min(wav.size,(int(speech[-1])+9)*240)
    clip=wav[start:end].copy()
    # Match the loudest syllables gently without flattening the pitch contour.
    gain=min(float(np.clip(.115/high,.82,1.22)),.975/float(np.max(np.abs(clip))))
    clip*=gain
    fade=np.linspace(0,1,96,dtype=np.float32)
    clip[:96]*=fade
    clip[-96:]*=fade[::-1]
    return clip


class Renderer:
    def __init__(self):
        # The recognizer does not share weights or state with the synthesizer.
        # Overlap disk reads and initialization only at worker startup.
        with ThreadPoolExecutor(max_workers=1) as pool:
            listener = pool.submit(Listener)
            self.synth = create_synth()
            self.listener = listener.result()
        self.owner = None
        self.cache = {}

    def render(self,job):
        started=time.perf_counter()
        profile=job["reference"]
        studio=bool(re.fullmatch(r"studio:(?:male|female):[0-9]{1,6}",profile))
        raw = profile if studio else base64.b64decode(profile, validate=True)
        count = job.get("windows",1)
        if count not in (1,2,3) or (count>1 and len(raw)!=count*352800):
            raise ValueError("Invalid windows")
        self.synth.windows = count
        owner = (profile if studio else hashlib.sha256(raw).digest(),count)
        if self.owner != owner:
            self.cache.clear()
            self.synth._voice = None
            self.owner = owner
        if job.get("warm") is True:
            self.synth.extract_reference_voice(raw)
            try:
                self.listener.load_fast()
            except Exception:
                self.listener.fast=None
            return b"ready"
        speed = float(job["speed"])
        style = job["style"]
        quick = job.get("quick") is True
        fresh = job.get("fresh") is True or (quick and not job["phone"])
        if not .85<=speed<=1.15 or style not in ("neutral","happy","adaptive"):
            raise ValueError("Invalid settings")
        text=job["text"]
        if studio and profile.startswith("studio:female:"):
            for old,new in (("Понял, завершаю","Поняла, завершаю"),("Я не расслышал часть","Я не расслышала часть"),
                            ("Я пока не определил,","Я пока не определила,"),("Пока не нашёл подтверждённого","Пока не нашла подтверждённого")):
                if text.startswith(old):
                    text=new+text[len(old):]
                    break
        chunks = phrases(text)
        result = []
        if style == "adaptive" and not studio:
            chunks = [part for chunk in chunks for part in re.split(r"(?<=[!?…])\s+|(?<=[а-яёА-ЯЁ]{3}\.)\s+(?=[А-ЯЁ])",chunk,maxsplit=1) if part]
        pause = 0
        for chunk in chunks:
            rate, emotion, after = delivery(chunk,speed,style,studio)
            key = (hashlib.sha256(chunk.encode()).digest(), rate, emotion, quick, style)
            if fresh or key not in self.cache:
                wav = select_take(self.synth,self.listener,chunk,raw,rate,emotion,quick,style=="adaptive")
                if style=="adaptive":
                    wav=conversational_clip(wav)
                if not fresh:
                    if len(self.cache)>=16:
                        del self.cache[next(iter(self.cache))]
                    self.cache[key] = wav.astype(np.float32,copy=False)
            else:
                wav = self.cache[key] = self.cache.pop(key)
            if result:
                # The neighbouring clips already preserve up to 130 ms of room.
                extra=max(15,pause-95) if style=="adaptive" else pause
                result.append(np.zeros(24*extra,dtype=np.float32))
            pause = after
            result.append(wav)
        audio = np.concatenate(result)
        if job["phone"]:
            audio = resample_poly(audio,1,3)
        pcm = (np.clip(audio,-1,1)*32767).astype("<i2").tobytes()
        if job["phone"]:
            return pcm
        data = io.BytesIO()
        with wave.open(data,"wb") as target:
            target.setparams((1,2,24000,0,"NONE","not compressed"))
            target.writeframes(pcm)
        if fresh:
            # Private RIFF chunk, milliseconds only. Do not store text or speaker data.
            data.seek(0,2)
            data.write(struct.pack("<4sII",b"lms1",4,round(1000*(time.perf_counter()-started))))
            size=data.tell()
            data.seek(4)
            data.write(struct.pack("<I",size-8))
        return data.getvalue()

def run():
    renderer = Renderer()
    for line in sys.stdin.buffer:
        try:
            audio=renderer.render(json.loads(line))
            print(("gpu:" if renderer.synth.gpu else "cpu:")+base64.b64encode(audio).decode("ascii"),flush=True)
        except Exception:
            print("!",flush=True)
        finally:
            del line

if __name__ == "__main__":
    run()

