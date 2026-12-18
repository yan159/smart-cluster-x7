'use strict';

const { index } = require('./art.js');
const span=key=>index[key][1];
const measure=(s,size)=>Array.from(s).reduce((w,c)=>w+span(size+c)-5,0);

// The side positions keep the same data on one line with the track below it.
function draw(item,ctx) {
    const [,value,level,,,,meta]=item;
    const style=meta.barStyle;
    if (!['performance','line','wings'].includes(style)) return false;
    const {compact,mask,digits,pixel,tone,white,gray,band}=ctx;
    const wings=style==='wings', thin=style==='line';
    const width=compact ? 232 : 444;
    const stop=meta.stop, gain=stop && meta.phase===2;
    const accent=stop ? tone([[255,80,86],[255,190,55],[57,232,150]][meta.phase]) : band[0];
    const track=tone([59,76,94]);
    const progress=Number.isFinite(level) ? Math.max(0,Math.min(1,level)) : 0;
    const suffix=compact ? 'Compact' : 'Wide';
    mask((wings ? 'wings' : thin ? 'line' : 'flow')+suffix,0,0);
    const y=compact ? 2 : thin ? 0 : 5;
    const unit=stop ? 'stopS' : meta.hourly ? 'hourly' : 'per100';
    const size=compact ? 23 : 31;
    const primary=measure(value,size)+4+span(unit);
    const tag=meta.fallback ? 'stopEst' : 'stopA';
    function logo(x,y) {
        for (let row=0;row<4;row++) for (let i=0;i<21;i++)
            pixel(x+i-row,y+row,band[Math.floor(i/7)]);
    }
    function secondary() {
        const end=width-(compact ? 12 : wings ? 18 : 15);
        if (!stop && meta.mean===null) return;
        if (!stop) {
            const showUnits=meta.hourly && !compact && !wings;
            const x=end-measure(meta.mean,23)-span('mean')-3-(showUnits ? span('per100')+4 : 0);
            const after=digits(meta.mean,23,x+mask('mean',x,y+7,gray)+3,y,white);
            if (showUnits) mask('per100',after+4,y+12,gray);
            return;
        }
        const label=gain ? (meta.ml<100 ? meta.ml.toFixed(1) : String(Math.floor(meta.ml))) : meta.delta.toFixed(1);
        const units=gain ? 'stopML' : 'stopS';
        const plus=gain && meta.ml>0;
        const left=end-measure(label,23)-span(units)-4-span('stopApprox')-2-(plus ? span('stopPlus')+2 : 0);
        let x=left+mask('stopApprox',left,y+7,gray)+2;
        if (plus) x+=mask('stopPlus',x,y+7,accent)+2;
        x=digits(label,23,x,y,accent);
        mask(units,x+4,y+11,accent);

    }
    secondary();
    let x=compact ? 8 : wings ? 16 : 10;
    if (!compact || !stop) x+=mask(stop ? 'startIcon' : 'FUEL',x,y+2,accent)+4;
    if (stop) x+=mask(tag,x,y+10,accent)+6;
    if (wings && !stop && !compact) logo(x+2,21);
    if (!thin && !wings) logo(20,0);
    const start=wings && !compact ? Math.round((width-primary)/2) : x;
    const end=digits(value,size,start,y,white);
    mask(unit,end+4,y+11,gray);

    if (wings) {
        const mid=width/2;
        // Fixed slots keep the two scales still when a reading gains a digit.
        const gap=compact ? 5 : stop ? 39 : 69;
        const count=compact ? 13 : 10;
        const fill=stop && !gain ? Math.min(count-1,Math.max(1,Math.floor(progress*count))) :
            progress>0 ? Math.max(1,Math.round(progress*count)) : 0;
        for (let i=0;i<count;i++) {
            const h=compact ? 11-Math.floor(4*i/count) : 23-Math.floor(11*i/count);
            const top=(compact ? 42 : 23)-Math.floor(h/2);
            const color=i>=fill ? track : stop ? accent : segmentColor(i,fill,count,band);
            for (let row=0;row<h;row++) for (let col=0;col<5;col++) {
                const offset=gap+7*i+col+Math.floor((h-1-row)/4);
                pixel(mid+offset,top+row,color);
                pixel(mid-1-offset,top+row,color);
            }
        }
    } else {
        const below=thin || compact;
        const left=below ? 12 : stop ? 162 : 177;
        const last=below ? width-12 : stop ? 321 : meta.mean===null ? width-14 : meta.hourly ? 275 : 342;
        const h=thin ? 3 : compact ? 9 : 14;
        const top=compact ? (thin ? 40 : 37) : thin ? 35 : 16;
        const fill=Math.round((last-left)*progress);
        for (let j=0;j<last-left;j++) {
            const color=j>=fill ? track : stop ? accent : band[0].map((v,k)=>
                Math.round(v+(band[1][k]-v)*j/Math.max(1,fill-1)));
            for (let r=0;r<h;r++) pixel(left+j-(thin ? 0 : Math.floor(r*.4)),top+r,color);
        }
        if (thin && !stop && !meta.hourly && meta.mean!==null && Number.isFinite(Number(meta.mean))) {
            const ref=left+Math.round((last-left)*Math.min(1,Number(meta.mean)/20));
            for (let r=-4;r<h+4;r++) pixel(ref,top+r,gray);
        }
        if (Number.isFinite(level)) for (let r=-3;r<h+3;r++) for(let j=-1;j<=1;j++) {
            pixel(left+fill+j-(thin ? 0 : Math.floor(r*.4)),top+r,white);
        }
    }
    return true;
}

// Active segments use the same palette and red end marker as the original bar.
function segmentColor(i,count,total,band) {
    return i===count-1 && count>1 ? band[2] :
        band[0].map((v,k)=>Math.round(v+(band[1][k]-v)*i/total));
}
module.exports={draw,segmentColor};
