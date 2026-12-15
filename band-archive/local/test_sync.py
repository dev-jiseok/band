import unittest, tempfile, shutil, os
from unittest.mock import patch
from pathlib import Path
from scipy.io import wavfile
import numpy as np
from sync import *

class SyncTest(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory()
        self.root=Path(self.temp.name)
        self.mp4=self.root/"source.mp4"
        self.wav=self.root/"sound.wav"
        self.out=self.root/"out.mp4"
        self.sr=16000
        self.length=36
        self.rng=np.random.default_rng(421)
        self.x=self.rng.normal(0,.1,self.sr*self.length).astype("float32")
    def tearDown(self):self.temp.cleanup()
    def movie(self,x=None):
        input=self.root/"ref.wav"
        wavfile.write(input,self.sr,self.x if x is None else x)
        ff("-y","-f","lavfi","-i",f"color=size=96x48:rate=5:duration={self.length}","-i",input,"-c:v","libx264","-c:a","aac",self.mp4)
    def pair(self,b,ppm):
        self.movie()
        time=np.arange(len(self.x))
        y=np.interp(time*(1+ppm/1e6)+b*self.sr,time,self.x,left=0,right=0)
        wavfile.write(self.wav,self.sr,np.stack([y,y],axis=1).astype("float32"))
        s=analyze(self.mp4,self.wav)
        self.assertIsNone(s["reason"],s)
        for t in (0,self.length/2,self.length):
            self.assertLess(abs((ppm-s["drift"])*t/1e6+b-s["offset"]/1000),.05)
        return s
    def test_offset(self):
        self.assertEqual(fit([(10,12,1),(20,22,1),(32,34,1)],3)["offset"],2000)
        self.assertIn("adelay=96000S",alignment(2000,0,30))
        self.assertIn("atrim=start=2.",alignment(-2000,0,30))
        self.assertIn("atempo=0.999",alignment(0,120,30))
    def test_positive_and_render(self):
        s=self.pair(2,120)
        for t in (0,.5,1):self.assertTrue(preview(self.mp4,self.wav,s["offset"],s["drift"],t).startswith(b"RIFF"))
        before=checksum(self.mp4)
        render(self.mp4,self.wav,self.out,s["offset"],s["drift"],False)
        self.assertEqual(before,checksum(self.mp4))
        def stream(f):return ff("-i",f,"-map","0:v:0","-c:v","copy","-f","hash","-").stdout
        self.assertEqual(stream(self.mp4),stream(self.out))
        with self.assertRaisesRegex(Failure,"NO_360_METADATA"):validate(self.mp4,self.out,True,2)
        for t in (5,15,29):
            x=extract(self.mp4,t,1.5)
            y=extract(self.out,t-.3,2.1)
            self.assertLess(abs(match(x,y)[0]-.3),.05)
    def test_negative(self): self.pair(-1.22,-170)
    def test_review(self):
        self.movie()
        for x in [np.zeros_like(self.x),self.x[:self.sr*3],self.rng.normal(0,.05,len(self.x)),np.r_[self.x[:len(self.x)//2],self.x[len(self.x)//2+16000:]]]:
            wavfile.write(self.wav,self.sr,x.astype("float32"))
            self.assertTrue(analyze(self.mp4,self.wav)["reason"])
        repeat=np.tile(self.x[:self.sr//2],self.length*2)
        self.movie(repeat)
        wavfile.write(self.wav,self.sr,repeat)
        self.assertTrue(analyze(self.mp4,self.wav)["reason"])
        ff("-y","-i",self.mp4,"-an","-c:v","copy",self.out)
        self.assertEqual(analyze(self.out,self.wav)["reason"],"NO_REFERENCE")
        with patch("shutil.disk_usage",return_value=shutil._ntuple_diskusage(0,0,0)):
            with self.assertRaisesRegex(Failure,"DISK_FULL"):room(self.root,100)
if __name__=="__main__":unittest.main()
