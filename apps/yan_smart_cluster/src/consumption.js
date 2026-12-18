'use strict';

// Two fixed fuel-rate reads on the single-engine X7 M50d. No generic
// request interface, discovery, session changes, tester present or writes.
const iface = 'com.harman.infotainment.systemfunctions.tasu.tasu.InternalTasu';
const instance = 'SystemFunctionsInternalTasuInst1';
const sources = [
    {name:'DDE', sid:0x22, id:[0x56,0x56], scale:0.00119209*3.6}, // ml/s to L/h
    {name:'OBD', sid:0x01, id:[0x5e], scale:0.05} // L/h
];

function parse(event,source) {
    if (!event || ![undefined,0,'NO_ERROR'].includes(event.errorCode)) return null;
    let bytes = event.udsResponse || event;
    if (bytes.data) bytes=bytes.data;
    if (!(bytes instanceof Uint8Array || Array.isArray(bytes)) ||
        bytes.length<12 || bytes.length>14 || bytes[6]!==0x12 || bytes[2]===0x7f) return null;
    const b = Array.from(bytes.slice(9));
    if (!b.every(x=>Number.isInteger(x) && x>=0 && x<=255)) return null;
    if (b[0]===0x7f && b[1]===source.sid && b.length===3) {
        if (b[2]===0x78) return null;
        return {error:[0x11,0x12,0x31].includes(b[2]) ? 'unsupported' : 'busy'};
    }
    if (b.length!==3+source.id.length || b[0]!==source.sid+0x40 ||
        !source.id.every((v,i)=>v===b[1+i])) return null;
    const value = (b[b.length-2]*256+b[b.length-1])*source.scale;
    return value<=150 ? {value} : {error:'invalid'};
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
    }

    stop() {
        const link=this.link;
        this.link=null;
        this.pending=null;
        this.sample=null;
        if (link) shutdown(link.proxy);
    }

    fail(reason) {
        this.stop();
        this.status=reason;
        this.failures++;
        this.next=this.now()+(this.failures>=3 ? 60000 : 10000);
    }

    async connect(link) {
        if (link!==this.link) return;
        try {
            const p=await this.builders.buildTypedProxy(iface,instance);
            if (link!==this.link) return shutdown(p);
            link.proxy=p;
            await p.init();
            if (link!==this.link) return;
            await p.waitUntilAvailable();
            if (link!==this.link) return;
            const onReceive=e=>this.response(link,e);
            const native=p._someIpProxy;
            if (native && typeof native.callMethod==='function' && typeof native.subscribe==='function') {
                await native.subscribe({name:'sendTasuResponse',onReceive});
                link.read=params=>native.callMethod('sendTasuRequest',params,1500);
            } else if (p.sendTasuResponse && typeof p.sendTasuRequest==='function') {
                await p.sendTasuResponse.subscribe(onReceive);
                link.read=params=>p.sendTasuRequest(params);
            } else throw new Error('no fuel transport');
        } catch (_) {
            if (link===this.link) this.fail('нет связи с DDE');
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
        if (q.result.error==='unsupported') {
            this.sample=null;
            if (this.index===0) {
                this.index=1;
                this.status='проверка OBD';
            } else {
                this.fail('расход недоступен');
                this.next=this.now()+60000;
            }
        } else if (q.result.error) this.fail('пауза чтения');
        else {
            this.failures=0;
            this.status=q.source.name;
            this.sample={lph:q.result.value,at:q.at};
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
            const verdict=result && typeof result==='object' ? result.TasuErrorEnum : result;
            if ((result && typeof result==='object' && Object.keys(result).length && verdict===undefined) ||
                ![undefined,0,1,'NO_ERROR','REQUEST_PENDING'].includes(verdict) ||
                this.now()-q.at>=2000) return this.fail('пауза чтения');
            q.accepted=true;
            this.finish(q);
        } catch (_) {
            if (q===this.pending) this.fail('пауза чтения');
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
                // An unsupported identifier may also time out. After the pause
                // try the standard fuel PID once, never poll both in parallel.
                if (this.pending.accepted && this.index===0 && this.status!=='DDE') this.index=1;
                this.fail('нет ответа DDE');
            }
            return;
        }
        if (now<this.next) return;
        if (!this.link) {
            this.status='подключение';
            const link=this.link={start:now};
            setImmediate(()=>this.connect(link));
        } else if (!this.link.read) {
            if (now-this.link.start>=5000) this.fail('нет связи с DDE');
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
    return ['FLOW',main,fill,'flow',p.night && data.night,p.barPosition,{hourly,mean}];
}

module.exports = {card,Meter};
