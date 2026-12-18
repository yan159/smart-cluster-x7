'use strict';

// Display assumptions in seconds of warm idle, not an engine calibration.
const early = 3, late = 10;
const fresh = (d,key) => Number.isFinite(d.time[key]) && d.time[key]>=0 &&
    d.time[key]<=d.now && d.now-d.time[key]<2500;
function valid(d) {
    return d.gear==='D' && typeof d.msa==='boolean' && Number.isFinite(d.kmh) && d.kmh>=0 &&
        Number.isFinite(d.rpm) && ['gear','kmh','rpm','msa'].every(k=>fresh(d,k));
}

function card(ms,rate,p,night) {
    const s=ms/1000, seconds=Math.min(999,Math.floor(s));
    const phase=s<early ? 0 : s<late ? 1 : 2;
    const ml=Number.isFinite(rate) && s>late ? Math.floor((seconds-late)*rate/3.6*10+1e-9)/10 : 0;
    return ['FLOW',String(seconds),Math.min(1,s/late),'flow',!!(night && p.night),p.barPosition,
        {stop:true,phase,delta:Math.abs(seconds-late),ml:ml>0 ? Math.min(999,ml) : null}];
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
        this.low=0;
        this.high=0;
        this.complete=true;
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
        this.rate=null;
    }

    // Reuse completed fuel-strip reads only. Never request a sample here.
    learn(d,sample) {
        if (d.kmh!==0 || d.rpm<550 || d.rpm>1000 || !(d.coolant>=70 && d.coolant<=105)) {
            this.idle=null;
            return;
        }
        if (this.idle===null) this.idle=d.now;
        const last=this.samples[this.samples.length-1];
        if (!sample || !Number.isFinite(sample.at) || sample.at<this.idle+2000 ||
            sample.at>d.now || d.now-sample.at>=2500 || (last && sample.at-last.at<900) ||
            !(sample.lph>=0.3 && sample.lph<=2.5)) return;
        this.samples.push({at:sample.at,lph:sample.lph,temp:d.coolant});
        if (this.samples.length>7) this.samples.shift();
    }

    estimate(d) {
        const a=this.samples.filter(x=>d.now>=x.at && d.now-x.at<300000 &&
            Number.isFinite(d.coolant) && Math.abs(x.temp-d.coolant)<=5).map(x=>x.lph).sort((a,b)=>a-b);
        if (a.length<3) return null;
        const mid=Math.floor(a.length/2), median=(a[mid]+a[a.length-1-mid])/2;
        return a.filter(x=>Math.abs(x-median)<=median*.15).length>=Math.max(3,Math.ceil(a.length*.7)) ? median : null;
    }

    finish(end) {
        const ms=end-this.start;
        if (ms>=250 && ms<1000000) {
            this.count++;
            this.total+=ms;
            if (ms<early*1000) this.short++;
            if (this.rate===null) this.complete=false;
            else {
                this.low+=(ms/1000-late)*this.rate/3.6;
                this.high+=(ms/1000-early)*this.rate/3.6;
            }
        }
        this.cancel();
    }

    update(d,departure,sample) {
        if (departure!==this.departure) {
            this.reset();
            this.departure=departure;
        }
        if (this.last!==null && (d.now<this.last || d.now-this.last>=2500)) {
            this.cancel();
            this.samples=[];
        }
        this.last=d.now;
        if (!valid(d)) return this.cancel();
        if (!d.msa) {
            // A warm idle with MSA switched off can still inform a later stop.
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
            this.rate=this.estimate(d);
            this.armed=false;
        }
    }

    item(d,p) {
        if (this.start===null || this.moved!==null || !valid(d) || !d.msa || d.kmh!==0 || d.rpm!==0 ||
            d.now-this.start<250 || d.now-this.start>=1000000) return null;
        return card(d.now-this.start,this.rate,p,d.night);
    }

    summary() {
        return 'Автостопы    '+this.count+'    '+Math.floor(this.total/1000)+' с    До 3 с    '+this.short;
    }

    balance() {
        if (!this.count || !this.complete) return 'Баланс    нет замеров холостого хода';
        const fmt=n=>(n>0 ? '+' : '')+n.toFixed(1);
        return 'Оценка за поездку    '+fmt(this.low)+' ... '+fmt(this.high)+' мл';
    }
}
module.exports={AutoStop,card};
