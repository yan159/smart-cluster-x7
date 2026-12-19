'use strict';

// A single transparent image for both modes. Coordinates are local to the map.
const { index, pixels } = require('./art.js');
const width=234, height=304;
const colors=[[22,219,255],[34,105,255],[255,51,79],[255,166,30]];
const white=[250,252,255], graphite=[29,38,52], gray=[162,181,203];
const clamp=v=>Math.max(0,Math.min(1,v));
const metrics={
    OIL:[0,76,0], H2O:[1,122,254], ATF:[-1,106,141],
    POWER:[0,76,0], TORQUE:[1,12,268], BOOST:[2,133,66], LONG:[3,112,237]
};

function supports(items) {
    return items.length && items[0][7] && items[0][7].theme==='M Performance' &&
        items.every(i=>metrics[i[0]] && ['sport','warm','done'].includes(i[3]));
}

function layout(items,view,position) {
    const center=view==='center';
    const top=position==='top' ? 80 : 26;
    const bottom=position==='left' || (center && position==='right') ? 326 : 390;
    const size=items[0][7].size;
    const scale=center ? 1.18 : size===124 ? .86 : size===172 ? 1.04 : 1;
    const h=Math.min(bottom-top,Math.round(height*scale));
    const w=Math.round(width*h/height);
    return [{x:center ? Math.round((1088-w)/2) : 284,
        y:center ? Math.round((top+bottom-h)/2) : top,
        w,h,iw:width,ih:height,resizeKey:'arcs',items}];
}

// The same center line defines the two long arms and both halves of the third.
function axis(y) {
    const t=y-176;
    return 18+(t<0 ? 78*Math.pow(-t/140,1.53) : 43*Math.pow(t/90,1.48));
}

function draw(items) {
    const rgba=Buffer.alloc(width*height*4);
    const dim=items[0][4] ? .62 : 1;
    const density=items[0][7].opacity/100;
    function ink(x,y,c,a,light) {
        if (a<=0 || x<0 || x>=width || y<0 || y>=height) return;
        const i=(y*width+x)*4;
        const bg=rgba[i+3]/255*(1-a), alpha=a+bg;
        for (let j=0;j<3;j++) rgba[i+j]=Math.round((rgba[i+j]*bg+Math.min(255,c[j]*light)*dim*a)/alpha);
        rgba[i+3]=Math.round(alpha*255);
    }
    function gauge(id,value,peak) {
        const top=id===2 ? 102 : id===3 ? 186 : 36;
        const bottom=id===2 ? 164 : id===3 ? 231 : 266;
        const level=clamp(Math.abs(value));
        const cursor=bottom-Math.round((bottom-top)*level);
        const marker=Number.isFinite(peak) ? bottom-Math.round((bottom-top)*clamp(peak)) : -1;
        const color=colors[id];
        const ticks=id===2 ? 4 : id===3 ? 3 : 10;
        for (let y=top;y<=bottom;y++) {
            const offset=axis(y)+Math.min(id,2)*39;
            const radius=9+Math.abs(axis(y+1)-axis(y-1))*1.6;
            const lit=level>0 && y>=cursor;
            const tick=(bottom-y)*ticks/(bottom-top);
            const mark=Math.abs(tick-Math.round(tick))<.5*ticks/(bottom-top);
            const cap=y===top || y===bottom;
            for (let x=Math.floor(offset-radius-4);x<=offset+radius+4;x++) {
                const d=Math.abs(x-offset), edge=radius-d;
                if (edge<-.5) {
                    ink(x,y,[0,4,12],clamp(1+edge/4)*.68*density,1);
                    continue;
                }
                const light=.64+.35*edge/radius+.18*clamp(1-edge/3);
                ink(x,y,lit ? color : graphite,clamp(edge+.5)*(lit ? .98 : .88*density),lit ? light : 1);
                if (edge<1.4 || cap) ink(x,y,lit ? color : gray,clamp(edge+.5)*(cap ? .85 : clamp(1.4-edge)*.9),lit ? 1.6 : 1.05);
                if (mark && d<3.4) ink(x,y,white,.92,1);
                if (level>0 && Math.abs(y-cursor)<=1) ink(x,y,white,y===cursor ? 1 : .57,1);
                if (Math.abs(y-marker)<=1 && x>offset+radius-5) ink(x,y,white,.95,1);
            }
        }
    }
    // Use the same antialiased glyphs as the other ID7 cards with a small italic slant.
    function glyph(key,x,y,italic) {
        const [base,w,h]=index[key];
        for (let r=0;r<h;r++) {
            const left=x+(italic ? Math.round((20-r)*.14) : 0);
            for (let s=0;s<w;s++) {
                const alpha=pixels[base+r*w+s]/255;
                if (!alpha) continue;
                ink(left+s,y+r,white,alpha,1);
            }
        }
        return w;
    }
    function label(item,start,y) {
        const parts=/^(-?[0-9.]+|-)(.*)$/.exec(item[1]);
        const size=item[0]==='BOOST' || item[0]==='LONG' ? 23 : 31;
        const digits=Array.from(parts[1],v=>size+v);
        const units=Array.from(parts[2],v=>'18'+v);
        const w=digits.concat(units).reduce((n,k)=>n+index[k][1],37)-5*digits.length;
        const left=Math.min(start,width-w-9);
        for (let r=-4;r<36;r++) for (let x=-6;x<w+8;x++) {
            const a=clamp(Math.min(x+6,w+8-x)/9)*clamp(Math.min(r+4,36-r)/10);
            ink(left+x,y+r,[2,8,17],a*.78*density,1);
        }
        let x=left+glyph(item[0],left,y+1,false)+3;
        for (const k of digits) x+=glyph(k,x,y-2,false)-5;
        x+=3;
        for (const k of units) x+=glyph(k,x,y,true);
    }
    for (const row of items) {
        const id=metrics[row[0]][0];
        if (id>=0) gauge(id,row[2],row[6] && row[6].peak);
    }
    for (const row of items) {
        const [,x,y]=metrics[row[0]];
        label(row,x,y);
    }
    return rgba;
}
module.exports={supports,layout,draw};
