'use strict';
const fs = require('fs');
const path = require('path');
const RAD = Math.PI / 180;
function distance(a, b) {
  const x = (b.longitude-a.longitude)*RAD*Math.cos((a.latitude+b.latitude)*RAD/2);
  const y = (b.latitude-a.latitude)*RAD;
  return Math.hypot(x,y)*6371000;
}
function xy(p, origin) { return [(p.longitude-origin.longitude)*RAD*Math.cos(origin.latitude*RAD)*6371000, (p.latitude-origin.latitude)*RAD*6371000]; }
const cross = (a,b) => a[0]*b[1]-a[1]*b[0];
function crossing(from,to,gate) {
  const q=xy(gate.b,gate.a), p=xy(from,gate.a), end=xy(to,gate.a), r=[end[0]-p[0],end[1]-p[1]];
  const denominator=cross(r,q);
  if(Math.abs(denominator)<0.001) return null;
  const minus=[-p[0],-p[1]], t=cross(minus,q)/denominator, u=cross(minus,r)/denominator;
  if(t<0||t>1||u<0||u>1) return null;
  return {time:from.timestamp+(to.timestamp-from.timestamp)*t,direction:Math.sign(denominator)};
}
function validateConfig(input) {
  if(!input||!Array.isArray(input.gates)||input.gates.length>6) throw Error('Use a start/finish line and up to five splits');
  const gates=input.gates.map((gate,i)=>{
    for(const point of [gate.a,gate.b]) if(!point||!Number.isFinite(point.latitude)||Math.abs(point.latitude)>90||!Number.isFinite(point.longitude)||Math.abs(point.longitude)>180) throw Error('Invalid line coordinates');
    const length=distance(gate.a,gate.b);
    if(length<8||length>100) throw Error('Draw each line 8–100 metres long, across the track');
    return {label:i===0?'Start/Finish':`Sector ${i}`,a:{...gate.a},b:{...gate.b}};
  });
  return {name:'Casey Fields criterium',gates,minLapSeconds:30,minLapDistanceM:300,maxAccuracyM:20};
}
class RaceEngine {
  constructor(directory,sessionId) {
    this.filename=directory?path.join(directory,'gps-race.json'):null;this.sessionId=sessionId;
    this.config=validateConfig({gates:[]});this.revision=0;this.reset();
    if(this.filename) try {
      const saved=JSON.parse(fs.readFileSync(this.filename,'utf8'));
      this.config=validateConfig(saved.config);this.revision=saved.revision||0;
      if(saved.sessionId===sessionId) Object.assign(this,saved.state);
    } catch(e) {if(e.code!=='ENOENT') throw e;}
    // Never bridge an unobserved restart interval with a position segment.
    this.previous=null;this.receivedAt=null;this.speedKmh=null;this.lapStart=null;this.lapValid=false;this.directions={};this.armed=this.config.gates.map(()=>true);
  }
  reset() {
    this.previous=null;this.receivedAt=null;this.speedKmh=null;this.firstTime=null;this.lastTime=null;
    this.distanceM=0;this.observedSeconds=0;this.lapStart=null;this.lapDistanceStart=0;this.nextGate=1;
    this.lapValid=false;this.partial=[];this.laps=[];this.bestLap=null;this.lastLap=null;this.lastSplit=null;this.deltaSeconds=null;
    this.directions={};this.armed=(this.config?.gates||[]).map(()=>true);this.message='Waiting for GPS';
  }
  persist() {
    if(!this.filename) return;
    const state={};for(const key of ['firstTime','lastTime','distanceM','observedSeconds','laps','bestLap','lastLap','lastSplit','deltaSeconds'])state[key]=this[key];
    fs.mkdirSync(path.dirname(this.filename),{recursive:true});
    fs.writeFileSync(this.filename+'.tmp',JSON.stringify({sessionId:this.sessionId,config:this.config,revision:this.revision,state}));fs.renameSync(this.filename+'.tmp',this.filename);
  }
  configure(input,revision) {
    if(revision!==this.revision) {const e=Error('Track settings changed; refresh and try again');e.status=409;throw e;}
    const config=validateConfig(input);this.config=config;this.revision++;this.reset();this.persist();
  }
  startStint(revision) {
    if(revision!==this.revision){const e=Error('Race state changed; refresh and try again');e.status=409;throw e;}
    this.revision++;this.firstTime=null;this.lapStart=null;this.lapValid=false;this.partial=[];this.nextGate=1;this.previous=null;this.deltaSeconds=null;this.persist();
  }
  accept(gps,now=Date.now()) {
    if(!gps||!Number.isFinite(gps.timestamp)||!Number.isFinite(gps.latitude)||Math.abs(gps.latitude)>90||!Number.isFinite(gps.longitude)||Math.abs(gps.longitude)>180) return false;
    if(this.lastTime!==null&&gps.timestamp<=this.lastTime)return false;
    if(Math.abs(now-gps.timestamp)>15000||!Number.isFinite(gps.accuracy)||gps.accuracy<0||gps.accuracy>this.config.maxAccuracyM){this.message='GPS accuracy or timestamp unsuitable';return false;}
    const before=this.previous;const dt=before?(gps.timestamp-before.timestamp)/1000:0;
    const metres=before?distance(before,gps):0;
    if(before&&dt<=5&&metres>dt*120/3.6+Math.max(gps.accuracy,before.accuracy)+5){this.message='GPS position jump rejected';return false;}
    if(gps.speed!=null&&(!Number.isFinite(gps.speed)||gps.speed>120/3.6)){this.message='GPS speed rejected';return false;}
    let speed=gps.speed!=null&&gps.speed>=0?gps.speed*3.6:null;
    if(speed===null&&before&&dt>0&&dt<=5&&gps.accuracy<=10&&before.accuracy<=10) speed=metres<Math.max(2,gps.accuracy,before.accuracy)?0:metres/dt*3.6;
    if(speed!==null&&speed<2) speed=0;
    const previousSpeed=this.speedKmh;
    this.speedKmh=speed;this.receivedAt=now;this.lastTime=gps.timestamp;
    if(this.firstTime===null)this.firstTime=gps.timestamp;
    if(before&&dt<=5&&speed!==null&&previousSpeed!==null){this.distanceM+=(speed+previousSpeed)/2/3.6*dt;this.observedSeconds+=dt;}
    if(before&&dt>5){this.lapValid=false;this.lapStart=null;this.partial=[];this.nextGate=1;this.deltaSeconds=null;}
    this.message=this.config.gates.length?'Waiting for start/finish crossing':'Crew must place a start/finish line';
    if(before&&dt>0&&dt<=5&&speed!==null&&speed>=3) this.processGates(before,gps);
    this.previous={...gps};this.persist();return true;
  }
  processGates(from,to) {
    const events=[];
    this.config.gates.forEach((gate,index)=>{
      const midpoint={latitude:(gate.a.latitude+gate.b.latitude)/2,longitude:(gate.a.longitude+gate.b.longitude)/2};
      if(distance(from,midpoint)>30)this.armed[index]=true;
      const event=crossing(from,to,gate);
      if(event&&this.armed[index])events.push({...event,index});
    });
    events.sort((a,b)=>a.time-b.time);
    for(const event of events){
      const i=event.index;if(this.directions[i]&&this.directions[i]!==event.direction)continue;
      this.armed[i]=false;
      if(i===0){
        if(this.lapStart!==null){
          const elapsed=(event.time-this.lapStart)/1000;
          if(elapsed<this.config.minLapSeconds||this.distanceM-this.lapDistanceStart<this.config.minLapDistanceM)continue;
          if(this.lapValid&&this.nextGate===this.config.gates.length){
            const sectors=[...this.partial,elapsed];const lap={number:(this.lastLap?.number||0)+1,durationSeconds:elapsed,sectors,distanceM:this.distanceM-this.lapDistanceStart};
            this.deltaSeconds=this.bestLap?elapsed-this.bestLap.durationSeconds:null;
            this.lastLap=lap;this.laps=[...this.laps.slice(-199),lap];
            if(!this.bestLap||elapsed<this.bestLap.durationSeconds)this.bestLap=lap;
          }
        }
        this.directions[0]=event.direction;this.lapStart=event.time;this.lapDistanceStart=this.distanceM;this.nextGate=1;this.partial=[];this.lapValid=true;
      }else if(this.lapStart!==null&&i===this.nextGate){
        const elapsed=(event.time-this.lapStart)/1000;this.directions[i]=event.direction;
        const duration=elapsed-(this.partial[this.partial.length-1]||0);this.partial.push(elapsed);this.nextGate++;
        this.lastSplit={sector:i,durationSeconds:duration,elapsedSeconds:elapsed};
        this.deltaSeconds=this.bestLap?elapsed-this.bestLap.sectors[i-1]:null;
      }
    }
    if(this.lapStart!==null)this.message='Timing lap';
  }
  snapshot(now=Date.now()) {
    const fresh=this.receivedAt!==null&&now-this.receivedAt<5000;
    const currentLapSeconds=this.lapStart===null||this.lastTime===null?null:Math.max(0,(this.lastTime-this.lapStart)/1000);
    return {sessionId:this.sessionId,revision:this.revision,config:this.config,gpsFresh:fresh,receivedAt:this.receivedAt,
      gpsTimestamp:this.lastTime,position:this.previous?{latitude:this.previous.latitude,longitude:this.previous.longitude}:null,accuracyM:fresh?this.previous?.accuracy??null:null,speedKmh:fresh?this.speedKmh:null,
      averageSpeedKmh:this.observedSeconds>0?this.distanceM/this.observedSeconds*3.6:null,distanceM:this.distanceM,
      timeInBikeSeconds:this.firstTime===null||this.lastTime===null?0:Math.max(0,(this.lastTime-this.firstTime)/1000),
      lapCount:this.lastLap?.number||0,currentLapSeconds,lastLapSeconds:this.lastLap?.durationSeconds??null,
      bestLapSeconds:this.bestLap?.durationSeconds??null,lastSplit:this.lastSplit,deltaSeconds:this.deltaSeconds,
      laps:this.laps,message:fresh?this.message:'GPS unavailable or stale',powerW:null,cadenceRpm:null,batteryVoltage:null};
  }
}
module.exports={RaceEngine,distance,crossing,validateConfig};
