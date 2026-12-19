
'use strict';
const $=id=>document.getElementById(id), clamp=(v,l,h)=>Math.max(l,Math.min(h,v)), keys=new Set(), bind={};
let calibration=null, devices=[], snapshot=[], mode='keys', power=.35, phase='ready', lean=0, velocity=0, score=0,time=0,best=0, speed=0,last=0,refresh=0,sign=1, tilt=0, wheelLean=0;
let towerOn=true,target=4960,active=4960,nextRadio=0,radioGrace=0,nextTaxi=0,taxi=null,taxiFlipped=false,taxiJolt=0,lastCall="",caseCopy=null;
let storage;
const mappingKey='cessna-pro-skater:controls:v1';
const actions=['rudder','throttle','taxiAxis'];
try{storage=localStorage;best=Number(storage.getItem('cessna-pro-skater:best:v1'))||0;
 const saved=JSON.parse(storage.getItem(mappingKey)||'{}');
 for(const name of actions){
  const b=saved.bindings?.[name];
  if(b&&typeof b.id==='string'&&Number.isInteger(b.index)&&Number.isInteger(b.axis)&&Number.isFinite(b.rest)&&Number.isFinite(b.end)&&Math.abs(b.end-b.rest)>=.18)bind[name]=b;
 }
 taxiFlipped=saved.taxiFlipped===true;
}catch{}
function saveBindings(){try{storage?.setItem(mappingKey,JSON.stringify({bindings:bind,taxiFlipped}))}catch{}}
const ctx=$('scene').getContext('2d');
// Race branch only: re-enable taxi when returning to the runway branch.
const RACE_CIRCUIT=true;
const TAXI_ENABLED=!RACE_CIRCUIT;
function readDevices(){try{return Array.from(navigator.getGamepads?.()||[]).filter(p=>p&&p.connected!==false).map(p=>({id:p.id,index:p.index,axes:Array.from(p.axes)}))}catch{return []}}
function axesFrom(pads){return pads.flatMap(p=>p.axes.map((value,axis)=>({id:p.id,index:p.index,axis,value})))}
function same(a,b){return a.id===b.id&&a.index===b.index&&a.axis===b.axis}
function findAxis(b){
 if(!b)return null;
 const exact=snapshot.find(a=>same(a,b));
 if(exact)return exact;
 const matches=snapshot.filter(a=>a.id===b.id&&a.axis===b.axis);
 return matches.length===1?matches[0]:null;
}
// Profile directions are one-based in the UI; array indices are zero-based.
function hardwareKind(id){
 const name=id.toLowerCase();
 if(/\bt[- .]?rudder\b|t[. ]?flight rudder pedals|thrustmaster(?: tfrp| pedals)|\btfrp\b/.test(name)||(/\b044f\b/.test(name)&&/\bb67[89]\b/.test(name)))return 'tfrp';
 if(/(?:saitek|logitech).*(?:quadrant|throttle)|(?:pro flight|g flight).*quadrant/.test(name)||(/\b06a3\b/.test(name)&&/\b0c2d\b/.test(name)))return 'quadrant';
 return '';
}
function axisName(id,axis){
 const kind=hardwareKind(id);
 return (kind==='tfrp'?['Accelerator (toe)','Brake (toe)','Rudder'][axis]:kind==='quadrant'&&axis<3?'Lever '+(axis+1):null)||'Axis '+(axis+1);
}
function oriented(a,raw){
 const kind=hardwareKind(a.id);
 return ((kind==='tfrp'&&a.axis<2)||(kind==='quadrant'&&a.axis<3))?-raw:raw;
}
function rudderPreset(){
 if(bind.rudder)return null;
 const candidates=snapshot.filter(a=>a.axis===2&&hardwareKind(a.id)==='tfrp');
 const a=candidates[0];
 if(candidates.length!==1||Object.values(bind).some(b=>{const used=findAxis(b);return used&&same(used,a)}))return null;
 return a;
}
function current(name,centered=false){
 const b=bind[name],a=findAxis(b);
 if(!a){const rudder=name==='rudder'?rudderPreset():null;return rudder?clamp(oriented(rudder,rudder.value),-1,1):null}
 // Convert both stored calibration endpoints and the live sample together;
 // presets must not double-invert already calibrated controls.
 const rest=oriented(a,b.rest),end=oriented(a,b.end);
 return clamp((oriented(a,a.value)-rest)/(end-rest),centered?-1:0,1);
}
function available(){return (mode==='consolidated'||mode==='keys'||mode==='wheel'||(mode==='single'&&current('rudder',true)!==null))&&(!bind.throttle||mode==='consolidated'||mode==='keys'||mode==='wheel'||current('throttle')!==null)}
function pedal(){if(mode==='wheel')return wheelLean;if(mode==='single')return current('rudder',true);
 if(mode==='consolidated'){
  const rudder=current('rudder',true);
  if(rudder!==null)return rudder;
 }
 return (keys.has('d')||keys.has('arrowright')?1:0)-(keys.has('a')||keys.has('arrowleft')?1:0)}
