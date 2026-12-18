"""Bake antialiased masks with Pillow and Barlow Semi Condensed SemiBold."""
import base64
import json
import math
import sys
import zlib
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1] / 'apps/yan_smart_cluster/src'
S = 6
data = bytearray()
index = {}


def save(key, img):
    img = img.resize((img.width // S, img.height // S), Image.Resampling.LANCZOS)
    index[key] = [len(data), img.width, img.height]
    data.extend(img.tobytes())


def card(key, w, h):
    img = Image.new('L', (w*S, h*S))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle((0, 0, img.width-1, img.height-1), 12*S, fill=255)
    d.rounded_rectangle((S, S, img.width-1-S, img.height-1-S), 11*S, fill=190)
    save(key, img)


def icon(key):
    img = Image.new('L', (30*S, 30*S))
    d = ImageDraw.Draw(img)

    def line(*pts, width=1.65):
        d.line([(round(x*S), round(y*S)) for x,y in pts], 255, round(width*S), joint='curve')

    def circle(x, y, r, mode=255):
        d.ellipse(tuple(round(z*S) for z in (x-r,y-r,x+r,y+r)), outline=mode, width=round(1.7*S))

    if key == 'OIL':
        line((2,10),(6,10),(8,13),(18,13),(26,9),(28,12),(24,12),(18,20),(8,20),(2,14),(2,10))
        line((7,8),(16,8))
        line((11.5,8),(11.5,13))
        line((5,11),(8,15))
        d.polygon([(25*S,16*S),(23*S,21*S),(27*S,21*S)],255)
        d.ellipse((23*S,19*S,27*S,23*S),fill=255)
    if key == 'H2O':
        line((11,15),(11,5),(13,3),(15,5),(15,15))
        circle(13,17,3.3)
        line((13,10),(13,18))
        for y in (6,10,14):
            line((18,y),(22,y))
        for y in (22,26):
            line((2,y+1),(6,y-1),(10,y+1),(14,y-1),(18,y+1),(22,y-1),(26,y+1))
    if key == 'ATF':
        for ang in range(0,360,45):
            a=math.radians(ang)
            line(*[(15+math.cos(a)*r,15+math.sin(a)*r) for r in (10,13.5)],width=3.8)
        circle(15,15,10.4)
        line((13,17),(13,10),(15,8),(17,10),(17,17))
        circle(15,19,2.7)
    if key == 'BOOST':
        circle(13,16,10)
        circle(13,16,3.5)
        line((12,6),(27,6),(27,11),(22,11))
        for ang in range(0,360,60):
            a=math.radians(ang)
            line((13+3*math.cos(a),16+3*math.sin(a)),(13+7.8*math.cos(a+.45),16+7.8*math.sin(a+.45)))
    if key == 'POWER':
        d.polygon([(x*S,y*S) for x,y in [(18,2),(5,17),(14,17),(11,28),(25,11),(16,11)]],255)
    if key == 'TORQUE':
        circle(15,15,5)
        d.arc((4*S,4*S,26*S,26*S),-60,212,255,round(2*S))
        line((1,7),(6,10),(11,6))
    if key == 'SPEED':
        d.arc((3*S,5*S,27*S,29*S),150,390,255,round(2*S))
        line((12,20),(22,10))
        circle(14,18,2.5)
        for a in range(180,361,45):
            t=math.radians(a)
            line(*[(15+r*math.cos(t),17+r*math.sin(t)) for r in [8,11]])
    if key == 'TANK':
        line((3,8),(10,8),(10,5),(17,5),(17,8),(26,8),(26,24),(3,24),(3,8))
        line((4,16),(8,14),(13,16),(18,14),(23,16),(26,15))
        line((9,20),(20,20))
    if key == 'startIcon':
        d.arc((2*S,2*S,28*S,28*S),42,321,255,round(1.8*S))
        line((25,2),(25,8),(19,8))
        line((9,22),(15,8),(21,22))
        line((11,18),(19,18))
    if key == 'FUEL':
        line((3,26),(20,26))
        line((6,26),(6,5),(18,5),(18,26))
        line((7,14),(18,14),(21,16),(21,22),(23,24),(26,23),(26,10),(22,6))
        line((23,8),(23,12),(26,12))
    if key == 'TIME':
        circle(15,15,11)
        line((15,7),(15,15),(21,18))
    if key == 'DIST':
        circle(6,21,3)
        circle(24,8,3)
        line((9,21),(20,21),(22,18),(20,15),(10,15),(8,11),(10,8),(21,8))
    if key == 'ENDURANCE':
        line((4,23),(4,6),(15,6),(15,13))
        line((6,11),(13,11))
        circle(19,19,8)
        line((19,14),(19,19),(23,21))
    if key == 'REST':
        line((4,12),(6,23),(18,23),(20,12),(4,12))
        line((21,13),(26,13),(26,18),(20,19))
        line((2,26),(24,26))
        for x in (8,13,18):
            line((x,8),(x-1,6),(x,3))
    if key == 'RPM':
        d.arc((3*S,3*S,27*S,27*S),140,398,255,round(2*S))
        for degree in range(145,391,35):
            t=math.radians(degree)
            line(*[(15+r*math.cos(t),15+r*math.sin(t)) for r in (9,12)])
        circle(15,15,2)
        line((14,16),(21,9),width=2.2)
    if key == 'GEAR':
        line((6,5),(6,25),(13,25),(20,22),(23,17),(23,13),(20,8),(13,5),(6,5),width=2.7)
    if key == 'LONG':
        line((4,15),(26,15),width=2.2)
        line((9,9),(3,15),(9,21))
        line((21,9),(27,15),(21,21))
        line((15,5),(15,10))
        line((15,20),(15,25))
    if key == 'RANGE':
        line((3,27),(10,4))
        line((27,27),(20,4))
        for y in (5,12,21):
            line((15,y),(15,y+4))
    save(key,img)
    if key in ('OIL','H2O','ATF'):
        save('big'+key,img.resize((42*S,42*S), Image.Resampling.LANCZOS))


def caption(key, label, size):
    font=ImageFont.truetype(sys.argv[1], size*S)
    img=Image.new('L',(math.ceil(font.getlength(label)/S)*S,(size+6)*S))
    ImageDraw.Draw(img).text((0,size*S),label,font=font,anchor='ls',fill=255)
    save(key,img)


caption('break','BREAK',21)
caption('warmDone','WARM',21)
caption('minutes','min',16)
caption('about','~',18)
def wedge(key,w,h):
    img=Image.new('L',(w*S,h*S))
    d=ImageDraw.Draw(img)
    for inset,c in [(0,255),(1,190)]:
        pts=[(9,0),(w-3,0),(w,3),(w,h-12),(w-8,h),(3,h),(0,h-3),(0,12)]
        d.polygon([((x+inset if x<w/2 else x-inset)*S,(y+inset if y<h/2 else y-inset)*S) for x,y in pts],c)
    save(key,img)


wedge('tripPanel',444,126)
caption('tripTitle','TRIP',21)
caption('tripPartial','PARTIAL',16)
caption('tripStop','AUTO STOP',16)
caption('tripDistance','km',17)
caption('tripSpeed','km/h',17)
caption('tripPark','P',20)
icon('startIcon')
for name,w,h in [('Wide',444,46),('Compact',232,54)]:
    img=Image.new('L',(w*S,h*S))
    d=ImageDraw.Draw(img)
    d.rounded_rectangle((0,0,w*S-1,h*S-1),5*S,fill=190)
    save('line'+name,img)
    img=Image.new('L',(w*S,h*S))
    d=ImageDraw.Draw(img)
    mid=w//2
    notch=70 if w>300 else 45
    edge=15 if w>300 else 7
    outline=[(0,4),(mid-notch-8,4),(mid-notch,0),(mid+notch,0),(mid+notch+8,4),(w,4),
             (w-edge,h-4),(mid+notch, h-4),(mid+notch-8,h),(mid-notch+8,h),(mid-notch,h-4),(edge,h-4)]
    pts=[(x*S,y*S) for x,y in outline]
    d.polygon(pts,fill=190)
    d.line(pts+[pts[0]],fill=255,width=S*2)
    save('wings'+name,img)
wedge('flowWide',444,46)
wedge('flowCompact',232,54)
caption('per100','L/100 km',16)
caption('hourly','L/h',16)
caption('mean','Ø',21)
caption('stopA','AUTO',17)
caption('stopEst','EST',17)
caption('stopS','s',17)
caption('stopML','ml',17)
caption('stopPlus','+',21)
caption('stopApprox','~',21)
for size in (23,31):
    f=ImageFont.truetype(sys.argv[1],size*S)
    for ch in '0123456789.-:':
        w=math.ceil(f.getlength(ch)/S)+5
        img=Image.new('L',(w*S,36*S))
        ImageDraw.Draw(img).text((2*S,28*S),ch,font=f,anchor='ls',fill=255)
        img=img.transform(img.size,Image.Transform.AFFINE,(1,.17,-3*S,0,1,0),Image.Resampling.BICUBIC)
        save(str(size)+ch,img)
wedge('mCard',144,40)
wedge('mBig',190,118)
card('card',144,40)
card('big',190,118)
for key in ['OIL','H2O','ATF','POWER','TORQUE','BOOST','SPEED','FUEL','RANGE','TANK','DIST','TIME','ENDURANCE','REST','RPM','GEAR','LONG']:
    icon(key)
for size, chars in [(54,'0123456789-'), (26,'°C'), (29, '0123456789-.:'), (18,'°CkWPSNmbar/hLlpg0123456789')]:
    font=ImageFont.truetype(sys.argv[1], size*S)
    for char in dict.fromkeys(chars):
        w=math.ceil(font.getlength(char)/S)
        large = size in (54,26)
        img=Image.new('L', (w*S,(58 if large else 32)*S))
        ImageDraw.Draw(img).text((0,(48 if large else 26)*S),char,font=font,anchor='ls',fill=255)
        save(str(size)+char,img)
out = "'use strict';\n// Generated by tools/art.py. Barlow Semi Condensed, see OFL.txt.\n"
out += 'const index = '+json.dumps(index, ensure_ascii=False)+';\n'
out += "const pixels = require('zlib').inflateSync(Buffer.from('"+base64.b64encode(zlib.compress(data,9)).decode()+"', 'base64'));\n"
out += 'module.exports = { index, pixels };\n'
(ROOT/'art.js').write_text(out)
