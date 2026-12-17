"""Render sample sensor data using the very same RGBA buffers as the ID7 app."""
from pathlib import Path
import subprocess
from PIL import Image, ImageDraw

root = Path(__file__).resolve().parents[1]
js = """
const s = require('./apps/yan_smart_cluster/src/strip');
const rows = [['OIL','60°C',60/80,'warm'],['H2O','61°C',61/85,'warm']];
for (const mode of ['center','map']) {
    const b = s.layout(rows,mode)[0];
    process.stdout.write(s.draw(rows,b.w,b.h));
}
"""
raw = subprocess.check_output(['node','-e',js],cwd=root)
start = Image.frombytes('RGBA',(400,120),raw[:400*120*4])
compact = Image.frombytes('RGBA',(444,42),raw[400*120*4:])
screen = Image.new('RGB',(720,402),'#050a11')
screen.paste(start,(160,38),start)
draw = ImageDraw.Draw(screen)
draw.rectangle((0,198,719,401),fill='#192839')
for path in [[(0,289),(260,289),(424,399)],[(55,198),(55,401)],[(153,198),(153,401)],
             [(357,198),(357,401)],[(448,198),(448,325),(720,325)],[(717,212),(545,325),(545,401)],
             [(60,342),(357,342)],[(612,401),(612,325)]]:
    draw.line(path,fill='#354e65',width=7,joint='curve')
draw.line([(357,402),(357,294),(493,198)],fill='#3b96e5',width=8)
draw.polygon([(357,314),(342,346),(357,341),(372,346)],fill='#42e6f9',outline='white',width=2)
screen.paste(compact,(138,222),compact)
screen.save(root/'docs/start.png')
