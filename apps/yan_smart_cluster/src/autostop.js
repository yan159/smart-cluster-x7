'use strict';

// Estimates only. Idle is in L/h, restart cost in ml and timestamps in ms.
const fallbackLph=1;
const decimal=n=>n.toFixed(1).replace('.',',');
function rounded(ml) {
    return Math.sign(ml)*Math.round(Math.abs(ml)*10+1e-9)/10;
}

function balanceLabel(ml) {
    if (!Number.isFinite(ml)) return 'Start/Stop    нет данных за поездку';
    const n=rounded(ml);
    return 'Start/Stop    '+(n>0 ? '+' : '')+decimal(n)+' мл';
}

function basis(rate,restartMl) {
    const fallback=!Number.isFinite(rate) || rate<0.3 || rate>2.5;
    const lph=fallback ? fallbackLph : rate;
    const cost=Number.isFinite(restartMl) && restartMl>=0.5 && restartMl<=2 ? restartMl : 1;
    return {fallback,lph,cost,targetMs:Math.ceil(3600*cost/lph-1e-9)};
}

function net(ms,b) {
    return ms*b.lph/3600-b.cost;
}

const fresh = (d,key) => Number.isFinite(d.time[key]) && d.time[key]>=0 &&
    d.time[key]<=d.now && d.now-d.time[key]<2500;
function valid(d) {
    return d.gear==='D' && typeof d.msa==='boolean' && Number.isFinite(d.kmh) && d.kmh>=0 &&
        Number.isFinite(d.rpm) && ['gear','kmh','rpm','msa'].every(k=>fresh(d,k));
}

function card(ms,rate,p,night) {
    return frame(ms,basis(rate,p.restartMl),p,night);
}

function frame(ms,b,p,night) {
    const ratio=ms/b.targetMs;
    const phase=ratio<0.5 ? 0 : ms<b.targetMs ? 1 : 2;
    // Round remaining time up so the display cannot claim zero before break-even.
    const delta=phase===2 ? 0 : Math.ceil((b.targetMs-ms)/100)/10;
    const ml=phase===2 ? Math.round(Math.max(0,net(ms,b))*10+1e-9)/10 : null;
    return ['FLOW',String(Math.min(999,Math.floor(ms/1000))),Math.min(1,ratio),'flow',
        !!(night && p.night),p.barPosition,{stop:true,phase,delta,ml,fallback:b.fallback,barStyle:p.barStyle}];
}

class AutoStop {
    constructor() {
        this.departure=null;
        this.reset();
    }

    reset() {
        this.total=0;
        this.count=0;
        this.short=0;
        this.netMl=0;
        this.fallbackCount=0;
        this.lastBasis=null;
        this.samples=[];
        this.last=null;
        this.cancel();
    }

    cancel() {
        this.armed=false;
        this.start=null;
        this.idle=null;
        this.moved=null;
        this.running=null;
        this.basis=null;
    }

    // Reuse completed fuel-strip reads only. Never request a sample here.
    learn(d,sample) {
        if (d.kmh!==0 && this.samples.length) this.samples=[];
        if (d.kmh!==0 || d.rpm<550 || d.rpm>1000 || !(d.coolant>=70 && d.coolant<=105)) {
            this.idle=null;
            return;
        }
        if (this.idle===null) this.idle=d.now;
        const last=this.samples[this.samples.length-1];
        if (!sample || sample.coarse || !Number.isFinite(sample.lph) || !Number.isFinite(sample.at) || sample.at<this.idle+2000 ||
            sample.at>d.now || d.now-sample.at>=2500 || (last && sample.at-last.at<900) ||
            !(sample.lph>=0.3 && sample.lph<=2.5)) return;
        this.samples.push({at:sample.at,lph:sample.lph,temp:d.coolant});
        if (this.samples.length>3) this.samples.shift();
    }

    estimate(d) {
        // Use the current standstill only. A previous light may have had different HVAC load.
        if (this.samples.length<3 || d.now-this.samples[2].at>=3000 ||
            !(d.coolant>=70 && d.coolant<=105)) return null;
        const a=this.samples.filter(x=>d.now>=x.at && d.now-x.at<10000 &&
            Math.abs(x.temp-d.coolant)<=5).map(x=>x.lph).sort((a,b)=>a-b);
        if (a.length!==3 || !a.every(x=>Math.abs(x-a[1])<=a[1]*.15)) return null;
        return a[1];
    }

    finish(end) {
        const ms=end-this.start;
        if (ms>=250 && ms<1000000) {
            this.count++;
            this.total+=ms;
            const b=this.basis;
            // Keep full precision across stops. Charge only the uncovered restart cost.
            if (ms<b.targetMs) this.short++;
            this.netMl+=net(ms,b);
            if (b.fallback) this.fallbackCount++;
            this.lastBasis=b;
        }
        this.cancel();
    }

    update(d,departure,sample,restartMl) {
        if (departure!==this.departure) {
            this.reset();
            this.departure=departure;
        }
        if (this.last!==null && (d.now<this.last || d.now-this.last>=2500)) {
            this.cancel();
            this.samples=[];
        }
        this.last=d.now;
        if (!valid(d)) {
            this.samples=[];
            return this.cancel();
        }
        if (!d.msa) {
            // Retain stable samples if MSA is switched on at this same standstill.
            if (this.armed || this.start!==null || this.running!==null) this.cancel();
            this.learn(d,sample);
            return;
        }
        if (this.start!==null) {
            // Speed may arrive a frame before the restart. Hide at once and
            // never credit moving time, even if RPM arrives much later.
            if (d.kmh>0 && this.moved===null) this.moved=d.now;
            if (this.moved!==null && d.now-this.moved>1200) return this.cancel();
            if (d.rpm>0) this.finish(this.moved===null ? d.now : this.moved);
            else return;
        }
        this.learn(d,sample);
        if (d.rpm>=450) {
            this.running=d.time.rpm;
            if (d.kmh>0) this.armed=true;
        }
        if (this.armed && d.rpm===0 && d.kmh===0 && d.now-this.running<2500) {
            this.start=d.now;
            this.basis=basis(this.estimate(d),restartMl);
            this.samples=[];
            this.armed=false;
        }
    }

    item(d,p) {
        if (this.start===null || this.moved!==null || !valid(d) || !d.msa || d.kmh!==0 || d.rpm!==0 ||
            d.now-this.start<250 || d.now-this.start>=1000000) return null;
        return frame(d.now-this.start,this.basis,p,d.night);
    }

    reference(restartMl) {
        const b=this.basis || this.lastBasis || basis(null,restartMl);
        const label=this.basis ? '' : this.lastBasis ? 'Было ' : '';
        return label+(b.fallback ? 'резерв ' : '')+decimal(b.lph)+' л/ч    ~'+decimal(b.targetMs/1000)+' с';
    }

    summary() {
        return 'Автостопы    '+this.count+'    '+Math.floor(this.total/1000)+' с    В минусе    '+this.short;
    }

    balance() {
        if (!this.count) return 'Баланс    нет автостопов';
        return balanceLabel(this.netMl)+'    По резерву    '+this.fallbackCount+' из '+this.count;
    }
}
module.exports={AutoStop,card,rounded,balanceLabel};
