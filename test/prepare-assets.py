from pathlib import Path
from PIL import Image,ImageDraw
import hashlib,json
root=Path(__file__).resolve().parents[1]
dist=root/'dist'
for sz in (192,512):
 n=sz*2; im=Image.new("RGBA",(n,n),(22,40,43,255)); g=ImageDraw.Draw(im); S=n/96
 def draw(points,w=5):
  xy=[(round(x*S),round(y*S)) for x,y in points];g.line(xy,fill="#61e3eb",width=round(w*S),joint="curve");r=w*S/2
  for x,y in [xy[0],xy[-1]]:g.ellipse((x-r,y-r,x+r,y+r),fill="#61e3eb")
 draw([(37,24),(54,24),(60,25),(65,28),(69,32),(74,39),(83,52),(84,55),(84,57),(82,60),(78,63),(23,63)]);draw([(42,37),(56,37),(61,38),(65,40),(68,45),(32,45)]);draw([(17,53),(54,53)]);draw([(13,73),(75,73)]);im.resize((sz,sz),Image.Resampling.LANCZOS).save(dist/f'icon-{sz}.png')
assets=sorted(p.name for p in dist.iterdir() if p.is_file() and p.name!='sw.js')
assert {'index.html','app.js','core.js','icons.js','catalog.json','commerce.js','commerce.css','styles.css','icon.svg','icon-192.png','icon-512.png','manifest.webmanifest'} <= set(assets)
assert not any(f.startswith('.') or '/' in f for f in assets)
digest=hashlib.sha256(b''.join((n.encode()+b'\0'+(dist/n).read_bytes()) for n in assets)).hexdigest()[:16]
body=(root/'test'/'sw.template.js').read_text().replace('__FINGERPRINT__',digest).replace('__FILES__',json.dumps(assets))
(dist/'sw.js').write_text(body)
print(digest,len(assets))

