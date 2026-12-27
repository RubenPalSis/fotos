from pathlib import Path
import random, subprocess
from PIL import Image
p=Path('/tmp/fotos-fixtures')
p.mkdir(exist_ok=True)
random.seed(123)
im=Image.frombytes('RGB',(3200,2400),random.randbytes(3200*2400*3))
im.save(p/'photo.jpg',quality=95)
for i in range(32):
    dest=p/f'photo-{i:02}.jpg'
    if dest.exists(): dest.unlink()
    dest.hardlink_to(p/'photo.jpg')
for name,duration,codec,extra in [
    ('video.mp4',10,'libx264',['-preset','ultrafast','-crf','4','-c:a','aac','-b:a','128k']),
    ('compress-video.webm',5,'libvpx',['-deadline','realtime','-cpu-used','8','-b:v','8M','-crf','4','-c:a','libopus'])]:
    subprocess.run(['ffmpeg','-hide_banner','-loglevel','error','-y','-f','lavfi','-i','testsrc2=size=1280x720:rate=30','-f','lavfi','-i','sine=frequency=440:sample_rate=48000','-t',str(duration),'-c:v',codec,*extra,str(p/name)],check=True)

playlist=p/'concat.txt'
playlist.write_text("".join(f"file '{p/'video.mp4'}'\n" for _ in range(4)))
subprocess.run(['ffmpeg','-hide_banner','-loglevel','error','-y','-f','concat','-safe','0','-i',str(playlist),'-c','copy',str(p/'video-big.mp4')],check=True)