const axisPercent=value=>Number.isFinite(value)?Math.round((clamp(value,-1,1)+1)*50):null;
let inventoryKey=null, inventoryRows=[];
function refreshInventory(){
 const root=$('controllerInventory');
 const signature=JSON.stringify([devices.map(p=>[p.index,p.id,p.axes.length]),actions.map(n=>bind[n]||null),calibration?.selected||null]);
 if(signature!==inventoryKey){
  const focus=document.activeElement, focusKey=root.contains(focus)?focus.dataset.axisKey:null;
  inventoryKey=signature;inventoryRows=[];
  const nodes=devices.map(p=>{
   const card=document.createElement('article'), title=document.createElement('h4');
   card.className='input-device';title.textContent=(p.id||'Unnamed controller')+' · slot '+(p.index+1);card.append(title);
   if(!p.axes.length){const empty=document.createElement('p');empty.textContent='No analog axes exposed.';card.append(empty)}
   p.axes.forEach((_,axis)=>{
    const row=document.createElement('div'), text=document.createElement('span'), meter=document.createElement('progress'), out=document.createElement('output'), select=document.createElement('select');
    const axisRef={id:p.id,index:p.index,axis};
    row.className='axis-row';row.dataset.selected=String(Boolean(calibration?.selected&&same(axisRef,calibration.selected)));
    text.textContent='Axis '+(axis+1);text.title=axisName(p.id,axis);meter.max=100;
    const name=(p.id||'Controller')+' slot '+(p.index+1)+', axis '+(axis+1);
    meter.setAttribute('aria-label',name+' position');select.setAttribute('aria-label','Assign '+name);
    select.dataset.axisKey=JSON.stringify([p.index,p.id,axis]);
    const assigned=actions.filter(n=>{const b=findAxis(bind[n])||(n==='rudder'?rudderPreset():null);return b&&same(b,axisRef)}).map(label).join(', ');
    const profileName=axisName(p.id,axis),generic='Axis '+(axis+1);
    select.add(new Option(assigned||(profileName!==generic?profileName+' · Assign…':'Assign to…'),''));
    if(profileName!==generic)meter.setAttribute('aria-label',name+' '+profileName+' position');
    for(const n of actions)select.add(new Option(label(n),n));
    select.onchange=()=>{const n=select.value;select.value='';if(n){cal(n,axisRef);if(calibration?.selected)$(n).focus()}};
    row.append(text,meter,out,select);card.append(row);
    inventoryRows.push({index:p.index,id:p.id,axis,meter,out,select,last:undefined});
   });
   return card;
  });
  if(!nodes.length){const empty=document.createElement('p');empty.textContent='No controllers detected yet.';nodes.push(empty)}
  root.replaceChildren(...nodes);
  if(focusKey)inventoryRows.find(r=>r.select.dataset.axisKey===focusKey)?.select.focus({preventScroll:true});
 }
 for(const r of inventoryRows){
  const raw=devices.find(p=>p.index===r.index&&p.id===r.id)?.axes[r.axis];
  const v=axisPercent(oriented(r,raw));
  if(v===r.last)continue;r.last=v;r.meter.value=v??0;r.out.textContent=v===null?'—':v+'%';
 }
}
function finishCalibration(message){
 if(calibration)$(calibration.name).textContent='Bind '+label(calibration.name);
 calibration=null;$('cancelBinding').hidden=true;
 if(message)$('calstatus').textContent=message;
}
function cal(name,selected=null){
 if(phase==='running'&&!$('setup').open)return;
 snapshot=axesFrom(readDevices());const output=$('calstatus');
 if(selected||!calibration||calibration.name!==name){
  const rest=selected?snapshot.filter(a=>same(a,selected)):snapshot;
  if(!rest.length){output.textContent='No matching axis detected. Reconnect the controller and move it with this page focused.';return}
  finishCalibration();
  calibration={name,rest,selected};$(name).textContent='Save '+label(name);$('cancelBinding').hidden=false;
  output.textContent='Hold '+(name==='throttle'?'full thrust':name==='rudder'?'the rudder all the way right':name==='taxiAxis'?'your taxi axis all the way right':'the selected control fully down')+', then click Save.';return;
 }
 if(calibration.selected&&!snapshot.some(a=>same(a,calibration.selected))){finishCalibration('Selected axis disconnected. Reconnect it and assign again.');return}
 let candidates=snapshot.flatMap(a=>{let base=calibration.rest.find(b=>same(a,b));return base?[{...a,rest:base.value,end:a.value,delta:Math.abs(a.value-base.value)}]:[]}).sort((a,b)=>b.delta-a.delta);
 const c=candidates[0]; if(!c||c.delta<.18){output.textContent='No clear movement. Keep the control held and click Save again.';return}
 if(actions.some(key=>{const existing=findAxis(bind[key])||(key==='rudder'?rudderPreset():null);return key!==name&&existing&&same(existing,c)})){output.textContent='That axis is already used. Pick a separate axis.';return}
 bind[name]=c;finishCalibration('Saved '+label(name)+' on axis '+(c.axis+1)+'. Release the control before the next binding.');
 saveBindings();showBindings();
}
function label(n){return {rudder:'rudder',throttle:'thrust',taxiAxis:'taxi axis'}[n]}
function showBindings(){
 const root=$('bindings');
 const entries=[['rudder','Rudder'],['throttle','Thrust'],['taxiAxis','Taxi']].filter(([id])=>TAXI_ENABLED||id!=='taxiAxis');
 const statusFor=name=>findAxis(bind[name])?'Connected':name==='rudder'&&rudderPreset()?'Axis 3 (auto)':bind[name]?'Reconnect controller':'Not mapped';
 const key=entries.map(([name])=>statusFor(name)).join('/');
 if(root.dataset.state===key)return;
 root.dataset.state=key;
 root.replaceChildren(...entries.map(([name,title])=>{
  const cell=document.createElement('div'),heading=document.createElement('strong'),status=document.createElement('span');
  cell.className='binding-card';heading.textContent=title;
  status.textContent=statusFor(name);
  cell.append(heading,status);return cell;
 }));
}
function setMode(v){if(phase==='running')stop('Input changed. Start a fresh grind.');mode=v;wheelLean=0;keys.clear();$('mode').value=v;$('status').textContent=v==='consolidated'?'Rudder balances, throttle adds thrust. Map controls below.':v==='wheel'?'Over the game: scroll ↓ right, ↑ left. W/S adjusts thrust.':v==='keys'?'W / S: thrust · ← / →: balance':'Hardware mode. Calibrate in USB setup if needed.'}
function speakCall(line){
 if(!$('voice').checked||!window.speechSynthesis||typeof SpeechSynthesisUtterance!=='function')return;
 try{const local=window.speechSynthesis.getVoices().filter(v=>v.localService===true&&/^en(?:-|$)/i.test(v.lang));if(!local.length)return;const voice=new SpeechSynthesisUtterance(line);voice.voice=local.find(v=>v.default)||local[0];voice.rate=.93;voice.pitch=.79;window.speechSynthesis.cancel();window.speechSynthesis.speak(voice)}catch{}
}
function fmtFreq(n){return (n/40).toFixed(3)}
function readFreq(n){return fmtFreq(n).split('').map(c=>c==='.'?'decimal':c).join(' ')}
function signalError(n=active,want=target){return Math.min(1,Math.abs(n-want)/30)}
function showRadio(){
 $('activeFreq').textContent=fmtFreq(active);
 $('radioSignal').textContent=Math.round(100*(1-signalError()))+'%';
}
function tune(steps){
 if(!towerOn)return;
 const wrap=(n,size)=>((n%size)+size)%size;
 const previous=active,whole=Math.floor(active/40),fine=active%40;
 active=Math.abs(steps)===40?(118+wrap(whole-118+Math.sign(steps),19))*40+fine:whole*40+wrap(fine+steps,40);
 showRadio();
 if(phase==='running'&&previous!==target&&active===target){$('radioCall').textContent='Tower: Contact established on '+fmtFreq(active)+'.';nextRadio=Math.min(nextRadio,time+7)}
}
function newFrequency(){
 const jumps=[-42,-39,-3,-2,2,3,39,42].filter(v=>active+v>=4720&&active+v<=5479);
 target=active+jumps[Math.floor(Math.random()*jumps.length)];
 lastCall='Tower. Contact ground on '+readFreq(target)+'.';
 $('radioCall').textContent='TOWER: Contact ground on '+fmtFreq(target)+'.';
 nextRadio=time+20;radioGrace=time+2.6;showRadio();speakCall(lastCall);
}
const taxiCommands=[
 {steps:['left'],line:'Taxi Alpha, turn left onto Bravo.'},
 {steps:['ahead','right'],line:'Taxi straight ahead on Alpha, then turn right at Charlie.'},
 {steps:['right','ahead'],line:'Taxi right onto Delta, then continue straight.'}
];
const taxiNames={left:'LEFT',right:'RIGHT',ahead:'STRAIGHT'};
function directionForAxis(v){return v<-.32?'left':v>.32?'right':'ahead'}
function taxiAxisValue(){const v=current('taxiAxis',true);return v===null?null:v*(taxiFlipped?-1:1)}
function readTaxiAxis(){
 const val=taxiAxisValue(),direction=val===null?(taxi?.queued??null):directionForAxis(val);
 const eta=taxi?' · TURN IN '+Math.max(0,taxi.turnAt-time).toFixed(1)+'s':'';
 const message=(direction===null?'Choose left, straight, or right.':(val===null?'QUEUED ':'AXIS ')+taxiNames[direction])+eta;
 const overlay=$('taxiOverlay');overlay.dataset.active=String(phase==='running'&&!!taxi);
 if($('taxiAxisReadout').textContent!==message)$('taxiAxisReadout').textContent=message;
 for(const [id,code] of [['taxiLeft','left'],['taxiAhead','ahead'],['taxiRight','right']])
  $(id).dataset.lit=String(direction===code);
}
$('flipTaxi').onchange=()=>{taxiFlipped=$('flipTaxi').checked;saveBindings();readTaxiAxis()};
function armJunction(first=false){taxi.turnAt=time+(first?9:7);taxi.queued=null;taxi.marker=speed+112+(first?9:7)*travelRate()}
function showTaxi(){if(taxi)$('taxiCall').textContent='GROUND: '+taxi.line+'  |  '+taxi.steps.slice(taxi.i).map(k=>taxiNames[k]).join(' → ')}
function taxiAction(k){
 if(!TAXI_ENABLED||!towerOn||phase!=='running'||!taxi||taxiAxisValue()!==null)return;
 taxi.queued=k;readTaxiAxis();
}
function reportCase(){
 caseCopy={code:String(1000+Math.floor(Math.random()*9000)),showUntil:0};
 $('caseCard').hidden=false;$('taxiOverlay').dataset.copy='true';
 $('caseMessage').textContent='NO! NO NO! Advise when ready to copy a number.';
 $('caseInput').value='';$('caseDigits').textContent='';
 speakCall('No! No no! Advise when ready to copy a number.');
}
function repeatCase(){
 if(!caseCopy)return;
 caseCopy.showUntil=time+3.6;
 const digits=[...caseCopy.code].join(' ');
 $('caseDigits').textContent=digits;
 $('caseMessage').textContent='Copy the fictional case code.';
 speakCall('Copy case '+digits.split(' ').join('. ')+'.');
}
function clearCase(){
 if(caseCopy&&document.activeElement===$('caseInput')&&phase==='running')$('endRun').focus({preventScroll:true});
 caseCopy=null;$('caseCard').hidden=true;$('caseDigits').textContent='';$('caseInput').value='';$('taxiOverlay').dataset.copy='false';
}
$('caseRepeat').onclick=repeatCase;
$('caseForm').onsubmit=e=>{
 e.preventDefault();
 if(!caseCopy||phase!=='running')return;
 if($('caseInput').value!==caseCopy.code){
  $('caseMessage').textContent='Incorrect. Copy the number again.';
  $('caseInput').select();return;
 }
 clearCase();nextRadio=time+5;nextTaxi=time+9;
 $('taxiCall').textContent='GROUND: Case logged. Continue taxi.';
 speakCall('Case logged. Continue taxi.');
};
function finishJunction(direction){
 const right=direction!==null&&taxi.steps[taxi.i]===direction;
 if(!right){
  taxiJolt=Math.sign(lean||sign)*.65;taxi=null;
  reportCase();return;
 }
 taxi.i++;
 if(taxi.i<taxi.steps.length){armJunction();showTaxi();return}
 taxi=null;score+=100;$('taxiCall').textContent='GROUND: EXCELLENT TAXI! +100 points.';
 speakCall('Excellent taxi!');
}
function travelRate(){return 90+power*350}
function radioTick(dt){
 if(!towerOn)return;
 if(caseCopy&&caseCopy.showUntil<=time&&$('caseDigits').textContent)$('caseDigits').textContent='';
 if(TAXI_ENABLED&&taxi){
  const eta=Math.max(0,taxi.turnAt-time);
  const predicted=speed+112+eta*travelRate();
  // Don't jerk a fork around when a lever moves. The mark converges at zero.
  taxi.marker=speed+112+Math.max(0,(taxi.marker-speed-112)*(1-Math.min(1,dt*3))+((predicted-speed-112)*Math.min(1,dt*3)));
  if(eta===0){
   const v=taxiAxisValue(),direction=v===null?taxi.queued:directionForAxis(v);
   commitTurn(speed+112,direction??'ahead');
   finishJunction(direction);
  }
 }
 if(!caseCopy&&!taxi&&time>=nextRadio&&(!TAXI_ENABLED||Math.abs(time-nextTaxi)>2))newFrequency();
 if(TAXI_ENABLED&&!caseCopy&&!taxi&&time>=nextTaxi){
  const cmd=taxiCommands[Math.floor(Math.random()*taxiCommands.length)];
  taxi={...cmd,i:0,turnAt:0,queued:null};armJunction(true);nextTaxi=time+24;lastCall=cmd.line;showTaxi();speakCall('Ground. '+cmd.line);
 }
 taxiJolt*=Math.exp(-1.5*dt);
}
function resetTower(){
 active=target=4960;nextRadio=2.5;radioGrace=0;nextTaxi=12;taxi=null;taxiJolt=0;lastCall='';clearCase();
 $('radioCall').textContent='Tower standing by.';$('taxiCall').textContent='Taxi prompts will appear here.';showRadio();
}
$('tower').onchange=()=>{if(phase==='running')stop('Tower mode changed. Start a fresh grind.');towerOn=$('tower').checked;$('radio').hidden=!towerOn;$('taxiOverlay').hidden=!TAXI_ENABLED||!towerOn;resetTower()};
$('voice').onchange=()=>{if(!$('voice').checked)window.speechSynthesis?.cancel()};
$('repeat').onclick=()=>{if(caseCopy)repeatCase();else if(lastCall&&phase==='running')speakCall(lastCall)};
for(const [id,steps] of Object.entries({mhzDown:-40,mhzUp:40,fracDown:-1,fracUp:1}))$(id).onclick=()=>tune(steps);
for(const [id,k] of Object.entries({taxiLeft:'left',taxiRight:'right',taxiAhead:'ahead'}))$(id).onclick=()=>taxiAction(k);
const radioKeys={Numpad7:()=>tune(-40),Numpad9:()=>tune(40),Numpad1:()=>tune(-1),Numpad3:()=>tune(1),Numpad4:()=>taxiAction('left'),Numpad6:()=>taxiAction('right'),Numpad8:()=>taxiAction('ahead')};
function start(){if(phase==='running'){stop('Run ended.');return}if(!available()){showSetup();$('status').textContent='Finish binding the selected inputs before starting.';return}phase='running';time=score=speed=tilt=wheelLean=0;resetRoute();if(towerOn)resetTower();sign=Math.random()<.5?-1:1;lean=.025*sign;velocity=0;$('runCard').hidden=true;$('endRun').hidden=false;$('endRun').focus({preventScroll:true});$('status').textContent='Counter the lean. More thrust means faster scenery, more points, and more wobble.'}
function stop(msg){phase='bailed';wheelLean=0;taxi=null;clearCase();$('taxiOverlay').dataset.active='false';if(towerOn)window.speechSynthesis?.cancel();if(Math.floor(score)>best){best=Math.floor(score);try{storage?.setItem('cessna-pro-skater:best:v1',String(best))}catch{}}$('runCard').hidden=false;$('endRun').hidden=true;$('runTitle').textContent=msg.startsWith('BAIL')?'BAIL!':'RUN OVER';$('start').textContent='Grind again';if(!$('setup').open&&document.activeElement===$('endRun'))$('start').focus({preventScroll:true});$('status').textContent=msg}
document.addEventListener('wheel',e=>{
 if($('arcadeGame').hidden||$('setup').open||!e.deltaY)return;
 const onRadio=Boolean(e.target.closest?.('#tuner'));
 const steering=mode==='wheel'&&phase==='running'&&(!towerOn||!onRadio);
 const radioInput=towerOn&&(mode==='consolidated'||onRadio);
 if(!steering&&!radioInput)return;
 if(e.cancelable)e.preventDefault();
 if(e.ctrlKey)return;
 const dir=Math.sign(e.deltaY);
 if(radioInput){tune(dir*40);return}
 // Scroll down still steers right; only radio tuning was reversed.
 if(Math.sign(wheelLean)!==dir)wheelLean=0;
 wheelLean=clamp(wheelLean+dir*.66,-1,1);
},{passive:false});
$('start').onclick=start;$('endRun').onclick=()=>stop('Run ended.');$('mode').onchange=()=>setMode($('mode').value);
for(const n of actions)$(n).onclick=()=>cal(n);
$('cancelBinding').onclick=()=>finishCalibration('Assignment cancelled.');
$('clear').onclick=()=>{if(phase==='running')stop('Bindings cleared.');finishCalibration();for(let n in bind)delete bind[n];taxiFlipped=false;$('flipTaxi').checked=false;saveBindings();setMode('keys');showBindings();$('calstatus').textContent='Cleared. Start each calibration with the control at rest.'};
$('setup').addEventListener('wheel',e=>{if(e.deltaY)$('inputEvent').textContent=(e.ctrlKey?'Ctrl + ':'')+(e.deltaY>0?'Wheel down':'Wheel up')},{passive:true});
window.addEventListener('keydown',e=>{if($('setup').open){if(!e.repeat)$('inputEvent').textContent=e.code||e.key;return}if($('arcadeGame').hidden)return;
 if(caseCopy&&/^Numpad[0-9]$/.test(e.code)&&!e.ctrlKey&&!e.altKey&&!e.metaKey){e.preventDefault();if(!e.repeat&&$('caseInput').value.length<4)$('caseInput').value+=e.code.slice(-1);return}
 if(caseCopy&&e.code==='NumpadEnter'){e.preventDefault();if(!e.repeat)$('caseForm').requestSubmit();return}
 if(e.ctrlKey||e.altKey||e.metaKey)return;
 if(towerOn&&radioKeys[e.code]&&(TAXI_ENABLED||!/^Numpad[468]$/.test(e.code))&&!/^(SELECT|INPUT)$/.test(e.target.tagName)){e.preventDefault();if(!e.repeat)radioKeys[e.code]();return}let k=e.key.toLowerCase();if(/^(SELECT|INPUT)$/.test(e.target.tagName)||(k===' '&&/^(BUTTON|SUMMARY)$/.test(e.target.tagName)))return;if(['a','d','w','s','arrowleft','arrowright',' '].includes(k)){e.preventDefault();if(k===' '&&!e.repeat)start();keys.add(k)}});
