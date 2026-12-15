"""Opt-in two-hour generated fixture. Never reads or deletes user footage."""
import tempfile,resource,time
from pathlib import Path
from sync import ff,analyze
with tempfile.TemporaryDirectory() as tmp:
    v,w=Path(tmp)/"test.mp4",Path(tmp)/"test.wav"
    ff("-f","lavfi","-i","anoisesrc=sample_rate=8000:duration=7200:amplitude=0.3:seed=42","-c:a","pcm_s16le",w)
    ff("-f","lavfi","-i","color=size=64x32:rate=1:duration=7200","-i",w,"-af","adelay=2000:all=1,atrim=duration=7200","-c:v","libx264","-c:a","aac","-b:a","24k",v)
    start=time.time()
    out=analyze(v,w)
    print(out,round(time.time()-start,2),"seconds",resource.getrusage(resource.RUSAGE_SELF).ru_maxrss,"peak RSS")
    assert out["reason"] is None and max(abs(out["offset"]-2000+out["drift"]*s/1000) for s in [0,3600,7200])<50
