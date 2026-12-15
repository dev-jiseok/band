"""Local-only alignment. All positions use seconds from the first video frame."""
from __future__ import annotations
import json, os, math, re, shutil, subprocess, struct, hashlib, statistics
from pathlib import Path
import numpy as np
import spherical
from scipy.signal import fftconvolve, butter, sosfilt

RATE = 8000
BAND = butter(3, [100, 3150], fs=RATE, btype="bandpass", output="sos")
VERSION = "align-1.2"
class Failure(Exception):
    pass

def run(args, code="FFMPEG_ERROR"):
    try:
        p = subprocess.run([str(s) for s in args], stdout=subprocess.PIPE, stderr=subprocess.PIPE, stdin=subprocess.DEVNULL)
    except OSError as e:
        raise Failure("TOOL_UNAVAILABLE") from e
    if p.returncode:
        raise Failure("DISK_FULL" if b"No space left" in p.stderr else code)
    return p

def ff(*args):
    return run(["ffmpeg","-nostdin","-hide_banner","-loglevel","error",*args])

def probe(path):
    if not Path(path).is_file(): raise Failure("MISSING_FILE")
    p=run(["ffprobe","-v","error","-print_format","json","-show_format","-show_streams",path],"INVALID_FILE")
    d=json.loads(p.stdout)
    out={k:next((s for s in d["streams"] if s["codec_type"]==k),None) for k in ["video","audio"]}
    for s in out.values():
        if s:
            s["seconds"]=float(s.get("duration",d["format"].get("duration",0)))
            s["start"]=float(s.get("start_time",0))
            # FFmpeg input seeks are relative to the container timeline, not
            # the stream selected by -map. A delayed camera mic is common.
            s["file_start"]=float(d["format"].get("start_time",0))
    return out

def checksum(path):
    with open(path,"rb") as f:
        return hashlib.file_digest(f,"sha256").hexdigest()

def room(path,need):
    if shutil.disk_usage(path).free < need+128*1024**2: raise Failure("DISK_FULL")

def extract(path,pos,duration):
    data=ff("-ss",max(0,pos),"-i",path,"-map","0:a:0","-t",duration,"-ac",1,"-ar",RATE,"-f","f32le","pipe:1").stdout
    x=np.frombuffer(data,dtype="<f4")
    if len(x)<RATE//2 or not np.all(np.isfinite(x)):return np.array([])
    y=sosfilt(BAND,x-np.mean(x))
    return y/max(np.std(y),1e-6)

