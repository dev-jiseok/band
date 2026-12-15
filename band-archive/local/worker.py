"""Loopback only. Bind credentials to one trusted Site origin; never expose this service on a LAN."""
from __future__ import annotations
import os, json, re, time, hmac, secrets, argparse, threading, hashlib, math
from urllib.parse import urlsplit,parse_qsl
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
import sync

ROOT=Path(os.getenv("BAND_WORKDIR",str(Path.home()/".band-worker"))).resolve()
jobs=ThreadPoolExecutor(max_workers=1)
lock=threading.RLock()
running=set()
# Only files verified by this process may be served to an uploader.
validated={}
SOURCES={"mp4":"source.mp4","wav":"external.wav"}
ACTIVE={"pending","analyzing","rendering","validating"}

def stamp(path):
    try:
        st=path.stat()
    except FileNotFoundError:
        return None
    return st.st_dev,st.st_ino,st.st_size,st.st_mtime_ns,st.st_ctime_ns

def verified(state):
    job=state.get("job")
    if state.get("status")!="ready" or not job or not re.fullmatch("[a-f0-9]{64}",job):
        return False
    signature=validated.get(job)
    return signature is not None and signature==stamp(ROOT/(job+".mp4"))

def copy_info(folder):
    """Headers for partially received pairs, with no filenames or file data."""
    result={}
    for kind,name in SOURCES.items():
        target=folder/name
        part=target.with_suffix(".part")
        marker=target.with_suffix(".length")
        if target.is_file():
            total=size=target.stat().st_size
        elif marker.is_file():
            total=int(marker.read_text())
            size=part.stat().st_size if part.exists() else 0
            # A process can stop after the final write but before rename.
            if size==total and total>0:
                part.replace(target)
        else:
            continue
        result[kind]={"size":size,"total":total}
    return result

def receive(folder,kind,offset,total,data):
    """Retries only acknowledge byte-identical chunks from the same file."""
    if kind not in SOURCES or not 0<=offset<offset+len(data)<=total:
        raise sync.Failure("LENGTH")
    target=folder/SOURCES[kind]
    part=target.with_suffix(".part")
    marker=target.with_suffix(".length")
    with lock:
        folder.mkdir(mode=0o700,exist_ok=True)
        current=copy_info(folder).get(kind)
        size=current["size"] if current else 0
        if offset>size or current and total!=current["total"]:
            raise sync.Failure("CHUNK_MISMATCH")
        if offset<size:
            existing=target if target.exists() else part
            with existing.open("rb") as f:
                f.seek(offset)
                if f.read(len(data))!=data:raise sync.Failure("CHUNK_MISMATCH")
        else:
            sync.room(folder,total-offset)
            if not current:
                if part.exists():raise sync.Failure("CHUNK_MISMATCH")
                tmp=marker.with_suffix(".length.tmp")
                tmp.write_text(str(total))
                tmp.replace(marker)
            with part.open("ab") as f:
                try:
                    f.write(data)
                    f.flush()
                except OSError:
                    f.truncate(offset)
                    raise
        if part.exists() and part.stat().st_size==total and not target.exists():
            part.replace(target)

def status(folder):
    """Resume only work which had already been explicitly requested."""
    with lock:
        d=read(folder)
        copies=copy_info(folder)
        if not d:
            return {"status":"copying","progress":0,"copies":copies}
        if folder not in running:
            if d["status"] in ACTIVE or (d["status"]=="ready" and not verified(d)):
                action=d.get("action")
                if action is None and d["status"]=="ready":action="render"
                if d.get("version")!=sync.VERSION or action not in ("analyze","render"):
                    d.update(status="failed",error="INTERRUPTED")
                    d.pop("proof",None)
                else:
                    start(folder,action,d.get("settings"))
                    d=read(folder)
        return dict({k:v for k,v in d.items() if k not in ("inputs","settings","action")},copies=copies)

def save(folder,data):
    with lock:
        tmp=folder/"state.tmp"
        tmp.write_text(json.dumps(data,allow_nan=False))
        tmp.replace(folder/"state.json")
