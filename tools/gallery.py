import subprocess,json,base64,re
from pathlib import Path
from PIL import Image,ImageDraw,ImageFont
js = """
const consumption=require('./apps/yan_smart_cluster/src/consumption.js');
const strip=require('./apps/yan_smart_cluster/src/strip.js');
const looks=require('./apps/yan_smart_cluster/src/appearance.js');
function demo(values,style,layout,theme,size,opacity,positions,barPosition='bottom') {
 const skin = looks.normalize({theme,size,opacity,positions});
 const items = values.map(row=>[row[0],row[1],row[2],style,false,layout,row[3]]);
 const kmh=layout==='center' ? 0 : 68;
 if(barPosition) items.push(consumption.card({kmh},{barPosition,barCounter:'bc1'},9.4,kmh ? 8.568 : 1.2));
 looks.decorate(items,{comfortLook:skin},false);
 return strip.layout(items,layout).map(b=>{
    const iw=b.iw||b.w,ih=b.ih||b.h;
    return [b.x,b.y,b.w,b.h,iw,ih,strip.draw(b.items,iw,ih).toString('base64')];
 });
}
const temperatures=[['OIL','60°C',.75],['H2O','61°C',.72],['ATF','41°C',.68]];
const graph=[2,2,2,3,4,5,5,4,3,3,1,2,3,4,6,7,6,5,4,2,2,2,3,4,6,7,8,6,6,5].map(i=>i/8);
const views = [
 demo([['OIL','60°C',.75,{eta:5}],['H2O','61°C',.72,{eta:4}]],'warm','center','M Sport'),
 demo(temperatures.slice(0,2),'warm','corners','M Sport'),
 demo([['BOOST','1.22bar',.48,{pro:true,peak:.81}],['POWER','185kW',.63,{graph,pro:true,peak:.93}],
       ['TORQUE','540Nm',.71,{pro:true,peak:.94}],['LONG','0.38g',.38]],'sport','corners','M Sport',172),
 demo([['RPM','2850rpm',.475],['GEAR','4',null],['LONG','-0.24g',-.24]],'sport','corners','M Sport',172,100,{},'top'),
 demo([['BOOST','1.08bar',.425],['RPM','2410rpm',.402],['OIL','92°C',1.15]],'diesel','corners','M Sport',172,100,{},'left'),
 demo([['TANK','47L',null],['RANGE','512km',null]],'diesel','corners','Classic',172,100,{RANGE:4,TANK:3},'right')
];
console.log(JSON.stringify(views));
"""
views=json.loads(subprocess.check_output(['node','-e',js]))
def font(size,b=False):
 name = '/System/Library/Fonts/Supplemental/Arial'+(' Bold' if b else '')+'.ttf'
 if not Path(name).exists():
  name = 'DejaVuSans'+('-Bold' if b else '')+'.ttf'
 return ImageFont.truetype(name,size)
S=3
map=Image.new('RGBA',(1088*S,480*S),'#1c2b3a')
d=ImageDraw.Draw(map)
def draw(path,w,c):
 coords=[int(k)*S for k in re.findall('-?[0-9]+',path)]
 d.line(coords,fill=c,width=w*S,joint='curve')
