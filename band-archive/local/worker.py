"""Loopback only. Bind credentials to one trusted Site origin; never expose this service on a LAN."""
from __future__ import annotations
import os, json, re, time, hmac, secrets, argparse, threading, hashlib
from urllib.parse import urlsplit,parse_qsl
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
import sync

ROOT=Path(os.getenv("BAND_WORKDIR",str(Path.home()/".band-worker"))).resolve()
jobs=ThreadPoolExecutor(max_workers=1)
lock=threading.RLock()
running=set()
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
        state.update(status="pending",progress=0,error=None,attempt=state.get("attempt",0)+1,version=sync.VERSION)
        state.pop("proof",None)
        if settings:state["settings"]=settings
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
        checks=[sync.checksum(f) for f in [video,wav]]
        if state.get("inputs") and checks!=state["inputs"]: raise sync.Failure("INPUT_CHANGED")
        state["inputs"]=checks
        if action=="analyze":
            state.update(sync.analyze(video,wav,step))
            state.update(status="needs_review" if state.get("reason") else "analyzed")
        else:
            config=state["settings"]
            shift,ppm,required=float(config["offset"]),float(config["drift"]),bool(config["surround"])
            job=hashlib.sha256(json.dumps([sync.VERSION,checks,shift,ppm,required]).encode()).hexdigest()
            out=ROOT/(job+".mp4")
            if out.is_file() and out.with_suffix(".sha256").is_file() and sync.checksum(out)==out.with_suffix(".sha256").read_text():
                sync.validate(video,out,required,sync.probe(wav)["audio"]["channels"])
            else:
                state.update(sync.render(video,wav,out,shift,ppm,required,step))
                out.with_suffix(".sha256").write_text(sync.checksum(out))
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
            folder.mkdir(mode=0o700,exist_ok=True)
            filename={"mp4":"source.mp4","wav":"external.wav"}[args["kind"]]
            target=folder/filename
            temp=target.with_suffix(".part")
            offset,total=int(args["start"]),int(args["total"])
            if not 0<size<=total-offset:raise sync.Failure("LENGTH")
            data=self.rfile.read(size)
            if len(data)!=size:raise sync.Failure("LENGTH")
            with lock:
                if target.exists() or (temp.stat().st_size if temp.exists() else 0)!=offset:raise sync.Failure("CHUNK_MISMATCH")
                sync.room(folder,total-offset)
                with temp.open("ab") as f:f.write(data)
                if temp.stat().st_size==total:temp.replace(target)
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
            if d.get("status")!="ready":raise sync.Failure("NOT_READY")
            a,b=int(body["start"]),int(body["end"])
            if not 0<=a<b<=d["size"] or b-a>16777216:raise sync.Failure("LENGTH")
            with open(ROOT/(d["job"]+".mp4"),"rb") as f:
                f.seek(a)
                return self.send(f.read(b-a),200,"video/mp4")
        elif url.path!="/status":raise sync.Failure("INVALID_ACTION")
        with lock:
            d=read(folder)
            if d.get("status") in ("pending","analyzing","rendering","validating") and folder not in running:
                d.update(status="failed",error="INTERRUPTED")
            self.send({k:v for k,v in d.items() if k not in ("inputs","settings")})

if __name__=="__main__":
    p=argparse.ArgumentParser()
    config=Path(__file__).with_name(".site-origin")
    default_origin=config.read_text().strip() if config.is_file() else "http://127.0.0.1:5197"
    p.add_argument("--origin",default=default_origin)
    origin=p.parse_args().origin.rstrip("/")
    os.umask(0o077)
    ROOT.mkdir(mode=0o700,parents=True,exist_ok=True)
    secret=ROOT/"pair.key"
    if not secret.exists():secret.write_text(secrets.token_urlsafe(32))
    token=secret.read_text().strip()
    key=hashlib.sha256(token.encode()).digest()
    print("Local audio worker ·",origin,"· 127.0.0.1:43128")
    print("연결 키 파일",secret,"· 이 파일의 내용을 밴드 설정에 입력하세요. 다른 사람과 공유하지 마세요.",flush=True)
    ThreadingHTTPServer(("127.0.0.1",43128),Handler).serve_forever()