def read(folder):
    f=folder/"state.json"
    return json.loads(f.read_text()) if f.exists() else {}
def start(folder,action,settings=None):
    with lock:
        if folder in running: return
        state=read(folder)
        if action=="render" and ("confidence" not in state or settings is None or settings.get("approved") is not True):
            raise sync.Failure("APPROVAL_REQUIRED")
        if action=="analyze":
            # Failed reanalysis must never expose an old approval or timing.
            state={k:v for k,v in state.items() if k in ("attempt","inputs")}
        elif action=="render":
            if state.get("version")!=sync.VERSION:raise sync.Failure("INTERRUPTED")
            for k in ("job","proof","size"):
                state.pop(k,None)
            state["settings"]=settings
        else:
            raise sync.Failure("INVALID_ACTION")
        state.update(status="pending",action=action,progress=0,error=None,attempt=state.get("attempt",0)+1,version=sync.VERSION)
        save(folder,state)
        running.add(folder)
        jobs.submit(process,folder,state,action)
def process(folder,state,action):
    video,wav=folder/"source.mp4",folder/"external.wav"
    def step(p):
        state["progress"]=p
        if p==80 and action=="render":state.update(status="validating")
        save(folder,state)
    try:
        state["status"]="analyzing" if action=="analyze" else "rendering"
        step(1)
        if not video.is_file() or not wav.is_file():raise sync.Failure("MISSING_FILE")
        checks=[sync.checksum(f) for f in [video,wav]]
        if state.get("inputs") and checks!=state["inputs"]: raise sync.Failure("INPUT_CHANGED")
        state["inputs"]=checks
        if action=="analyze":
            state.update(sync.analyze(video,wav,step))
            state.update(status="needs_review" if state.get("reason") else "analyzed")
        else:
            config=state["settings"]
            shift,ppm,required=float(config["offset"]),float(config["drift"]),bool(config["surround"])
            if not all(map(math.isfinite,(shift,ppm))):raise sync.Failure("INVALID_TIMING")
            shift,ppm=shift or 0.,ppm or 0.
            job=hashlib.sha256(json.dumps([sync.VERSION,checks,shift,ppm,required]).encode()).hexdigest()
            out=ROOT/(job+".mp4")
            prior=stamp(out)
            marker=out.with_suffix(".sha256")
            if prior and marker.is_file() and sync.checksum(out)==marker.read_text():
                step(80)
                sync.validate(video,out,required,sync.probe(wav)["audio"]["channels"])
            else:
                state.update(sync.render(video,wav,out,shift,ppm,required,step))
                prior=stamp(out)
                tmp=out.with_suffix(".sha256.tmp")
                tmp.write_text(sync.checksum(out))
                tmp.replace(marker)
            if prior is None or prior!=stamp(out):raise sync.Failure("INPUT_CHANGED")
            validated[job]=prior
            result=dict(job=job,audioOffsetMs=shift,audioDriftPpm=ppm,audioSyncConfidence=state["confidence"],audioProcessedAt=int(time.time()*1000),digest=out.with_suffix(".sha256").read_text(),surround=required)
            msg=json.dumps(result,separators=(",",":"),allow_nan=False)
            signature=hmac.digest(key,msg.encode(),"sha256").hex()
            state.update(status="ready",offset=shift,drift=ppm,surround=required,proof=dict(message=msg,signature=signature),size=out.stat().st_size,job=job)
        step(100)
    except Exception as e:
        state.update(status="failed",error=str(e) if isinstance(e,sync.Failure) else ("DISK_FULL" if getattr(e,"errno",0)==28 else "PROCESSING_ERROR"))
        save(folder,state)
    finally:
        with lock:running.discard(folder)

