from pathlib import Path
import json, secrets, struct, unittest, tempfile, hmac, time, shutil
from unittest.mock import patch
import sync, worker

def sphere_fixture(path):
    """A tiny synthetic 2:1 test movie only, with a mono spherical v2 sample entry."""
    def box(name,body):return struct.pack(">I4s",len(body)+8,name)+body
    sync.ff("-f","lavfi","-i","testsrc2=duration=12:size=160x80:rate=8",
            "-f","lavfi","-i","anoisesrc=duration=12:sample_rate=48000:seed=752:amplitude=0.2","-c:v","libx264","-c:a","aac",path)
    data=bytearray(path.read_bytes())
    assert data.index(b"moov")>data.index(b"mdat")
    pos=data.index(b"avc1",data.index(b"stsd"))-4
    end=pos+int.from_bytes(data[pos:pos+4],"big")
    payload=box(b"st3d",bytes(5))+box(b"sv3d",box(b"svhd",bytes(4)+b"fixture\x00")+box(b"proj",box(b"prhd",bytes(16))+box(b"equi",bytes(20))))
    for tag in [b"moov",b"trak",b"mdia",b"minf",b"stbl",b"stsd",b"avc1"]:
        j=data.index(tag,data.index(b"moov"))-4
        struct.pack_into(">I",data,j,struct.unpack_from(">I",data,j)[0]+len(payload))
    path.write_bytes(data[:end]+payload+data[end:])

class WorkerTest(unittest.TestCase):
    def test_job(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            folder=root/"example"
            folder.mkdir()
            mp4=folder/"source.mp4"
            wav=folder/"external.wav"
            sphere_fixture(mp4)
            sync.ff("-i",mp4,"-vn","-ac","1","-c:a","pcm_s24le",wav)
            original=sync.probe(mp4)["video"]
            self.assertTrue(any(q.get("projection")=="equirectangular" for q in original["side_data_list"]))
            with patch.object(worker,"ROOT",root),patch.object(worker,"key",secrets.token_bytes(32),create=True):
                with self.assertRaisesRegex(sync.Failure,"APPROVAL_REQUIRED"):
                    worker.start(folder,"render",{})
                def complete():
                    for i in range(300):
                        if folder not in worker.running:break
                        time.sleep(.1)
                    return worker.read(folder)
                worker.start(folder,"analyze")
                d=complete()
                self.assertEqual(d["status"],"analyzed",d)
                settings=dict(offset=d["offset"],drift=d["drift"],approved=True,surround=True)
                worker.start(folder,"render",settings)
                d=complete()
                self.assertEqual(d["status"],"ready",d)
                self.assertTrue(hmac.compare_digest(d["proof"]["signature"],hmac.digest(worker.key,d["proof"]["message"].encode(),"sha256").hex()))
                out=root/(d["job"]+".mp4")
                self.assertEqual(sync.probe(out)["audio"]["channels"],1)
                self.assertEqual(sync.spatial(out,sync.probe(out)["video"]),sync.spatial(mp4,original))
                stamp=out.stat().st_mtime_ns
                worker.start(folder,"render",settings)
                self.assertEqual(complete()["status"],"ready")
                self.assertEqual(stamp,out.stat().st_mtime_ns)
                self.assertEqual(worker.read(folder)["attempt"],3)
                self.assertTrue(wav.is_file() and mp4.is_file())

if __name__=="__main__":unittest.main()