def match(x,y):
    """Normalized cross correlation of x inside y, with a distinctness check."""
    n=len(x)
    if n<RATE//2 or len(y)<=n or min(np.std(x),np.std(y))<0.01:return None
    sums=np.cumsum(np.r_[0.,y*y])
    power=np.maximum(sums[n:]-sums[:-n],1e-9)
    corr=np.abs(fftconvolve(y,x[::-1],mode="valid"))/np.sqrt(np.dot(x,x)*power)
    k=int(corr.argmax())
    peak=float(corr[k])
    corr[max(0,k-RATE//12):k+RATE//12]=0
    margin=peak-float(corr.max())
    if peak<0.135 or margin<0.055:return None
    return k/RATE,min(1.0,peak*1.7,margin*4)

def fit(pairs, expected):
    if len(pairs)<3:return dict(offset=0,drift=0,confidence=0,reason="LOW_CONFIDENCE")
    slopes=[(v2-v)/(e2-e) for e,v,_ in pairs for e2,v2,_ in pairs if e2-e>0.5]
    if not slopes:return dict(offset=0,drift=0,confidence=0,reason="LOW_CONFIDENCE")
    a=statistics.median(slopes)
    b=statistics.median([v-a*e for e,v,_ in pairs])
    err=max(abs(a*e+b-v) for e,v,_ in pairs)
    confidence=statistics.median(p[2] for p in pairs)*len(pairs)/expected
    reason=None
    if err>.04 or abs(a-1)>.003:reason="DISCONTINUITY"
    elif confidence<.38 or len(pairs)<expected-1:reason="LOW_CONFIDENCE"
    return dict(offset=round(1000*b,2),drift=round((a-1)*1e6,2),confidence=round(confidence,3),reason=reason)

def inspect(mp4,wav):
    v=probe(mp4)
    w=probe(wav)["audio"]
    if not v["video"] or v["video"]["seconds"]<=0: raise Failure("INVALID_VIDEO")
    if not w or w["codec_name"] not in ("pcm_s16le","pcm_s24le","pcm_f32le") or w["channels"] not in (1,2) or not w["seconds"]:raise Failure("INVALID_WAV")
    return v["video"],v["audio"],w

def analyze(mp4,wav,progress=lambda *x:None):
    video,ref,ext=inspect(mp4,wav)
    dur=video["seconds"]
    out=dict(offset=0,drift=0,confidence=0,duration=dur,channels=ext["channels"],reference=bool(ref))
    if not ref:return dict(out,reason="NO_REFERENCE")
    if min(ref["seconds"],dur,ext["seconds"])<7:return dict(out,reason="TOO_SHORT")
    start=ref["start"]-video["start"]
    limit=min(dur,ref["seconds"]+start)
    if limit-max(0,start)<7:return dict(out,reason="TOO_SHORT")
    video_origin=video["start"]-video["file_start"]
    # Bounded windows even when both sources span hours.
    search=max(10,min(300,int(os.environ.get("BAND_SEARCH_SEC","90"))))
    pairs=[]
    missed_interior=False
    for i,t in enumerate(np.linspace(max(1.4,start+1.4),limit-1.4,9)):
        t=float(t)
        pred=t if not pairs else t-(pairs[-1][1]-pairs[-1][0])
        span=search if not pairs else min(search, max(5,abs(t-pairs[-1][1])*.004+2))
        left=max(0,pred-span-1)
        right=min(ext["seconds"],pred+span+1)
        hit=None
        if right-left>2:
            x=extract(mp4,t-1+video_origin,2)
            y=extract(wav,left,right-left)
            hit=match(x,y)
            if hit:pairs.append((left+hit[0]+1,t,hit[1]))
        if hit is None and 0<i<8:missed_interior=True
        progress(5+int(78*(i+1)/9))
    out.update(fit(pairs,9))
    if not out["reason"]:
        a=1+out["drift"]/1e6
        b=out["offset"]/1000
        if missed_interior or b>5 or dur-(a*ext["seconds"]+b)>5 or ref["seconds"]<dur*.9:
            out["reason"]="PARTIAL_RECORDING"
        elif pairs[-1][1]-pairs[0][1]<dur*.6:out["reason"]="LOW_CONFIDENCE"
    return out

def alignment(offset,drift,duration,gain=0):
    a=1+drift/1e6
    if not (.98<a<1.02 and math.isfinite(offset) and abs(offset)<=86400000): raise Failure("INVALID_TIMING")
    chain=["asetpts=PTS-STARTPTS","volume=%.5fdB"%gain]
    if drift:chain.append("atempo=%.12f"%(1/a))
    if offset<0: chain+=["atrim=start=%.7f"%(-offset/1000),"asetpts=PTS-STARTPTS"]
    elif offset>0:chain+=["adelay=%dS:all=1"%round(offset*48)]
    return ",".join(["aresample=48000",*chain,"apad","atrim=end_sample=%d"%round(duration*48000),"asetpts=N/SR/TB"])

def preview(mp4,wav,offset,drift,where):
    video,ref,w=inspect(mp4,wav)
    dur=video["seconds"]
    if not 0<=where<=1:raise Failure("INVALID_TIMING")
    alignment(offset,drift,dur)
    t=max(0,(dur-7)*where)
    # Seek each input before filtering. Keep the same absolute relation after seeking.
    a=1+drift/1e6
    e=max(0,min(w["seconds"]-.1,(t-offset/1000)/a-.25))
    filt=alignment(offset+1000*(a*e-t),drift,7,-4)
    args=["-ss",e,"-i",wav]
    if ref:
        delta=ref["start"]-video["start"]
        r=max(t,delta)+video["start"]-video["file_start"]
        args+=["-ss",r,"-i",mp4,"-filter_complex",
        f"[0:a:0]{filt},aformat=channel_layouts=mono[ext];[1:a:0]{alignment(max(0,delta-t)*1000,0,7,-4)},aformat=channel_layouts=mono[ref];[ref][ext]join=inputs=2:channel_layout=stereo[out]","-map","[out]"]
    else:args+=["-vn","-af",filt]
    return ff(*args,"-t",7,"-c:a","pcm_s16le","-f","wav","pipe:1").stdout

def spatial(path,v):
    # Compare both FFprobe side data and projection boxes in moov. Never scan mdat.
    side=[d for d in v.get("side_data_list",[]) if d.get("side_data_type") in ("Spherical Mapping","Stereo 3D")]
    boxes={}
    with open(path,"rb") as f:
        end=os.fstat(f.fileno()).st_size
        while f.tell()+8<=end:
            start=f.tell()
            size,tag=struct.unpack(">I4s",f.read(8))
            if size==1:size=struct.unpack(">Q",f.read(8))[0]
            if not size:size=end-start
            if size<8 or start+size>end:raise Failure("INVALID_VIDEO")
            if tag==b"moov":
                if size>96*1024*1024:raise Failure("METADATA_REVIEW")
                block=f.read(start+size-f.tell())
                for name in (b"sv3d",b"st3d",b"proj",b"equi",b"uuid"):
                    for m in re.finditer(name,block):
                        j=m.start()
                        if j<4: continue
                        length=int.from_bytes(block[j-4:j],"big")
                        if not 8<=length<=1048576 or j-4+length>len(block):continue
                        box=block[j+4:j-4+length]
                        if name==b"uuid" and b"GSpherical" not in box:continue
                        if name==b"sv3d" and b"proj" not in box:continue
                        if name==b"proj" and b"equi" not in box:continue
                        boxes[name]=hashlib.sha256(box).hexdigest() if name not in (b"sv3d",b"proj") else True
                break
            f.seek(start+size)
    return side,boxes

def levels(path):
    p=run(["ffmpeg","-nostdin","-hide_banner","-nostats","-i",path,"-map","0:a:0","-af","ebur128=peak=true:framelog=verbose","-f","null","-"])
    s=p.stderr.decode(errors="ignore")
    peak=re.findall(r"Peak:\s+([-\d.inf]+) dBFS",s)
    loud=re.findall(r"I:\s+([-\d.inf]+) LUFS",s)
    if not peak or not loud or not math.isfinite(float(peak[-1])):raise Failure("AUDIO_LEVEL")
    return float(peak[-1]),float(loud[-1])

def validate(mp4,out,required,channels):
    v=probe(mp4)["video"]
    result=probe(out)
    x,a=result["video"],result["audio"]
    if not x or not a or abs(a["start"]-x["start"])>.05 or any(v.get(k)!=x.get(k) for k in ("width","height","codec_name","r_frame_rate","nb_frames")) or abs(v["seconds"]-x["seconds"])>.05 or abs(a["seconds"]-x["seconds"])>.10 or a["channels"]!=channels or a["sample_rate"]!="48000" or a["codec_name"]!="aac":
        raise Failure("VALIDATION_FAILED")
    before=spatial(mp4,v)
    if before!=spatial(out,x):raise Failure("METADATA_CHANGED")
    if required and not any(q.get("projection")=="equirectangular" for q in before[0]):
        raise Failure("NO_360_METADATA")
    if levels(out)[0]>=0:raise Failure("CLIPPING")

def render(mp4,wav,out,offset,drift,required,progress=lambda *x:None):
    video,ref,ext=inspect(mp4,wav)
    dur=video["seconds"]
    room(out.parent,mp4.stat().st_size+int(dur*26000))
    metadata=spatial(mp4,video)
    if required and not any(q.get("projection")=="equirectangular" for q in metadata[0]):
        raise Failure("NO_360_METADATA")
    alignment(offset,drift,dur)
    if offset/1000>=dur or ext["seconds"]*(1+drift/1e6)+offset/1000<=0:
        raise Failure("INVALID_TIMING")
    peak,lufs=levels(wav)
    gain=min(0,-2-peak)
    progress(25)
    tmp=out.with_suffix(".pending.mp4")
    # Stream copy preserves the first video packet timestamp. Shift that
    # packet to zero to match the normalized external audio timeline.
    ff("-y","-itsoffset",video["file_start"]-video["start"],"-i",mp4,"-i",wav,"-map","0:v:0","-map","1:a:0","-map_metadata","0",
       "-c:v","copy","-af",alignment(offset,drift,dur,gain),"-c:a","aac","-ar","48000",
       "-b:a","192k",*([] if any(metadata) else ["-movflags","+faststart"]),tmp)
    if any(metadata) and spatial(tmp,probe(tmp)["video"])!=metadata:
        if not any(q.get("projection")=="equirectangular" for q in metadata[0]):
            raise Failure("METADATA_REVIEW")
        try:spherical.restore(mp4,tmp)
        except (ValueError,struct.error) as e:raise Failure("METADATA_CHANGED") from e
    progress(80)
    validate(mp4,tmp,required,ext["channels"])
    tmp.replace(out)
    return dict(gain=gain,peak=peak,lufs=lufs)
