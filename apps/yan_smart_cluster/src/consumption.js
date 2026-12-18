'use strict';

// Fixed fuel-rate reads on the single-engine X7 M50d. No generic
// request interface, discovery, session changes, tester present or writes.
const iface = 'com.harman.infotainment.systemfunctions.tasu.tasu.InternalTasu';
const instance = 'SystemFunctionsInternalTasuInst1';
const sources = [
    // D83BX7C0 SG_FUNKTIONEN: FlSys_dvolFlConsAvrg and FlSys_dvolEngFlCons.
    // 5656 on this diesel is a correction table entry, not a fuel rate.
    {name:'DDE 4456', code:'4456', sid:0x22, id:[0x44,0x56], scale:0.05, offset:0},
    {name:'OBD 5E', code:'5E', sid:0x01, id:[0x5e], scale:0.05, offset:0},
    {name:'DDE 482D', code:'482D', sid:0x22, id:[0x48,0x2d], scale:0.5, offset:-16383.5}
];

function parse(event,source) {
    if (!event) return null;
    if (![undefined,0,'0','NO_ERROR'].includes(event.errorCode)) return {error:'transport'};
    let bytes = event.udsResponse || event;
    if (bytes.data) bytes=bytes.data;
    if (!Number.isInteger(bytes.length) || bytes.length<5 || bytes.length>14) return null;
    if (bytes[2]===0x7f) return {error:'transport'};
    if (bytes.length<12 || bytes[6]!==0x12) return null;
    if (!(bytes instanceof Uint8Array || Array.isArray(bytes))) bytes=Array.from(bytes);
    const b = Array.from(bytes.slice(9));
    if (!b.every(x=>Number.isInteger(x) && x>=0 && x<=255)) return null;
    if (b[0]===0x7f && b[1]===source.sid && b.length===3) {
        if (b[2]===0x78) return null;
        return {error:[0x11,0x12,0x31].includes(b[2]) ? 'unsupported' : 'busy',
            detail:'NRC '+b[2].toString(16).toUpperCase()};
    }
    if (b.length!==3+source.id.length || b[0]!==source.sid+0x40 ||
        !source.id.every((v,i)=>v===b[1+i])) return null;
    const value = (b[b.length-2]*256+b[b.length-1])*source.scale+source.offset;
    return value>=0 && value<=150 ? {value} : {error:'invalid'};
}

function shutdown(proxy) {
    if (proxy) setImmediate(()=>Promise.resolve().then(()=>proxy.shutdown()).catch(()=>{}));
}

function running(data) {
    return data.rpm>=450 && data.now-data.time.rpm<1600 && Number.isFinite(data.kmh) &&
        (data.ready || data.gear==='D');
}

class Meter {
    constructor(builders,now) {
        this.builders=builders;
        this.now=now;
        this.index=0;
        this.next=0;
        this.failures=0;
        this.status='';
        this.results=[];
        this.selected=false;
    }

    stop() {
        const link=this.link;
        this.link=null;
        this.pending=null;
        this.sample=null;
        if (link) shutdown(link.proxy);
    }

    report() {
        return sources.map((s,i)=>s.code+' '+(this.results[i] || '-')).join('    ');
    }

    // Keep the chosen source after a transient loss. Only a missing or
    // unsupported signal moves the search forward, never a busy transport.
    advance() {
        this.selected=false;
        this.index=(this.index+1)%sources.length;
        return this.index===0;
    }

    fail(reason,detail) {
        if (detail) this.results[this.index]=detail;
        this.stop();
        this.status=reason;
        this.failures++;
        this.next=this.now()+(this.failures>=3 ? 60000 : 10000);
    }

    async connect(link) {
        if (link!==this.link) return;
        try {
            link.stage='прокси';
            const p=await this.builders.buildTypedProxy(iface,instance);
            if (link!==this.link) return shutdown(p);
            link.proxy=p;
            link.stage='запуск';
            await p.init();
            if (link!==this.link) return;
            link.stage='сервис';
            await p.waitUntilAvailable();
            if (link!==this.link) return;
            const onReceive=e=>this.response(link,e);
            link.stage='подписка';
            const native=p._someIpProxy;
            if (native && typeof native.callMethod==='function' && typeof native.subscribe==='function') {
                await native.subscribe({name:'sendTasuResponse',onReceive});
                link.read=params=>native.callMethod('sendTasuRequest',params,1500);
            } else if (p.sendTasuResponse && typeof p.sendTasuRequest==='function') {
                await p.sendTasuResponse.subscribe(onReceive);
                link.read=params=>p.sendTasuRequest(params);
            } else throw new Error('no fuel transport');
        } catch (_) {
            if (link===this.link) this.fail('нет связи с DDE',link.stage);
        }
    }

