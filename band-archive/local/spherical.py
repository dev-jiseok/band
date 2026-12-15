"""Preserve existing spherical v2 boxes in an unfragmented, single-video MP4.

No projection is inferred from aspect ratio. Only a trailing moov in a new
local rendition can be changed, so media chunk offsets remain valid.
"""
import struct

def boxes(buf, start, end):
    while start < end:
        if end-start<8:raise ValueError("short box")
        n,tag=struct.unpack_from(">I4s",buf,start)
        if n==0:n=end-start
        if n<8 or start+n>end:raise ValueError("unsupported box")
        yield tag,start,start+n
        start+=n

def moov(path):
    end=path.stat().st_size
    with path.open("rb") as f:
        while f.tell()+8<=end:
            pos=f.tell()
            size,tag=struct.unpack(">I4s",f.read(8))
            if size==1:size=struct.unpack(">Q",f.read(8))[0]
            if size<8 or pos+size>end:raise ValueError("bad length")
            if tag==b"moov":
                if size>96*1024**2:raise ValueError("large moov")
                f.seek(pos)
                return pos,bytearray(f.read(size))
            f.seek(pos+size)
    raise ValueError("no moov")

def sample(buf):
    candidates=[]
    def walk(start,end,ancestors,level):
        path=(b"trak",b"mdia",b"minf",b"stbl",b"stsd")
        for tag,i,j in boxes(buf,start,end):
            if level<len(path) and tag==path[level]:
                walk(i+(16 if tag==b"stsd" else 8),j,ancestors+[i],level+1)
            elif level==len(path) and tag in (b"avc1",b"avc3",b"hev1",b"hvc1",b"av01",b"vp09"):
                children=[(k,x,y) for k,x,y in boxes(buf,i+86,j) if k in (b"sv3d",b"st3d")]
                candidates.append((ancestors+[i],j,children))
    walk(8,len(buf),[0],0)
    if len(candidates)!=1:raise ValueError("ambiguous video")
    return candidates[0]

def restore(source,output):
    _,before=moov(source)
    _,_,children=sample(before)
    if not any(k==b"sv3d" and b"equi" in before[i:j] for k,i,j in children):raise ValueError("no spherical v2")
    pos,after=moov(output)
    if pos+len(after)!=output.stat().st_size:raise ValueError("moov must be last")
    chain,end,present=sample(after)
    missing=[bytes(before[i:j]) for k,i,j in children if k not in {p[0] for p in present}]
    extra=b"".join(missing)
    if not extra:raise ValueError("conflicting projection")
    for i in chain:
        length=struct.unpack_from(">I",after,i)[0]
        struct.pack_into(">I",after,i,length+len(extra))
    after[end:end]=extra
    with output.open("r+b") as f:
        f.seek(pos)
        f.write(after)
        f.flush()