d.polygon([(x*S,y*S) for x,y in [(533,0),(580,110),(657,132),(712,71),(689,0)]],fill='#253f3d')
data=" = [\n  'M -20 78 L 178 31 300 65 385 116 483 141 570 88 615 -10',\n  'M -16 123 L 147 84 193 94 346 139 443 188 520 208 603 174 715 102 782 -10',\n  'M 18 -10 L 52 79 29 151 56 205 110 257 197 246 307 213 396 244',\n  'M 146 -8 L 161 41 142 109 158 153 213 205 263 243 279 312 368 374 416 486',\n  'M 213 -12 L 220 38 218 99 256 150 300 185 329 225 377 308 452 393 473 490',\n  'M 321 -12 L 310 51 293 91 294 126 349 172 385 208 435 292 489 355 501 480',\n  'M -20 194 L 85 171 149 157 214 138 270 127 328 153 414 197 485 222',\n  'M -18 283 L 89 293 164 267 229 251 308 227 356 229 424 260 508 280 596 260 662 224',\n  'M 80 491 L 61 409 89 364 177 338 250 328 313 305 365 290 451 325 586 329 669 300 733 266',\n  'M -10 430 L 104 391 178 385 261 358 303 342 338 341 428 372 504 405 597 423 670 401 712 366',\n  'M -8 347 L 54 338 118 322 168 297 202 275 209 221',\n  'M 176 492 L 149 430 179 380 209 344 217 305 194 259',\n  'M 239 491 L 236 446 275 405 322 383 345 387 383 421 424 441',\n  'M 620 0 L 627 63 649 116 648 172 628 221 640 258 667 310 687 357 713 392 751 451 756 488',\n  'M 732 482 L 696 456 660 435 602 415 580 383 562 363 531 344',\n  'M 693 -14 L 685 49 717 116 696 178 677 190 623 202',\n  'M 841 -8 L 798 63 745 119 743 149 774 177 793 225 773 275 742 325 752 392 795 455 792 488',\n  'M 1120 29 L 1019 82 988 147 1017 189 1051 226 1092 239',\n  'M 1062 -10 L 991 35 972 83 931 109 885 153 884 202 917 242 966 258 998 298 1044 322 1100 313',\n  'M 1104 98 L 1046 126 1003 152 958 166 925 146 881 135 828 141 759 159 702 198',\n  'M 1100 375 L 1045 375 985 346 942 305 910 283 864 278 799 291 777 308',\n  'M 1104 417 L 1060 416 1006 394 966 393 919 421 864 452 816 446 797 409',\n];\n\nconst mainRoad = 'M -16 248 L 122 230 217 199 278 185 353 193 421 215 484 222 531 215 601 186 713 155 821 157 922 127 1111 34';\nconst avenue = 'M 528 498 L 536 429 528 369 549 312 546 268 531 215 509 176 470 158 446 150 405 126 376 82 364 -12';\nconst route = 'M 528 498 L 536 429 528 369 549 312 546 268 531 215 509 176 470 158 446 150';"
for path in re.findall("'(M [^']+)'",data.split('const mainRoad')[0]):draw(path,5,'#344759')
for road in ['mainRoad','avenue','route']:
 path=re.search('const '+road+" = '([^']+)'",data)[1]
 for w,c in ([(20,'#182838'),(12,'#485f75')] if road!='route' else [(19,'#132437'),(11,'#2999dd'),(4,'#6ed8ff')]):draw(path,w,c)
for pts,c in [([(545,342),(558,381),(542,373),(525,381)],'#ebf9ff'), ([(545,348),(554,374),(542,368),(531,374)],'#2479ca')]:
 d.polygon([(x*S,y*S) for x,y in pts],fill=c)
