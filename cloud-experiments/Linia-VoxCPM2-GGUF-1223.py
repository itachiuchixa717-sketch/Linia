# Colab private notebook, one cell. Do not run until free T4 assigned.
import array, json, os, shutil, socket, struct, subprocess, tempfile, time, urllib.request, wave, signal
from pathlib import Path
REPO='https://github.com/tc-mb/llama.cpp-omni.git'; REV='410b7f162c9a44e690c6b6b0967e628a9f1c53ed'
HF='https://huggingface.co/DennisHuang648/VoxCPM2-GGUF'; HF_REV='169f64d8b98bbaab1761e4ca3a83e6af653456cc'
files=['VoxCPM2-BaseLM-Q8_0.gguf','VoxCPM2-Acoustic-F16.gguf']
out=Path(tempfile.mkdtemp(prefix='linia-gguf-results-',dir='/content')); work=Path(tempfile.mkdtemp(prefix='linia-gguf-build-',dir='/content'))
r={'commit':REV,'weights_revision':HF_REV,'files':files,'scope':'host loopback stream, audible PCM proxy only; no real calls','status':'not_run','runs':[]}; p=None
phase='preflight'; deadline=time.monotonic()+300

def run(cmd, limit, log, cwd=None):
    with (out/log).open('ab') as f:
        proc=subprocess.Popen(cmd,cwd=cwd,stdout=f,stderr=subprocess.STDOUT,start_new_session=True)
        try: rc=proc.wait(timeout=max(1,limit))
        except BaseException:
            os.killpg(proc.pid,signal.SIGKILL); proc.wait(); raise
        if rc: raise RuntimeError(f'{cmd[0]} rc={rc}; see {log}')

def http(path, data=None, timeout=1):
    req=urllib.request.Request('http://127.0.0.1:'+str(port)+path, data=None if data is None else json.dumps(data).encode(),headers={'Content-Type':'application/json'})
    return urllib.request.urlopen(req,timeout=timeout)

def stream(label,text):
    payload={'model':'voxcpm','input':'(A calm native Russian woman, conversational support operator)'+text,'voice':'default','seed':42,'cfg_value':2.0,'inference_timesteps':10,'max_steps':80}
    t=time.perf_counter(); first=None; first_audible=None; data=bytearray(); offset=None; rate=None; channels=None; seen=0
    with http('/v1/audio/speech/stream',payload,45) as f:
        while True:
            block=f.read1(8192); arrival=(time.perf_counter()-t)*1000
            if not block: break
            data.extend(block)
            if offset is None and len(data)>=44:
                assert data[:4]==b'RIFF' and data[8:12]==b'WAVE'
                pos=12
                while pos+8<=len(data):
                    tag=data[pos:pos+4]; size=struct.unpack_from('<I',data,pos+4)[0]
                    if tag==b'fmt ' and pos+8+size<=len(data):
                        fmt,channels,rate,_,_,bits=struct.unpack_from('<HHIIHH',data,pos+8); assert fmt==1 and bits==16
                    if tag==b'data': offset=pos+8;break
                    pos+=8+size+(size%2)
            if offset is not None and len(data)>=offset+2:
                if first is None: first=arrival
                window=max(1,int(rate*.01))*channels*2
                while first_audible is None and offset+seen+window<=len(data):
                    a=array.array('h'); a.frombytes(data[offset+seen:offset+seen+window]); seen+=window
                    if sum(x*x for x in a)/len(a)>=(.003*32768)**2: first_audible=arrival
            if arrival>60000: raise TimeoutError('request >60s')
    assert offset is not None and first is not None and first_audible is not None, 'no verified audible PCM'
    pcm=data[offset:]; assert len(pcm)%(2*channels)==0
    wav=out/(label+'.wav')
    with wave.open(str(wav),'wb') as w: w.setnchannels(channels);w.setsampwidth(2);w.setframerate(rate);w.writeframes(pcm)
    r['runs'].append({'label':label,'payload':payload,'first_pcm_ms':first,'first_audible_pcm_ms':first_audible,'full_ms':(time.perf_counter()-t)*1000,'duration_s':len(pcm)/(2*channels*rate),'wav':wav.name})

try:
    info=subprocess.check_output(['nvidia-smi','--query-gpu=name,memory.total,compute_cap','--format=csv,noheader'],text=True,timeout=10).strip();r['gpu']=info
    assert 'T4' in info and '7.5' in info,'expected free T4, inspect actual device'
    phase='clone pinned source';run(['git','init',str(work)],10,'build.log');run(['git','-C',str(work),'fetch','--depth=1',REPO,REV],60,'build.log');run(['git','-C',str(work),'checkout','--detach','FETCH_HEAD'],20,'build.log');assert subprocess.check_output(['git','-C',str(work),'rev-parse','HEAD'],text=True).strip()==REV
    phase='configure CUDA sm75';run(['cmake','-B','build','-S','.','-DCMAKE_BUILD_TYPE=Release','-DGGML_CUDA=ON','-DCMAKE_CUDA_ARCHITECTURES=75'],max(1,deadline-time.monotonic()),'build.log',work)
    phase='compile server';run(['cmake','--build','build','--target','llama-tts-server','-j2'],max(1,deadline-time.monotonic()),'build.log',work)
    binary=work/'build/bin/llama-tts-server'; assert binary.is_file()
    phase='download public pinned weights';
    for fname in files: run(['curl','-fL','--max-time','120','-o',str(work/fname),HF+'/resolve/'+HF_REV+'/'+fname],130,'download.log')
    phase='server readiness';
    with socket.socket() as s:s.bind(('127.0.0.1',0));port=s.getsockname()[1]
    helptext=subprocess.run([str(binary),'--help'],capture_output=True,timeout=10,text=True);assert '--host' in helptext.stdout+helptext.stderr,'could not verify loopback host option'
    with (out/'server.log').open('wb') as log:
        launch=[str(binary),'--voxcpm2-base-lm',str(work/files[0]),'--voxcpm2-acoustic',str(work/files[1]),'--host','127.0.0.1','--port',str(port)];r['server_command']=launch
        t=time.perf_counter();p=subprocess.Popen(launch,stdout=log,stderr=subprocess.STDOUT,start_new_session=True)
        while time.perf_counter()-t<60:
            if p.poll() is not None: raise RuntimeError('server exited')
            try:
                with http('/v1/audio/speech/models') as f: r['model_info']=json.loads(f.read());break
            except (OSError,ValueError):time.sleep(.4)
        else: raise TimeoutError('server readiness 60s')
        r['startup_ms']=(time.perf_counter()-t)*1000
        phase='cold and two warmed stream requests';stream('cold','Уточните, пожалуйста, соединение уже восстановилось?');stream('warm1','Верно понимаю, в обычном окне страница не открывается?');stream('warm2','Давайте проверим, не потерялось ли соединение.');r['status']='completed'
except Exception as e:
    r['status']='blocked';r['phase']=phase;r['error']=repr(e)
finally:
    if p is not None and p.poll() is None: os.killpg(p.pid,signal.SIGTERM);p.wait(timeout=10)
    (out/'report.json').write_text(json.dumps(r,ensure_ascii=False,indent=2)); zip_path=shutil.make_archive(str(out),'zip',out);print(json.dumps(r,ensure_ascii=False,indent=2));print('Artifacts:',zip_path)
    for file in sorted(out.glob('*.wav')):
        from IPython.display import display, Audio
        display(Audio(filename=str(file),normalize=False))