window.addEventListener('keyup',e=>keys.delete(e.key.toLowerCase()));
window.addEventListener('blur',()=>{keys.clear();wheelLean=0});document.addEventListener('visibilitychange',()=>{if(document.hidden&&phase==='running')stop('Game was hidden. Start another grind when ready.');keys.clear()});
function step(dt){
 if(phase!=='running')return;
 if(!available()){stop('Controller disconnected or unavailable. Reconnect and start again.');return}
 const throttle=current('throttle');
 if(mode!=='keys'&&throttle!==null)power=throttle;
 else power=clamp(power+((keys.has('w')?1:0)-(keys.has('s')?1:0))*dt*.65,0,1);
 time+=dt;radioTick(dt);const raw=pedal();if(mode==='wheel')wheelLean*=Math.exp(-8*dt);const correction=Math.abs(raw)<.04?0:raw;
 const interference=towerOn?signalError()*.72*clamp((time-radioGrace)/2,0,1):0;
 const wobble=(.17+Math.min(time,80)*.020+power*.52+interference*.88)*(Math.sin(time*2.27)+.45*Math.sin(time*4.49+.3));
 const drift=sign*(.13+.15*power)*(.65+.35*Math.cos(time*1.13));
 const arc=RACE_CIRCUIT?raceRenderer.force(speed)*(.5+power*.65):(railOffset(speed+175)-2*railOffset(speed+112)+railOffset(speed+49))*.008*(.5+power*.65);
 velocity+=((towerOn?taxiJolt:0)+arc+lean*(.99+Math.min(time,90)*.026+power*.56)+wobble+drift+correction*4.15-velocity*2.25)*dt;
 lean+=velocity*dt;speed+=travelRate()*dt;
 if(Math.abs(lean)>=1){lean=clamp(lean,-1,1);stop('BAIL! You lost the rail.');return}
 score+=(34+power*92)*dt;
}
function line(color,w,...points){ctx.beginPath();ctx.strokeStyle=color;ctx.lineWidth=w;ctx.lineCap='round';ctx.lineJoin='round';ctx.moveTo(...points[0]);for(const p of points.slice(1))ctx.lineTo(...p);ctx.stroke()}
function fill(color,...points){ctx.beginPath();ctx.fillStyle=color;ctx.moveTo(...points[0]);for(const p of points.slice(1))ctx.lineTo(...p);ctx.closePath();ctx.fill()}
function circle(x,y,r,color){ctx.fillStyle=color;ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fill()}
// Ground-plane renderer. s is distance along the chosen route, not world Z.
const layers=Object.freeze({clouds:1,horizon:2,landmark:6,verge:32,near:64});
const headingByTurn={left:-.73,ahead:0,right:.73};
const turnLength=475,mod=(a,n)=>((a%n)+n)%n;
let route=[],view=null;
function resetRoute(){route=[{s:0,x:0,z:0,h:0,k:0}]}
resetRoute();
function advance(seg,s){
 const d=s-seg.s,a=seg.h+seg.k*d;
 return seg.k
  ? {s,x:seg.x+(Math.cos(seg.h)-Math.cos(a))/seg.k,z:seg.z+(Math.sin(a)-Math.sin(seg.h))/seg.k,h:a}
  : {s,x:seg.x+d*Math.sin(a),z:seg.z+d*Math.cos(a),h:a};
}
function routeAt(s){
 for(let i=route.length-1;i>0;i--)if(s>=route[i].s)return advance(route[i],s);
 return advance(route[0],s);
}
function commitTurn(s,direction){
 const a=headingByTurn[direction];
 if(!a)return;
 const base={...routeAt(s),k:a/turnLength};
 route.push(base,{...advance(base,s+turnLength),k:0});
 // Keep enough history for scenery behind the rider.
 while(route.length>3&&route[1].s<s-1600)route.shift();
}
function railOffset(s){
 const f=mod(s,2650),chunk=Math.floor(s/2650);
 return (chunk%2===0?1:-1)*58*(f<470||f>2280?0:Math.sin(Math.PI*(f-470)/1810)**2);
}
function project(p,offset=0,elev=0){
 const x=p.x+Math.cos(p.h)*offset-view.x,z=p.z-Math.sin(p.h)*offset-view.z;
 const lateral=x*view.cos-z*view.sin,depth=x*view.sin+z*view.cos+267;
 if(depth<72)return null;
 const k=560/depth;
 return [450+lateral*k,142+(40000-elev*560)/depth,k,depth];
}
function world(s,offset=0,elev=0){return project(routeAt(s),offset,elev)}
function strip(samples,x1,x2,color){
 for(let i=1;i<samples.length;i++){
  const a=samples[i-1],b=samples[i];
  const p=[project(a,x1),project(a,x2),project(b,x2),project(b,x1)];
  if(p.every(Boolean))fill(color,...p.map(v=>v.slice(0,2)));
 }
}
function shadow(x,y,rx,ry,alpha=.24){
 ctx.fillStyle='rgba(6,12,22,'+alpha+')';ctx.beginPath();ctx.ellipse(x,y,rx,ry,0,0,Math.PI*2);ctx.fill();
}
function junctionHint(){
 if(!taxi||caseCopy)return;
 const remaining=Math.max(0,taxi.turnAt-time),blend=clamp(remaining/1.1,0,1);
 const s=speed+112+(taxi.marker-speed-112)*blend,base=routeAt(s),origin=project(base,0,13);
 if(!origin||origin[3]>3000)return;
 for(const [direction,angle] of Object.entries(headingByTurn)){
  const accent=direction===taxi.steps[taxi.i],seg={...base,k:angle/turnLength};
  for(let d=25;d<=520;d+=27){
   if(d>250&&Math.floor(d/27)%2)continue;
   const point=n=>project(n<=turnLength?advance(seg,n+s):advance({...advance(seg,s+turnLength),k:0},n+s),0,13);
   const a=point(d-25),b=point(d);
   if(a&&b)line(accent?'#ffcf67':'#a9b6ad',Math.max(.85,(accent?2.3:1.4)*a[2]),a.slice(0,2),b.slice(0,2));
   if(d===511&&b&&b[0]>105&&b[0]<795){
    const x=b[0],y=b[1]+16;
    ctx.fillStyle=accent?'#ffc963':'#a9b6ad';ctx.fillRect(x-9,y-10,18,14);
    ctx.fillStyle='#122431';ctx.font='bold 12px system-ui';ctx.textAlign='center';
    ctx.fillText({left:'←',ahead:'↑',right:'→'}[direction],x,y+1);ctx.textAlign='start';
   }
  }
 }
 const a=world(s,-260),b=world(s,260);
 if(a&&b)line('#ffc665',Math.max(1,1.6*origin[2]),a.slice(0,2),b.slice(0,2));
}
function aircraftArt(now,running){
 // Rear three-quarter general-aviation profile: high strut-braced wing, cabin, prop, tricycle gear.
 const metal=ctx.createLinearGradient(-30,-125,34,-7);
 metal.addColorStop(0,'#fff6d5');metal.addColorStop(.40,'#ecebd9');
 metal.addColorStop(.65,'#bcd3d5');metal.addColorStop(1,'#49666d');
 const wing=ctx.createLinearGradient(0,-111,0,-51);
 wing.addColorStop(0,'#fff2cf');wing.addColorStop(.57,'#ece4cf');wing.addColorStop(1,'#60828d');
 const exhaust=16+76*power, pulse=Math.sin(now*.025)*7+Math.sin(now*.081)*4;
 if(running&&power>.025){
  for(const [x,y] of [[-52,-31],[69,-27]]){
   fill('rgba(73,149,241,.22)',[x-16,y],[x+17,y],[x+4,y+exhaust*.70],[x-12,y+exhaust+pulse],[x-19,y+exhaust*.61]);
   fill('#65b3f5',[x-10,y],[x+11,y],[x+5,y+exhaust*.43],[x-11,y+exhaust*.89+pulse],[x-12,y+exhaust*.51]);
   fill('#ff9d4e',[x-7,y],[x+7,y],[x+3,y+exhaust*.37],[x-9,y+exhaust*.69+pulse*.65]);
   fill('#ffe7a8',[x-4,y],[x+4,y],[x-6,y+exhaust*.49+pulse*.45]);
  }
 }
 // Nose and prop disc sit behind the high wing in perspective.
 ctx.save();ctx.translate(38,-108);ctx.rotate(.19);
 ctx.fillStyle=running?'rgba(221,233,204,.19)':'rgba(221,233,204,.12)';
 ctx.beginPath();ctx.ellipse(0,0,12,30,0,0,Math.PI*2);ctx.fill();ctx.strokeStyle='rgba(246,233,188,.42)';ctx.lineWidth=1.3;ctx.stroke();
 line('#536c74',2,[-3,-23],[3,21]);circle(0,0,2,'#f7ddb0');ctx.restore();
 // Fixed gear and shadow side of the main legs.
 line('#1b2d38',6,[-15,-48],[-21,-21],[-21,-5]);
 line('#9bafa9',2,[-15,-47],[-21,-21],[-21,-8]);
 line('#22313b',7,[17,-45],[23,-21],[23,-7]);
 line('#d3d7c0',2,[18,-45],[23,-22],[23,-8]);
 for(const [x,y] of [[-21,-6],[23,-7]]){
  ctx.fillStyle='#101c27';ctx.beginPath();ctx.ellipse(x,y,5.2,7.3,-.08,0,Math.PI*2);ctx.fill();circle(x+1,y,2.5,'#899b9c');circle(x+1,y,1.1,'#deceb0');
 }
 line('#2b3c43',3,[42,-72],[46,-58]);circle(46,-56,4,'#192933');
 // Tall cabin and tapering tail boom.
 fill('#233945',[-13,-22],[-21,-44],[-16,-78],[17,-103],[30,-110],[42,-105],[46,-96],[42,-87],[26,-72],[18,-52],[14,-28],[4,-16]);
 fill(metal,[-10,-25],[-17,-44],[-11,-77],[17,-100],[30,-107],[42,-101],[43,-94],[37,-85],[22,-72],[15,-52],[10,-28],[4,-19]);
 fill('#809eaa',[-12,-77],[17,-100],[30,-106],[42,-101],[29,-91],[9,-75]);
 fill('#143745',[-12,-73],[6,-83],[3,-66],[-13,-58]);
 fill('#163440',[8,-84],[25,-95],[25,-80],[7,-68]);
 fill('#2e5667',[28,-96],[38,-102],[42,-96],[35,-88],[28,-83]);
 line('#a9d1ca',1.3,[-10,-72],[3,-80]);line('#bde0d2',1.4,[10,-83],[23,-91]);
 fill('#ba4a42',[-15,-55],[8,-67],[38,-85],[35,-79],[13,-62],[-15,-50],[-4,-33],[-9,-33]);
 line('#58737e',1,[-12,-58],[-13,-47],[-6,-40]);line('#223845',2,[-7,-47],[-3,-47]);
 // Main high wing and its visibly separate support struts.
 line('#253d49',5,[-14,-50],[-57,-68],[-79,-78]);line('#ccd5c4',2.2,[-12,-50],[-57,-67],[-79,-78]);
 line('#243d48',5,[21,-50],[73,-64],[96,-74]);line('#b8ccc5',2.2,[21,-49],[73,-63],[96,-73]);
 fill('#1b333f',[-155,-78],[-148,-84],[-27,-92],[33,-101],[149,-81],[151,-72],[138,-66],[28,-80],[-20,-77],[-147,-68]);
 fill(wing,[-154,-79],[-148,-85],[-27,-94],[32,-101],[149,-82],[145,-74],[138,-71],[28,-85],[-23,-81],[-148,-72]);
 line('#fff2cc',1.2,[-148,-84],[-29,-93]);line('#486773',1.2,[43,-86],[137,-74]);
 line('#728989',1,[-140,-75],[-57,-82]);line('#728989',1,[70,-80],[140,-73]);
 fill('#bb5a46',[-155,-79],[-148,-85],[-143,-84],[-146,-73],[-151,-71]);
 fill('#4c9c88',[141,-83],[150,-81],[146,-74],[139,-71]);
 // Pair of bolt-on jet nacelles with dark nozzles and glowing interiors.
 for(const [x,y] of [[-52,-31],[69,-27]]){
  fill('#203641',[x-12,y-4],[x-13,y-22],[x-1,y-34],[x+14,y-35],[x+20,y-28],[x+15,y-11],[x+8,y+3],[x-7,y+4]);
  fill(metal,[x-9,y-7],[x-10,y-22],[x+1,y-32],[x+13,y-32],[x+17,y-27],[x+13,y-13],[x+6,y-6]);
  line('#3a6571',1.5,[x-8,y-15],[x+13,y-18]);
  ctx.fillStyle='#101f29';ctx.beginPath();ctx.ellipse(x,y,10,6.5,0,0,Math.PI*2);ctx.fill();
  if(running&&power>.025){circle(x,y,4.3,'#e78046');circle(x,y,Math.max(1.4,3.2*power),'#fff4ba')}
 }
 // Tailplane extends across the taper, and the tall fin makes the GA silhouette unmistakable.
 fill('#253c49',[-62,-32],[-18,-43],[9,-46],[63,-35],[63,-29],[13,-32],[-15,-31],[-61,-25]);
 fill(wing,[-62,-32],[-18,-44],[8,-46],[63,-35],[62,-31],[13,-35],[-14,-34],[-60,-28]);
 fill('#233d48',[-10,-27],[-14,-63],[-6,-69],[7,-60],[11,-31],[4,-18]);
 fill(metal,[-8,-28],[-11,-62],[-5,-66],[4,-59],[8,-31],[3,-23]);
 fill('#b55345',[-11,-60],[-5,-64],[4,-57],[5,-53],[-10,-57]);
 line('#71878a',1,[-3,-61],[0,-32]);circle(-151,-77,2.7,'#ff9875');circle(146,-77,2.7,'#a0ffd8');
 // Human-scale roof rider, standing just aft of the high wing.
 ctx.save();ctx.translate(19,-94);
 const b=tilt*.17;ctx.rotate(-b);
 line('#312819',4,[-10,1],[-2,0]);line('#312819',4,[8,1],[16,0]);
 line('#253b52',5,[-8,-1],[-11,-10],[-2,-18]);line('#2d4356',5,[11,-1],[8,-11],[-2,-18]);
 line('#f3b14f',9,[-2,-18],[-3,-32]);
 line('#f1c990',3.3,[-4,-30],[-12,-25],[-26,-27+tilt*5]);line('#f1c990',3.3,[0,-31],[10,-26],[22,-32-tilt*5]);
 circle(-3,-38,5.2,'#f1cb8e');line('#223845',2.4,[-7,-41],[-3,-44],[2,-40]);ctx.restore();
}
function railSparks(now,x,y,roll){
 // Emit from rail contact; amber trails sweep aft and fall with gravity.
 const rate=10+Math.round(power*7)+Math.round(Math.abs(lean)*10), flare=.65+power*.65;
 for(let i=0;i<rate;i++){
  const seed=Math.sin(i*67.7+2)*43758.55, n=seed-Math.floor(seed);
  const age=(now/(250+190*n)+n+i*.087)%1;
  const dx=(n-.5)*(36+Math.abs(lean)*80)+roll*24;
  const vx=x+dx*age,vy=y+(12+power*32)*age+34*age*age;
  ctx.globalAlpha=(1-age)*.85;
  line(i%3===0?'#fff5bd':i%3===1?'#ffc253':'#ed712e',Math.max(.6,(1-age)*2.5*flare),
   [vx,vy],[vx-dx*.12,vy-(5+10*age)*flare]);
 }
 ctx.globalAlpha=1;
 if(Math.sin(now*.11)>.28)circle(x,y,2.2+power*1.8,'#ffe4a1');
}