map=map.resize((1088,480),Image.Resampling.LANCZOS)
im=Image.new('RGB',(1296,1680),'#0a131e')
d=ImageDraw.Draw(im)
d.text((38,29),'Smart Cluster X7',font=font(38,True),fill='#f3f9ff')
d.text((1258,43),'iDrive 7    /    1.10.0',anchor='ra',font=font(19),fill='#88cdea')
for i,view in enumerate(views):
 layer=map.copy() if i else Image.new('RGBA',(1088,480),'#111d2a')
 for x,y,w,h,iw,ih,content in view:
  layer.alpha_composite(Image.frombytes('RGBA',(iw,ih),base64.b64decode(content)).resize((w,h),Image.Resampling.LANCZOS),(x,y))
 layer=layer.crop((244,0,844,462))
 x=38+(i%2)*620;y=135+(i//2)*516
 d.text((x,y-32),'0'+str(i+1),font=font(18,True),fill='#65caff' if i not in (2,3) else '#ff867b')
 d.text((x+38,y-34),['Прогрев в P  ·  M Sport','Waze  ·  M Sport','Sport Pro  ·  разгон','Динамика  ·  сверху','Дизель  ·  слева','Дизель  ·  справа'][i],font=font(20,True),fill='#d7e6f5')
 mask=Image.new('L',layer.size,0)
 ImageDraw.Draw(mask).rounded_rectangle((0,0,599,461),radius=18,fill=255)
 im.paste(layer,(x,y),mask)
d.text((38,1645),'Фрагменты карты для примера. Показания условные.',font=font(16),fill='#98adc2')
im.save('docs/preview.png')

# Render every strip directly from the same code and glyphs as the ID7 package.
stop_js="""
const {card}=require('./apps/yan_smart_cluster/src/autostop.js');
const strip=require('./apps/yan_smart_cluster/src/strip.js');
const cases=[[1,'bottom',.8],[2,'top',1.4],[18,'bottom',.9],[6,'right',null]];
console.log(JSON.stringify(cases.map(([sec,barPosition,rate])=>{
    const item=card(sec*1000,rate,{barPosition,restartMl:1},false);
    const b=strip.layout([item],'map')[0];
    return [b.x,b.y,b.w,b.h,strip.draw(b.items,b.w,b.h).toString('base64')];
})));
"""
frames=json.loads(subprocess.check_output(['node','-e',stop_js]))
demo=Image.new('RGB',(1296,742),'#0a131e')
d=ImageDraw.Draw(demo)
d.text((38,26),'Smart Cluster X7   /   Start/Stop',font=font(34,True),fill='#f3f9ff')
d.text((1258,38),'Расчетный запуск    /    1,0 мл',anchor='ra',font=font(19),fill='#88cdea')
for i,(x,y,w,h,raw) in enumerate(frames):
 layer=map.copy()
 layer.alpha_composite(Image.frombytes('RGBA',(w,h),base64.b64decode(raw)),(x,y))
 top=0 if i==1 else 264
 layer=layer.crop((244,top,844,top+200))
 dx=38+(i%2)*620
 dy=132+(i//2)*284
 d.text((dx,dy-36),['1 с   /   Холостой ход 0,8 л/ч','2 с   /   Холостой ход 1,4 л/ч',
    '18 с   /   Холостой ход 0,9 л/ч','6 с   /   Без замера, принято 1,0 л/ч'][i],font=font(21,True),fill='#d7e6f5')
 mask=Image.new('L',layer.size,0)
 ImageDraw.Draw(mask).rounded_rectangle((0,0,599,199),radius=16,fill=255)
 demo.paste(layer,(dx,dy),mask)
d.text((38,653),'Слева показано время автостопа. Справа идет отсчет до окупаемости, затем видна оценка экономии.',font=font(20),fill='#c4d7e9')
d.text((38,692),'AUTO использует замер холостого хода. EST означает расчет по резервному расходу 1,0 л/ч. Показания условные.',font=font(17),fill='#98adc2')
demo.save('docs/start-stop.png')

# Parking preview uses the same trip formatter and frame as the map renderer.
park_js="""
const Trip=require('./apps/yan_smart_cluster/src/trip.js');
const strip=require('./apps/yan_smart_cluster/src/strip.js');
const {card}=require('./apps/yan_smart_cluster/src/consumption.js');
const trip=Object.assign(new Trip(),{km:24.6,elapsed:2232000,parked:true,recorded:true});
const items=[trip.parkedCard(false,{count:5,total:72000,netMl:15}),card({kmh:0},{barPosition:'bottom'},8.0,.9)];
console.log(JSON.stringify(strip.layout(items,'map').map(b=>
    [b.x,b.y,b.w,b.h,b.iw||b.w,b.ih||b.h,strip.draw(b.items,b.iw||b.w,b.ih||b.h).toString('base64')])));
"""
layer=map.copy()
for x,y,w,h,iw,ih,raw in json.loads(subprocess.check_output(['node','-e',park_js])):
 layer.alpha_composite(Image.frombytes('RGBA',(iw,ih),base64.b64decode(raw)).resize((w,h),Image.Resampling.LANCZOS),(x,y))
layer.crop((208,0,880,480)).convert('RGB').save('docs/parking.png')