    response(link,event) {
        const q=this.pending;
        if (link!==this.link || !q || !q.sent || this.now()-q.at>=2000) return;
        const result=parse(event,q.source);
        if (result && !q.result) {
            q.result=result;
            this.finish(q);
        }
    }

    finish(q) {
        if (!q.accepted || !q.result || this.pending!==q) return;
        this.pending=null;
        const result=q.result;
        if (result.error==='invalid' && this.selected) {
            // A single unavailable value must not replace a known good signal.
            this.fail('вне диапазона','диапазон');
        } else if (result.error==='unsupported' || result.error==='invalid') {
            this.sample=null;
            this.results[this.index]=result.detail || 'диапазон';
            const done=this.advance();
            if (done || result.error==='invalid') {
                this.fail(done ? 'расход недоступен' : 'вне диапазона');
                if (done) this.next=this.now()+60000;
            } else this.status='проверка '+sources[this.index].name;
        } else if (result.error) {
            this.fail('пауза чтения',result.detail || 'TASU');
        } else {
            this.failures=0;
            this.selected=true;
            this.results[this.index]='OK';
            this.status=q.source.name;
            this.sample={lph:result.value,at:q.at,coarse:q.source.scale>0.05};
        }
    }

    async send(q) {
        if (q!==this.pending) return;
        const source=q.source;
        q.at=this.now();
        this.next=q.at+1000;
        q.sent=true;
        try {
            const result=await this.link.read({
                sourceAddress:0xf2,targetAddress:0x12,serviceID:source.sid,subroutineID:0,
                udsDataLength:source.id.length,udsData:Buffer.from(source.id),deadlockTime:0
            });
            if (q!==this.pending) return;
            let verdict=result;
            if (result && typeof result==='object') {
                const keys=Object.keys(result);
                verdict=result.TasuErrorEnum;
                if (verdict===undefined && keys.length===1 && ['errorCode','result','returnValue','status'].includes(keys[0])) {
                    verdict=result[keys[0]];
                }
                if (keys.length && verdict===undefined) return this.fail('пауза чтения','формат');
            }
            if (![undefined,0,1,'0','1','NO_ERROR','REQUEST_PENDING'].includes(verdict) ||
                this.now()-q.at>=2000) return this.fail('пауза чтения',
                    /BUSY|TEMPORARILY_NOT_ACCEPTED/.test(String(verdict)) ? 'занят' : 'отказ');
            q.accepted=true;
            this.finish(q);
        } catch (_) {
            if (q===this.pending) this.fail('пауза чтения','вызов');
        }
    }

    update(data,wanted) {
        if (!wanted || !running(data)) {
            if (this.link) this.stop();
            return;
        }
        const now=this.now();
        if (this.pending) {
            if (now-this.pending.at>=2000) {
                const q=this.pending;
                this.results[this.index]=q.accepted ? 'нет ответа' : 'вызов';
                const done=q.accepted && (!this.selected || this.failures>=2) && this.advance();
                this.fail('нет ответа '+q.source.name);
                if (done) this.next=this.now()+60000;
            }
            return;
        }
        if (now<this.next) return;
        if (!this.link) {
            this.status='подключение';
            const link=this.link={start:now};
            setImmediate(()=>this.connect(link));
        } else if (!this.link.read) {
            if (now-this.link.start>=5000) this.fail('нет связи с DDE',this.link.stage);
        } else {
            const q=this.pending={source:sources[this.index],at:now};
            setImmediate(()=>this.send(q));
        }
    }

    rate(data,since) {
        const sample=this.sample;
        if (!sample || !running(data) || sample.at<since || data.time.kmh<since ||
            data.now<sample.at || data.now-sample.at>=2500 || Math.abs(data.time.kmh-sample.at)>2400) return null;
        return sample.lph;
    }

    describe(data) {
        if (!data.ready) return 'проверка в P';
        if (!running(data)) return 'ожидание оборотов';
        const rate=this.rate(data,-1);
        return rate===null ? this.status || 'ожидание' : rate.toFixed(1)+' л/ч    '+this.status;
    }
}

function card(data,p,average,lph) {
    const hourly=data.kmh<5;
    const value=Number.isFinite(lph) && lph>=0 ? (hourly ? lph : lph*100/data.kmh) : null;
    const main=value===null || value>999 ? '--' : value.toFixed(value>=99.95 ? 0 : 1);
    const mean=p.barCounter==='off' ? null : Number.isFinite(average) ? average.toFixed(1) : '--';
    const fill=main==='--' ? null : Math.min(1,value/(hourly ? 5 : 20));
    return ['FLOW',main,fill,'flow',p.night && data.night,p.barPosition,{hourly,mean,barStyle:p.barStyle}];
}

module.exports = {card,Meter};
