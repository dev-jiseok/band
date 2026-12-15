import unittest, tempfile, shutil, os
from unittest.mock import patch
from pathlib import Path
from scipy.io import wavfile
from scipy.signal import resample_poly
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
    def test_delayed_stream_timestamps(self):
        ff("-f","lavfi","-i","anoisesrc=duration=31:sample_rate=48000:seed=123:amplitude=.25",
           "-c:a","pcm_s16le",self.wav)
        for mic_delay,video_delay in ((1.25,0),(0,1.3)):
            with self.subTest(mic=mic_delay,video=video_delay):
                ff("-y","-itsoffset",video_delay,"-f","lavfi","-i","color=size=96x48:rate=10:duration=28",
                   "-itsoffset",mic_delay,"-i",self.wav,"-fps_mode","passthrough","-c:v","libx264","-c:a","aac",self.mp4)
                d=analyze(self.mp4,self.wav)
                self.assertIsNone(d["reason"],d)
                self.assertLess(abs(d["offset"]-1000*(mic_delay-video_delay)),5)
                render(self.mp4,self.wav,self.out,d["offset"],d["drift"],False)
                streams=probe(self.out)
                self.assertAlmostEqual(streams["video"]["start"],streams["audio"]["start"],places=3)
                for pos in (0,.5,1):
                    clip=preview(self.mp4,self.wav,d["offset"],d["drift"],pos)
                    samples=np.frombuffer(clip[clip.index(b"data")+8:],dtype="<i2").reshape(-1,2)
                    low=resample_poly(samples.astype(float),1,48000//RATE,axis=0)
                    left=low[2*RATE:4*RATE,0]
                    right=low[:,1]
                    # The first two seconds were dropped from the reference.
                    matched=match(left,right)
                    self.assertIsNotNone(matched)
                    self.assertAlmostEqual(matched[0],2,delta=.005)

    def test_missing_interior_audio(self):
        self.movie()
        audio=self.x.copy()
        audio[self.sr*16:self.sr*20]=0
        wavfile.write(self.wav,self.sr,audio)
        self.assertEqual(analyze(self.mp4,self.wav)["reason"],"PARTIAL_RECORDING")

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