const raceRenderer=(()=>{

'use strict';
const G=ctx;
const W=900,H=400,HY=207,FX=438,HEIGHT=20,NEAR=14,TAU=2*Math.PI;
const R=168,S=405,A=Math.PI*R,ROAD=29;
const mod=(v,n)=>(v%n+n)%n;
// Hand-traced centerline from the PS1 course overview. Coordinates are design units.
const center=[
 [[137,31],[113,31],[90,30.5],[70,31],0],
 [[70,31],[49,31.2],[34.5,51],[36.7,68.5],1],
 [[36.7,68.5],[38.2,81],[47,102],[53.5,117],1],
 [[53.5,117],[57.5,129],[67,136.5],[76.8,126.5],2],
 [[76.8,126.5],[86.1,117.1],[96.5,104],[101.5,95.5],2],
 [[101.5,95.5],[108.6,84],[117.9,92.1],[119.3,102],3],
 [[119.3,102],[120,108.8],[120.5,116.2],[128.5,116.7],4],
 [[128.5,116.7],[138.6,117.3],[145,95],[155,79.8],4],
 [[155,79.8],[165,64.6],[173,62.3],[186.4,61.8],5],
 [[186.4,61.8],[198.7,61.3],[205.5,56],[202.9,44.2],6],
 [[202.9,44.2],[201.3,35.1],[191.7,30.5],[183.5,30.8],6],
 [[183.5,30.8],[169,31.2],[153,31],[137,31],0]
];
function bez(seg,t){
 const [p,q,r,s,phase]=seg, u=1-t;
 const v=p.map((x,k)=>x*u*u*u+3*q[k]*u*u*t+3*r[k]*u*t*t+s[k]*t*t*t);
 const d=p.map((x,k)=>3*(q[k]-x)*u*u+6*(r[k]-q[k])*u*t+3*(s[k]-r[k])*t*t);
 return {x:v[0],z:-v[1],a:Math.atan2(-d[0],-d[1]),phase};
}
const lookup=[];let total=0,prev=null;
for(let i=0;i<center.length;i++)for(let j=0;j<=72;j++){
 const t=j/72,p=bez(center[i],t);
 if(prev)total+=Math.hypot(p.x-prev.x,p.z-prev.z);
 lookup.push({s:total,t,i});prev=p;
}
const scale=3100/total, LOOP=3100;
function track(d){
 const s=mod(d,LOOP)/scale;let l=0,r=lookup.length-1;
 while(l+1<r){const m=(l+r)>>1;if(lookup[m].s<=s)l=m;else r=m;}
 const a=lookup[l],b=lookup[r],f=(s-a.s)/Math.max(1e-9,b.s-a.s);
 const p=bez(center[a.i],a.i===b.i?(a.t+(b.t-a.t)*f):a.t);
 return {...p,x:(p.x-119)*scale,z:(p.z+79)*scale};
}
function sideAt(p,n){return {x:p.x+n*Math.cos(p.a),z:p.z+n*Math.sin(p.a)};}
function camera(p){
 const fX=-Math.sin(p.a), fZ=Math.cos(p.a), rX=Math.cos(p.a), rZ=Math.sin(p.a);
 return {x:p.x-60*fX,z:p.z-60*fZ,fX,fZ,rX,rZ,a:p.a};
}
function view(p,c){const dx=p.x-c.x,dz=p.z-c.z;return {x:dx*c.rX+dz*c.rZ,z:dx*c.fX+dz*c.fZ};}
function screen(p){return [W/2+FX*p.x/p.z,HY+FX*HEIGHT/p.z];}
function clipNear(ps){
 const out=[];
 for(let i=0;i<ps.length;i++){
  const a=ps[i],b=ps[(i+1)%ps.length],inside=a.z>=NEAR,other=b.z>=NEAR;
  if(inside)out.push(a);
  if(inside!==other){const f=(NEAR-a.z)/(b.z-a.z);out.push({x:a.x+(b.x-a.x)*f,z:NEAR});}
 }
 return out;
}
function poly(ps,color){if(ps.length<3)return;G.beginPath();G.moveTo(...ps[0]);for(let i=1;i<ps.length;i++)G.lineTo(...ps[i]);G.closePath();G.fillStyle=color;G.fill();}
function band(p,q,l,r,c,color){
 const ps=clipNear([sideAt(p,l),sideAt(p,r),sideAt(q,r),sideAt(q,l)].map(v=>view(v,c)));
 poly(ps.map(screen),color);
}
// Periodic by construction: the whole skyline returns after one revolution.
function peak(a,layer){
 const s=layer?1.8:.4;
 return 37+14*Math.sin(3*a+s)+10*Math.cos(5*a-s)+8*Math.abs(Math.sin(9*a+s))+5*Math.sin(13*a+s);
}
function skyline(heading){
 const sky=G.createLinearGradient(0,0,0,HY);sky.addColorStop(0,'#398dbe');sky.addColorStop(1,'#b0d7de');
 G.fillStyle=sky;G.fillRect(0,0,W,H);
 for(let layer=0;layer<2;layer++){
  const pts=[[0,HY+1]];
  for(let x=0;x<=W;x+=5){
   const az=heading-Math.atan2(x-W/2,FX);
   pts.push([x,HY-peak(az,layer)*(layer?.7:1.25)-(layer?0:12)]);
  }
  pts.push([W,HY+1]);poly(pts,layer?'#657f79':'#82a2aa');
 }
 const grass=G.createLinearGradient(0,HY,0,H);grass.addColorStop(0,'#788e70');grass.addColorStop(1,'#6c764c');
 G.fillStyle=grass;G.fillRect(0,HY,W,H-HY);
}
const art=[{"crop":[148,128,479,791],"src":"./assets/verge-01.png"},{"crop":[160,168,459,707],"src":"./assets/verge-02.png"},{"crop":[19,18,294,324],"src":"./assets/verge-03.png"},{"crop":[18,19,344,422],"src":"./assets/verge-04.png"},{"crop":[16,18,296,324],"src":"./assets/verge-05.png"},{"crop":[127,178,517,659],"src":"./assets/verge-06.png"},{"crop":[102,149,565,767],"src":"./assets/verge-07.png"},{"crop":[124,132,727,746],"src":"./assets/verge-08.png"},{"crop":[145,147,721,702],"src":"./assets/verge-09.png"},{"crop":[250,135,560,299],"src":"./assets/verge-10.png"},{"crop":[329,178,1032,552],"src":"./assets/verge-11.png"},{"crop":[236,122,586,331],"src":"./assets/verge-12.png"},{"crop":[264,126,517,282],"src":"./assets/verge-13.png"},{"crop":[255,123,523,336],"src":"./assets/verge-14.png"}];
const trees=art.map(a=>{const im=new Image();im.src=a.src;return im});
const NT=108, grove=[], roadSample=Array.from({length:520},(_,i)=>track(i/520*LOOP));
function roomForTree(p){return roadSample.every(q=>(p.x-q.x)**2+(p.z-q.z)**2>(ROAD+13)**2);}
function plant(d,n,kind,h){
 const p=sideAt(track(d),n);if(roomForTree(p))grove.push({p,kind,h});
}
for(let i=0;i<NT;i++)for(let side of [-1,1]){
 const d=i*LOOP/NT+(side===1?10:0)+(i%4)*1.8;
 const group=Math.floor(d/164)%5;
 if(i%19<3 || (group===3&&side===1&&i%3!==0))continue;
 const kind=group===0||group===4?0:[2,3,4][Math.floor((i+(side>0?1:0))/3)%3];
 plant(d,side*(ROAD+23+(i%3)*6),kind,39+(i*13%23));
 if(i%4!==1)plant(d+5,side*(ROAD+47+(i%5)*5),i%3?0:[2,4,3][Math.floor(i/3)%3],42+(i*17%25));
}
const sBend=lookup.find(v=>center[v.i][4]===3).s*scale;
plant(sBend+8,ROAD+24,1,51);
plant(sBend+51,-ROAD-27,1,49);
plant(sBend+93,ROAD+27,5,42);
plant(sBend+148,-ROAD-31,6,49);
plant(sBend+183,-ROAD-39,5,38);
plant(sBend+216,ROAD+29,6,43);
// Short verge clusters with breaks between them, not continuous picket fences.
for(let i=0;i<36;i++){
 const d=i*LOOP/36+19, side=i%3===0?-1:1;
 const offsets=i%3===0?[0,7,17,29]:[0,8,18];
 for(let j=0;j<offsets.length;j++){
  const q=offsets[j];
  plant(d+q,side*(ROAD+14+(i*7+j*11)%13),7+(i+j)%2,5+(i*3+j*5)%8);
  if(j===1&&i%4!==0)plant(d+q+4,-side*(ROAD+17+(i*11)%16),7+(i+1)%2,7+i%6);
 }
 const bush=9+i%5;
 if(i%5!==4)plant(d+35,-side*(ROAD+18+i%19),bush,10+i%8);
 if(i%4===1)plant(d+49,side*(ROAD+23+i%7),9+(i+1)%5,12+i%7);
}
function roadAt(c,di){
 const strips=[], n=431, ds=LOOP/n, i0=Math.floor(di/ds);
 for(let k=-7;k<115;k++){
  const i=i0+k,p=track(i*ds),q=track((i+1)*ds);
  const u=view(p,c).z,v=view(q,c).z;
  if(Math.max(u,v)<NEAR-ROAD||Math.min(u,v)>800)continue;
  strips.push({p,q,i,z:(u+v)*.5});
 }
 strips.sort((a,b)=>b.z-a.z);
 for(const {p,q,i} of strips){
  const j=mod(i,n);
  band(p,q,-ROAD-5,ROAD+5,c,j%3===1?'#9b9a78':'#aaa489');
  band(p,q,-ROAD,ROAD,c,j%2?'#4a5157':'#484f55');
  band(p,q,-ROAD+1,-ROAD+1.5,c,'#ded9c1');
  band(p,q,ROAD-1.5,ROAD-1,c,'#ded9c1');
  if(j%3===0)band(p,q,-.27,.27,c,'#b7b5a2');
 }
}
function drawTrees(c){
 const seen=[];
 for(const t of grove){
  const p=view(t.p,c);
  if(p.z<NEAR||p.z>800)continue;
  const [x,y]=screen(p), h=t.h*FX/p.z, im=trees[t.kind], w=h*art[t.kind].crop[2]/art[t.kind].crop[3];
  if(x+w/2<0||x-w/2>W||y-h>H)continue;
  seen.push({x,y,h,w,im,z:p.z,crop:art[t.kind].crop});
 }
 seen.sort((a,b)=>b.z-a.z);
 for(const {x,y,h,w,im,z,crop} of seen){
  G.save();
  G.globalAlpha=Math.max(.22,Math.min(1,1.3-z/800));
  G.fillStyle='#172a223b';G.beginPath();G.ellipse(x+w*.15,y,w*.45,h*.055,0,0,TAU);G.fill();
  if(im.complete&&im.naturalWidth)G.drawImage(im,...crop,x-w/2,y-h,w,h);
  else poly([[x,y-h],[x-w*.44,y-h*.11],[x+w*.44,y-h*.11]],'#436a48');
  G.restore();
 }
}
function map(p){
 const cx=835,cy=85,sc=.064;
 G.fillStyle='#1a2b23e8';G.fillRect(795,38,80,94);
 G.strokeStyle='#acbfa0';G.lineWidth=2;G.beginPath();
 for(let i=0;i<=96;i++){const q=track(i/96*LOOP),x=cx+q.x*sc,y=cy-q.z*sc;i?G.lineTo(x,y):G.moveTo(x,y);}
 G.closePath();G.stroke();
 G.fillStyle='#ffe78e';G.beginPath();G.arc(cx+p.x*sc,cy-p.z*sc,3.6,0,TAU);G.fill();
}


const hero=new Image();hero.src='./assets/rider.png';
const ELEV=5.1;
const short=a=>mod(a+Math.PI,TAU)-Math.PI;
const curve=d=>short(track(d+23).a-track(d-23).a);
const railLateral=d=>-clamp(curve(d)*22,-6,6);
function railAt(d,c,elev){
 const point=view(sideAt(track(d),railLateral(d)),c);
 return point.z>=NEAR?[W/2+FX*point.x/point.z,HY+FX*(HEIGHT-elev)/point.z,FX/point.z]:null;
}
function drawRail(d,c){
 const seg=LOOP/380,k=Math.floor(d/seg),points=[];
 for(let j=k+96;j>=k-12;j--){
  const s=j*seg, top=railAt(s,c,ELEV), base=railAt(s,c,0);
  if(top&&base){if(j%4===0){const z=top[2];shadow(base[0]+1.6*z,base[1],Math.max(.7,1.2*z),Math.max(.35,.45*z),.28);line('#27343b',Math.max(.8,.48*z),top.slice(0,2),base.slice(0,2));}}
  points.push(top);
 }
 for(let i=1;i<points.length;i++)if(points[i-1]&&points[i]){
  const [a,b]=[points[i-1],points[i]],z=(a[2]+b[2])/2;
  line('#24373e',Math.max(.55,1.03*z),a.slice(0,2),b.slice(0,2));
  line('#9cdcd6',Math.max(.36,.42*z),a.slice(0,2),b.slice(0,2));
 }
}
const airport=[];
for(const [fraction,offset,kind] of [[.09,69,'tower'],[.13,-68,'hangar'],[.157,-76,'hangar'],[.31,91,'tower'],[.53,-78,'hangar'],[.69,82,'tower'],[.86,-73,'hangar']]){
 const p=sideAt(track(fraction*LOOP),offset);if(roomForTree(p))airport.push({p,kind});
}
for(let j=0;j<92;j++){
 const d=j/92*LOOP;
 for(const n of [-1,1])airport.push({p:sideAt(track(d),n*(ROAD+7)),kind:j%9===1&&n===1?'sign':'light'});
}
function airportArt(kind,x,y,s){
 G.save();G.translate(x,y);G.scale(s,s);
 const r=(a,b,w,h,col)=>{G.fillStyle=col;G.fillRect(a,b,w,h)};
 if(kind==='tower'){
  r(-3,-23,6,23,'#c7b391');r(.7,-23,2.3,23,'#a29178');
  poly([[-6,-24],[-8,-29],[8,-29],[6,-24]],'#5e7c80');r(-8.5,-30.2,17,1.3,'#d8b27a');r(2,-34,.65,4,'#343a39');
 } else if(kind==='hangar'){
  poly([[-14,0],[-14,-8],[0,-14],[14,-8],[14,0]],'#c9b795');
  poly([[-15,-8],[0,-14],[15,-8],[11,-7],[-12,-7]],'#738181');
  r(-9,-7.4,18,7.4,'#526566');r(-9,-2.5,18,.35,'#9c9d88');
 } else if(kind==='sign'){
  r(-.85,-4.9,.5,4.9,'#3b4540');r(1.6,-4.9,.5,4.9,'#3b4540');
  r(-2.6,-5.4,5.7,2.55,'#34352d');r(-2.3,-5.05,5.1,1.93,'#ebc062');r(-1.38,-4.23,3.1,.37,'#3d3623');
 } else {
  r(-.28,-1.3,.56,1.3,'#323b36');r(-.49,-1.77,.98,.75,'#8de2f1');
 }
 G.restore();
}
function drawProps(c){
 const seen=[];
 for(const t of grove){
  const p=view(t.p,c);if(p.z<NEAR||p.z>800)continue;
  const [x,y]=screen(p),h=t.h*FX/p.z,im=trees[t.kind],crop=art[t.kind].crop,w=h*crop[2]/crop[3];
  if(x+w/2<0||x-w/2>W||y-h>H)continue;
  seen.push({x,y,h,w,im,crop,z:p.z});
 }
 for(const a of airport){
  const p=view(a.p,c);if(p.z<NEAR||p.z>780)continue;
  const [x,y]=screen(p),s=FX/p.z, big=a.kind==='tower'||a.kind==='hangar',r=(big?16:3)*s;
  if(x+r<0||x-r>W||y-(big?35:6)*s>H)continue;
  seen.push({x,y,s,z:p.z,kind:a.kind});
 }
 seen.sort((a,b)=>b.z-a.z);
 for(const o of seen){
  const {x,y,z}=o;
  G.save();G.globalAlpha=clamp(1.3-z/800,.24,1);
  if(o.kind){if(o.kind==='tower'||o.kind==='hangar')shadow(x+2*o.s,y,8*o.s,1.2*o.s,.19);airportArt(o.kind,x,y,o.s);}
  else if(o.im.complete&&o.im.naturalWidth){
   shadow(x+o.w*.15,y,o.w*.45,Math.max(.6,o.h*.046),.20);
   G.drawImage(o.im,...o.crop,x-o.w/2,y-o.h,o.w,o.h);
  }
  G.restore();
 }
}
function show(now,d){
 const p=track(d),c=camera(p),running=phase==='running';
 skyline(c.a);roadAt(c,d);drawRail(d,c);drawProps(c);map(p);
 tilt+=(lean-tilt)*(running?.21:.12);
 const [px,y]=railAt(d,c,ELEV),[sx,sy]=railAt(d,c,0);
 const roll=tilt*.56-clamp(curve(d)*.24,-.12,.12);
 shadow(sx+6,sy+3,57,8,.30);
 G.save();G.translate(px,y);
 if(phase==='bailed'&&Math.abs(lean)>.95)G.translate(tilt*91,47);
 G.rotate(roll);
 if(running&&power>.025){
  const length=9+48*power+3*Math.sin(now*.071);
  for(const x of [-37,37]){
   fill('#569ee388',[x-8,-13],[x+8,-13],[x+3,length*.82],[x-3,length]);
   fill('#f6a754',[x-3,-10],[x+3,-10],[x+1,length*.53],[x-1,length*.67]);
  }
 }
 if(hero.complete&&hero.naturalWidth){
  const w=323,h=w*373/896;
  G.drawImage(hero,64,129,896,373,-w/2,-h*.714,w,h);
 }else{G.scale(.83,.83);aircraftArt(now,running);}
 G.restore();
 if(running)railSparks(now,px,y+1,roll);
 const label=['FRONT STRAIGHT','T1 FAST LEFT','T2 TIGHT LEFT','T3 S ENTRY','T4 S EXIT','T5 SWEEP','T6 FINAL BEND'][p.phase];
 G.textAlign='right';G.font='700 10px monospace';G.fillStyle='#e3f4d6';G.fillText('LAP '+(1+Math.floor(d/LOOP))+' / '+label,875,147);G.textAlign='start';
}
return {show,force:d=>-clamp(curve(d)*.16,-.055,.055), railAt, railLateral, track, camera, length:LOOP, airportCount:airport.length};

})();
function draw(now){
 if(RACE_CIRCUIT){raceRenderer.show(now,speed);return;}
 const w=900,h=400,ref=routeAt(speed+112),heading=ref.h;
 view={...ref,cos:Math.cos(heading),sin:Math.sin(heading)};
 const g=ctx.createLinearGradient(0,0,0,h);
 g.addColorStop(0,'#243650');g.addColorStop(.36,'#e89976');g.addColorStop(.75,'#444251');g.addColorStop(1,'#212d36');
 ctx.fillStyle=g;ctx.fillRect(0,0,w,h);
 const drift=(weight,scale,wrap)=>mod(speed*weight*scale+heading*weight*18,wrap);
 const sun=mod(659-heading*76,1200);
 circle(sun,101,43,'#ffdb9a');
 for(let i=-1;i<5;i++){
  const x=i*290+95-drift(layers.clouds,.008,290),y=56+mod(i,3)*23;
  fill('#d4a29490',[x-42,y+4],[x-19,y-4],[x+9,y-5],[x+20,y-12],[x+53,y-8],[x+75,y+3],[x+46,y+7]);
 }
 const ridge=drift(layers.horizon,.02,456);
 for(let i=-1;i<4;i++){
  const x=i*456-ridge;
  fill('#695870',[x-1,154],[x+43,134],[x+101,110],[x+140,125],[x+200,141],[x+277,115],[x+326,144],[x+381,125],[x+458,154],[x+458,163],[x-1,163]);
 }
 fill('#394b46',[0,151],[900,151],[900,400],[0,400]);
 const samples=[];
 for(let z=4100;z>=-186;z-=z>550?55:12)samples.push(routeAt(speed+112+z));
 strip(samples,-338,338,'#293440');
 strip(samples,-306,306,'#414654');
 strip(samples,-301,-296,'#e6cda5');strip(samples,296,301,'#e6cda5');
 const nearS=speed+112-175;
 for(let cell=Math.floor((speed+4250)/166);cell*166>=nearS;cell--){
  const s=cell*166;
  if(s<0)continue;
  const a=world(s,-6),b=world(s,6),c=world(s+61,6),d=world(s+61,-6);
  if(a&&b&&c&&d)fill('#ddcbaa',a.slice(0,2),b.slice(0,2),c.slice(0,2),d.slice(0,2));
  if(cell%3===0){
   for(const side of [-1,1]){
    const p=[world(s,side*311),world(s,side*328),world(s+35,side*328),world(s+35,side*311)];
    if(p.every(Boolean))fill('#947a66',...p.map(v=>v.slice(0,2)));
   }
  }
 }
 // Anchor props on the route ground plane so they grow and pass outward.
 for(let i=Math.floor((speed+4500)/800);i>=0&&i*800>=nearS;i--){
  const s=i*800;
  const side=i%4===1?1:-1,off=side*(560+(i%3)*100);
  const q=world(s,off),tip=world(s,off,i%4===1?174:89);
  if(!q||!tip||q[0]<-200||q[0]>1100)continue;
  const [x,y,k]=q,alt=tip[1],sway=(drift(layers.landmark,.009,1)-.5)*k;
  shadow(x+20*k,y+3*k,60*k,9*k);
  if(i%4===1){
   line('#26333e',Math.max(.8,4*k),[x-16*k,y],[x-11*k,alt+18*k]);
   line('#26333e',Math.max(.8,4*k),[x+16*k,y],[x+11*k,alt+18*k]);
   fill('#e6c18d',[x-26*k,alt],[x+26*k,alt],[x+20*k,alt+29*k],[x-19*k,alt+29*k]);
   line('#a43f3d',Math.max(1,6*k),[x-23*k,alt+8*k],[x+24*k,alt+8*k]);
   circle(x,alt-3*k,Math.max(.8,3*k),'#ffb57e');
  }else{
   fill('#bda98d',[x-58*k,y],[x+56*k,y],[x+56*k,alt+28*k],[x+sway,alt],[x-58*k,alt+28*k]);
   fill('#46525c',[x-39*k,y],[x+39*k,y],[x+39*k,alt+38*k],[x-39*k,alt+38*k]);
   line('#e8c69d',Math.max(1,2*k),[x-59*k,alt+28*k],[x+sway,alt],[x+56*k,alt+28*k]);
  }
 }
 for(let i=Math.floor((speed+3000)/143);i>=0&&i*143>=nearS;i--){
  for(const side of [-1,1]){
   const at=i*143,q=world(at,side*359);
   if(!q||q[0]<-75||q[0]>975)continue;
   const [x,y,k]=q;
   const pulse=.8+.2*Math.sin(drift(layers.verge,.007,Math.PI*2)+i*.71);
   shadow(x+3*k,y,Math.max(1,7*k),Math.max(.55,2*k));
   line('#1c3038',Math.max(1,2*k),[x,y],[x,y-8*k]);circle(x,y-9*k,Math.max(.9,2.8*k*pulse),'#91dee0');
   if(i%5===1){
    const a=world(at,side*437,21),b=world(at,side*437);
    if(a&&b){
     shadow(b[0]+5*k,b[1],12*k,2*k);line('#212b37',Math.max(1,2*k),a.slice(0,2),b.slice(0,2));
     const [u,v,j]=a;ctx.fillStyle='#dcb276';ctx.fillRect(u-11*j,v-6*j,22*j,12*j);
     if(j>.4){ctx.fillStyle='#302a36';ctx.font='700 '+Math.max(5,9*j)+'px monospace';ctx.textAlign='center';ctx.fillText('A'+mod(i,9),u,v+3*j);ctx.textAlign='start';}
    }
   }
  }
 }
 // A sparse near-edge layer adds speed without covering the instruments.
 const rush=drift(layers.near,.026,132);
 if(phase==='running'&&power>.27){
  for(let i=0;i<7;i++)for(const side of [-1,1]){
   const t=mod(i*23+rush,132)/132,x=450+side*(184+275*t),y=226+174*t;
   ctx.globalAlpha=power*t*.20;line('#f7d7a4',1+t,[x,y],[x-side*(7+20*t),y-12*t]);
  }
  ctx.globalAlpha=1;
 }
 if(phase==='running'&&towerOn&&taxi){
  const imminent=1-clamp((taxi.turnAt-time)/3,0,1),glow=ctx.createLinearGradient(0,147,0,400);
  glow.addColorStop(0,'rgba(255,225,91,.05)');glow.addColorStop(.57,'rgba(255,207,50,'+(.17+imminent*.10)+')');
  glow.addColorStop(1,'rgba(255,218,68,'+(.30+imminent*.11)+')');
  ctx.fillStyle=glow;ctx.fillRect(0,147,w,h-147);
  junctionHint();
 }
 const path=[];
 for(let z=3000;z>-176;z-=z>600?43:13){
  const s=speed+112+z;
  path.push({top:world(s,railOffset(s),11),bottom:world(s,railOffset(s))});
 }
 for(let i=1;i<path.length;i++){
  const a=path[i-1],b=path[i];
  if(!a.top||!b.top||!a.bottom||!b.bottom)continue;
  const k=b.top[2];
  if(i%5===0&&b.top[3]<1350){
   shadow(b.bottom[0]+4*k,b.bottom[1],Math.max(.8,9*k),Math.max(.4,2.8*k));
   line('#22333a',2*k,b.top.slice(0,2),b.bottom.slice(0,2));
  }
 }
 for(const [color,width] of [['#173138',5.5],['#7bdbd7',2.1]]){
  for(let i=1;i<path.length;i++){
   const a=path[i-1].top,b=path[i].top;
   if(a&&b)line(color,Math.max(.35,width*(a[2]+b[2])*.5),a.slice(0,2),b.slice(0,2));
  }
 }
 const running=phase==='running';tilt+=(lean-tilt)*(running?.21:.12);
 const off=railOffset(speed+112),[px,contactY,pp]=project(ref,off,11),[sx,sy]=project(ref,off);
 shadow(sx+13,sy+5,54,8,.26);
 const roll=tilt*.56;
 ctx.save();ctx.translate(px,contactY);
 if(phase==='bailed'&&Math.abs(lean)>.95)ctx.translate(tilt*91,47);
 ctx.rotate(roll);ctx.scale(.83,.83);
 if(running)line('#c2d8c4',3,[-22,-1],[0,0],[22,-1]);
 aircraftArt(now,running);ctx.restore();
 if(running)railSparks(now,px,contactY+1,roll);
}
function frame(now){
 if(!$('titleScreen').hidden){last=0;requestAnimationFrame(frame);return}
 const dt=last?Math.min(.05,(now-last)/1000):0;last=now;devices=readDevices();snapshot=axesFrom(devices);if(!$('setup').open)step(dt);else refreshInventory();draw(now);
 $('score').textContent=String(Math.floor(score)).padStart(5,'0')+' PTS';$('best').textContent='BEST '+String(best).padStart(5,'0');$('power').textContent='THRUST '+Math.round(power*100)+'%';$('thrustBar').style.width=Math.round(power*100)+'%';
 if(TAXI_ENABLED&&towerOn&&now-refresh>125)readTaxiAxis();
 const display=phase==='ready'?0:lean;$('needle').style.left=(50+display*49)+'%';$('balance').setAttribute('aria-valuenow',String(Math.round(display*100)));
 if(now-refresh>125){refresh=now;if($('setup').open)showBindings();if(TAXI_ENABLED&&towerOn){readTaxiAxis();$('taxiOverlay').classList.toggle('idle',!taxi&&time<12)}}
 requestAnimationFrame(frame);
}
function showSetup(){keys.clear();window.speechSynthesis?.cancel();if(!$('setup').open)$('setup').showModal();devices=readDevices();snapshot=axesFrom(devices);showBindings();refreshInventory()}
$('openSetup').onclick=showSetup;
$('closeSetup').onclick=()=>$('setup').close();
$('setup').addEventListener('close',()=>{if(calibration)finishCalibration('Unfinished assignment cancelled.');keys.clear();last=0;$('openSetup').focus({preventScroll:true})});
$('flipTaxi').checked=taxiFlipped;
if(!TAXI_ENABLED){$('taxiOverlay').hidden=true;$('taxiAxis').hidden=true;$('flipTaxi').closest('label').hidden=true;}
showBindings();resetTower();
$('playNow').onclick=()=>{
 $('titleScreen').hidden=true;$('arcadeGame').hidden=false;
 window.scrollTo(0,0);$('start').focus({preventScroll:true});
};
$('backTitle').onclick=()=>{
 if(phase==='running')stop('Run ended.');
 $('arcadeGame').hidden=true;$('titleScreen').hidden=false;
 window.scrollTo(0,0);$('playNow').focus({preventScroll:true});
};

requestAnimationFrame(frame);