class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args):pass
    def send(self,data,status=200,kind="application/json"):
        if not isinstance(data,bytes):data=json.dumps(data).encode()
        self.send_response(status)
        self.send_header("Access-Control-Allow-Origin",origin)
        self.send_header("Access-Control-Allow-Headers","Authorization, Content-Type")
        self.send_header("Access-Control-Allow-Methods","POST, OPTIONS")
        self.send_header("Access-Control-Allow-Private-Network","true")
        self.send_header("Cache-Control","no-store")
        self.send_header("Content-Type",kind)
        self.send_header("Content-Length",str(len(data)))
        self.end_headers()
        if data:self.wfile.write(data)
    def do_OPTIONS(self):
        if self.headers.get("Origin")!=origin:return self.send_error(403)
        self.send(b"",204)
    def do_POST(self):
        if self.headers.get("Origin")!=origin or not hmac.compare_digest(self.headers.get("Authorization",""),"Bearer "+token):return self.send_error(403)
        try:self.dispatch()
        except sync.Failure as e:self.send(dict(error=str(e)),422)
        except (BrokenPipeError,ConnectionResetError):pass
        except Exception as e:self.send(dict(error="DISK_FULL" if getattr(e,"errno",0)==28 else "LOCAL_REQUEST"),400)
    def dispatch(self):
        url=urlsplit(self.path)
        args=dict(parse_qsl(url.query))
        size=int(self.headers.get("Content-Length","0"))
        if not 0<=size<=16777216:raise sync.Failure("FILE_SIZE")
        if url.path=="/ping":return self.send({"version":sync.VERSION})
        uid=args["id"]
        if not re.fullmatch(r"[a-f0-9-]{36}",uid):raise sync.Failure("INVALID_ID")
        folder=ROOT/uid
        if url.path=="/chunk":
            data=self.rfile.read(size)
            if len(data)!=size:raise sync.Failure("LENGTH")
            receive(folder,args["kind"],int(args["start"]),int(args["total"]),data)
            return self.send({"accepted":size})
        if not folder.is_dir():raise sync.Failure("MISSING_FILE")
        body=json.loads(self.rfile.read(size) or b"{}")
        if url.path in ("/analyze","/render"):
            if not (folder/"source.mp4").exists() or not (folder/"external.wav").exists():raise sync.Failure("MISSING_FILE")
            start(folder,url.path[1:],body)
        elif url.path=="/preview":
            clip=sync.preview(folder/"source.mp4",folder/"external.wav",float(body["offset"]),float(body["drift"]),float(body["where"]))
            return self.send(clip,200,"audio/wav")
        elif url.path=="/slice":
            d=read(folder)
            if not verified(d) or body.get("job",d["job"])!=d["job"]:
                raise sync.Failure("NOT_READY")
            a,b=int(body["start"]),int(body["end"])
            if not 0<=a<b<=d["size"] or b-a>16777216:raise sync.Failure("LENGTH")
            with open(ROOT/(d["job"]+".mp4"),"rb") as f:
                f.seek(a)
                chunk=f.read(b-a)
                if len(chunk)!=b-a or not verified(d):raise sync.Failure("NOT_READY")
                return self.send(chunk,200,"video/mp4")
        elif url.path!="/status":raise sync.Failure("INVALID_ACTION")
        self.send(status(folder))

if __name__=="__main__":
    p=argparse.ArgumentParser()
    config=Path(__file__).with_name(".site-origin")
    default_origin=config.read_text().strip() if config.is_file() else "http://127.0.0.1:5197"
    p.add_argument("--origin",default=default_origin)
    p.add_argument("--port",type=int,default=43128)
    options=p.parse_args()
    origin=options.origin.rstrip("/")
    os.umask(0o077)
    ROOT.mkdir(mode=0o700,parents=True,exist_ok=True)
    secret=ROOT/"pair.key"
    if not secret.exists():secret.write_text(secrets.token_urlsafe(32))
    token=secret.read_text().strip()
    if not re.fullmatch(r"[A-Za-z0-9_-]{43}",token):
        raise SystemExit("pair.key 파일이 손상되었습니다. 기존 연결 키를 복원해 주세요.")
    key=hashlib.sha256(token.encode()).digest()
    server=ThreadingHTTPServer(("127.0.0.1",options.port),Handler)
    print("Local audio worker ·",origin,"· 127.0.0.1:"+str(server.server_port))
    print("연결 키 파일",secret,"· 이 파일의 내용을 밴드 설정에 입력하세요. 다른 사람과 공유하지 마세요.",flush=True)
    server.serve_forever()
