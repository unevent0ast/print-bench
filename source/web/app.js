import * as V from './viewer.js';
import {templates} from './templates.js';
import * as R3 from './printer3d.js';
import {timeline,layerAt,Follow} from './timeline.js';
import {wordmark} from './idle.js';
const $=s=>document.querySelector(s);
function el(t,a={},...k){const[tag,...c]=t.split('.');const e=document.createElement(tag||'div');if(c.length)e.className=c.join(' ');
  for(const[n,v]of Object.entries(a)){if(v==null||v===false)continue;if(n.startsWith('on'))e.addEventListener(n.slice(2),v);else if(n in e&&n!=='list')e[n]=v;else e.setAttribute(n,v===true?'':v)}
  for(const x of k.flat(9))if(x!=null&&x!==false)e.append(typeof x==='string'?units(x):x);return e}
// A number never gets separated from its unit at the end of a line.
const units=t=>t.replace(/(\d) (?=(?:k?g|mm|cm[²³]?|min|h|%|°C)(?![A-Za-z]))/g,'$1\u00a0');
async function api(path,body,raw){
  const o=body===undefined?{}:{method:'POST',body:raw?body:JSON.stringify(body)};let r;
  try{r=await fetch('/api/'+path,o)}catch{throw Error('workbench stopped running. Close this window and open it again.')}
  const d=await r.json().catch(()=>({error:'Something went wrong.'}));if(!r.ok)throw Error(d.error||'Something went wrong.');return d}
let tt;function toast(m,bad,act){const t=$('#toast');t.replaceChildren(m,act?el('button.quiet',{onclick:()=>{t.className='';act[1]()}},act[0]):'');t.className='show'+(bad?' bad':'');try{if(t.matches(':popover-open'))t.hidePopover();t.showPopover()}catch{}clearTimeout(tt);tt=setTimeout(()=>t.className='',bad||act?10000:4500)}
const fail=e=>toast(e.message,true);
async function work(btn,label,f){const old=[...btn.childNodes];btn.disabled=true;btn.replaceChildren(el('span.spin'),label);try{return await f()}catch(e){fail(e)}finally{btn.disabled=false;btn.replaceChildren(...old)}}

let show=null,desk={spools:[],queue:[],alerts:true},shape=null,D=null,S={},P=null,ver=null,tab='Settings',vals=null,lists=null,edits={},st=null,mode='model',webgl=true,upTo=null,claude=null,draft='',fb=null,conf={},ticks={},names={};
const url=(x='')=>`project/${P.id}/${ver.n}/${x}`;
const sliced=()=>ver.info&&(ver.type==='gcode'||ver.sliced===JSON.stringify([ver.combo,ver.transform]));
const usd=v=>v>0&&v<.01?'<$0.01':'$'+v.toFixed(2);
const material=()=>ver.type==='gcode'?ver.info?.filament||'':vals?.material||ver.info?.filament||'';
const spoolFor=m=>desk.spools.find(s=>s.loaded&&(!m||s.material===m.toUpperCase()));
function perKg(m){const sp=m&&spoolFor(m);if(sp?.full>0)return sp.price/sp.full*1000;const own=S.prices?.[m];if(own!=null)return own;const p=parseFloat(vals?.perKg);return ver.type!=='gcode'&&p>0?p:null}
function cost(){const g=parseFloat(ver.info?.grams),m=material(),k=perKg(m);if(!(g>0)||!m)return null;
  return el('div',{},el('button.cost',{title:`Filament only. ${k==null?'Set':'Change'} the price of ${m}`,onclick:priceDlg},k==null?'Set price':usd(g*k/1000)),'Cost')}
let unit='kg';const KG={g:.001,kg:1,lb:.45359237};
function priceDlg(){if(spoolFor(material()))return spools();const m=material(),k=perKg(m),own=S.prices?.[m]!=null,pr=el('input',{type:'number',min:0,max:2000,step:'any',required:true,value:k??''}),kg=el('input',{type:'number',min:0,step:'any',required:true,value:+(1/KG[unit]).toFixed(2)}),out=el('p.small',{'aria-live':'polite'});
  const rate=()=>pr.value/(kg.value*KG[unit]),show=()=>{const r=rate();out.textContent=pr.value!==''&&kg.value>0&&isFinite(r)?`That's ${usd(r/10)} per 100 g.`:''};pr.oninput=kg.oninput=show;
  const un=el('select',{'aria-label':'Unit',onchange:e=>{const w=kg.value*KG[unit];unit=e.target.value;kg.value=+(w/KG[unit]).toFixed(2);show()}},Object.keys(KG).map(u=>el('option',{value:u,selected:u===unit},u)));show();
  dialog(`${m} price`,el('p.small.muted',{},own?'This is the price you entered.':k!=null?`$${k} per kg comes from your OrcaSlicer filament profile. Enter what you paid for a better number.`:'Enter what you paid for the spool.'),
    el('div.row',{style:'flex-wrap:nowrap'},el('label.f',{style:'flex:1'},'Spool price ($)',pr),el('label.f',{style:'flex:1'},'Weight on the label',kg),el('label.f',{style:'width:74px'},'Unit',un)),out,el('p.small.muted',{},`Used for every ${m} print. The cost covers filament, including brim and supports, but not electricity.`),
    el('div.row',{},el('button.main',{},'Save price'),el('button.quiet',{type:'button',onclick:close},'Cancel')),async()=>{S.prices=await api('price',{material:m,perKg:rate()});close();panel()})}
const icon=k=>{const d={ok:'M3 8.5l3.5 3.5L13 4.5',info:'M8 7v5M8 4v.5',warn:'M8 3v6M8 12v.5',stop:'M4 4l8 8M12 4l-8 8'}[k];const s=document.createElementNS('http://www.w3.org/2000/svg','svg');s.setAttribute('viewBox','0 0 16 16');s.setAttribute('role','img');s.setAttribute('aria-label',{ok:'Passed',info:'Note',warn:'Warning',stop:'Problem'}[k]);const p=document.createElementNS(s.namespaceURI,'path');p.setAttribute('d',d);p.setAttribute('fill','none');p.setAttribute('stroke','currentColor');p.setAttribute('stroke-width','2.4');s.append(p);return s};
const dur=s=>{s=Math.round(s/60);return s>=60?`${Math.floor(s/60)} h ${s%60} min`:`${s} min`};
const nice=(s,v)=>s.bool?(v==='1'?'On':'Off'):s.opts?v.replace(/[_-]/g,' ').replace('(auto)',''):v+(s.unit&&!s.pct?' '+s.unit:'');
const def=c=>S.settings.find(s=>s.kind===c.kind&&s.key===c.key)||{};

R3.onFlip(u=>{const b=$('#flip');if(b)b.textContent=u?'From above':'From below'});
async function boot(){
  webgl=V.start();if(!webgl)$('#view').append(el('p',{style:'color:#fff;padding:80px 20px'},'The 3D preview needs graphics acceleration. Slicing and printing still work.'));
  desk=await api('desk');foot();await refresh();poll();if(!S.hasCode||!S.orcaOK)setup();checkUpdate(true);
}
async function refresh(){S=await api('state');side();if(!P&&!D)welcome()}
function take(p,n){P=p;const i=S.projects.findIndex(x=>x.id===p.id);i>=0?S.projects[i]=p:S.projects.unshift(p);ver=p.versions.find(v=>v.n===(n??ver?.n))||p.versions.at(-1)}
async function open(p,n){leaveShow();take(p,n??p.versions.at(-1).n);D=null;shape=null;edits={};vals=lists=null;fb=null;mat=null;conf={};ticks={};names={};draft='';mode=sliced()?'path':'model';if(tab==='Print'&&!sliced())tab='Settings';side();panel();view();await load()}
async function measure(){shape=null;if(ver.type==='gcode')return;const id=P.id,n=ver.n;try{const x=await api(url('shape'));if(P?.id===id&&ver.n===n){shape=x;if(tab==='Settings'||tab==='Print')panel()}}catch{}}
async function load(){measure();if(ver.type==='gcode')return;const c=ver.combo,id=P.id,n=ver.n;
  try{const[l,v]=await Promise.all([api('profiles?machine='+encodeURIComponent(c.machine)),api('values',c)]);if(P.id!==id||ver.n!==n)return;lists=l;vals=v}catch(e){fail(e);lists=lists||{process:[],filament:[]}}panel()}

const shut=new Map();let near=null;
const hit=p=>!find||(p.name+' '+(p.group||'')).toLowerCase().includes(find.toLowerCase()),inGroup=g=>S.projects.filter(p=>(p.group||'')===g&&hit(p));
const state=v=>v.feedback?v.feedback.rating+(v.feedback.tags?.length?': '+v.feedback.tags.join(', ').toLowerCase():''):desk.active?.project&&v.prints?.some(x=>x.id&&x.id===desk.active.print)?'Printing now':v.prints?.length?'Printed, no notes yet':v.info&&(v.type==='gcode'||v.sliced===JSON.stringify([v.combo,v.transform]))?'Ready to print':v.tags?.length?v.tags.join(', '):v.note||'Not sliced yet';
const thumb=(p,v)=>el('span.thumb',{'aria-hidden':'true'},v&&v.type!=='gcode'&&el('img',{src:`/api/project/${p.id}/${v.n}/thumb.png?${[v.transform.rx,v.transform.ry,v.transform.rz].join()}`,alt:'',loading:'lazy',draggable:false,onerror:e=>e.target.remove()}));
function fileRow(p){const on=P?.id===p.id,v=on?ver:p.versions.at(-1);return el('div.proj',{draggable:true,ondragstart:e=>{e.dataTransfer.setData('text/x-pb',p.id);e.dataTransfer.effectAllowed='move'}},
    el('button.file',{'aria-expanded':String(on),title:p.name,onclick:()=>open(p)},thumb(p,v),el('span.nm',{},el('b',{},p.name.replace(/_/g,' ')),!on&&v&&el('span.small.muted',{},`v${v.n}, ${state(v).toLowerCase()}`))),
    on&&el('ol.stack',{'aria-label':'Versions, newest first'},[...p.versions].reverse().map(v=>el('li',{},el('button',{'aria-current':v.n===ver.n?'true':null,onclick:()=>open(p,v.n)},el('b',{},'v'+v.n),el('span',{},state(v)))))))}
function dropOn(e,g){for(const[n,f]of[['dragover',x=>{if(x.dataTransfer.types.includes('text/x-pb')){x.preventDefault();x.stopPropagation();e.classList.add('over')}}],['dragleave',()=>e.classList.remove('over')],['drop',x=>{const id=x.dataTransfer.getData('text/x-pb');e.classList.remove('over');if(id){x.preventDefault();x.stopPropagation();regroup(id,g)}}]])e.addEventListener(n,f);return e}
let find='';
function side(){document.body.dataset.page=P?'file':D?'design':'home';$('#desk').hidden=!!(P||D);$('#goPrinter').setAttribute('aria-current',String(!P&&!D));foot();bar2();
  const keep=$('#side').scrollTop,loose=inGroup('');
  const folder=g=>{const l=inGroup(g),open=find?true:shut.has(g)?!shut.get(g):P?.group===g;
    return dropOn(el('section.folder',{},el('div.fhead',{},el('button',{'aria-expanded':String(open),onclick:()=>{shut.set(g,open);near=g;side()}},el('i',{'aria-hidden':'true'}),el('span',{},g),el('span.muted',{},String(l.length))),el('button.quiet.dots',{title:'Rename or remove','aria-label':'Options for '+g,onclick:()=>groupDlg(g)},'Edit')),
      open&&el('div.inside',{},l.length?l.map(fileRow):el('p.small.muted',{},'Empty. Drag a file here, or open one.'),el('button.quiet.small',{onclick:()=>{near=g;pick(null)}},'Open a file here'))),g)};
  $('#side').replaceChildren(el('div.two',{},el('button.main',{title:'Ctrl+O',onclick:()=>{near=null;pick(null)}},'Open a file'),el('button',{onclick:()=>newDesign()},'New design')),el('div.shead',{},el('h2',{},'Files'),el('button.quiet.small',{onclick:()=>newGroup()},'New project')),
    (S.projects.length>8||find)&&el('input',{type:'search',value:find,placeholder:'Find a file','aria-label':'Find a file',style:'margin-bottom:8px',oninput:e=>{find=e.target.value;side();const x=$('#side input[type=search]');x.focus();x.setSelectionRange(find.length,find.length)}}),...S.groups.filter(g=>!find||inGroup(g).length||g.toLowerCase().includes(find.toLowerCase())).map(folder),dropOn(el('section.folder.loose',{},S.groups.length>0&&loose.length>0&&el('h3.small.muted',{},'Not in a project'),loose.map(fileRow),S.groups.length>0&&!loose.length&&el('p.small.muted',{},'Drop a file here to take it out of its project.')),''));$('#side').scrollTop=keep}
function regrouped(r){S.groups=r.groups;S.projects=r.projects;if(P){const x=S.projects.find(p=>p.id===P.id);if(x)take(x)}side();panel()}
async function regroup(id,g){try{const p=S.projects.find(x=>x.id===id);if(!p||(p.group||'')===g)return;regrouped(await api(`project/${id}/group`,{group:g}));if(g)shut.set(g,false);side()}catch(e){fail(e)}}
function newGroup(id){const i=el('input',{maxLength:60,required:true,placeholder:'For example: Christmas lights'});dialog('New project',el('p.small.muted',{},'A project holds any number of files, and each file keeps its own versions.'),el('label.f',{},'Name',i),el('div.row',{},el('button.main',{},'Create project'),el('button.quiet',{type:'button',onclick:()=>{close();panel()}},'Cancel')),
  async()=>{const g=i.value.trim().replace(/\s+/g,' ');const r=await api('groups',{action:'create',name:g});shut.set(g,false);regrouped(r);if(id)await regroup(id,g);close()})}
function groupDlg(g){const i=el('input',{value:g,maxLength:60,required:true}),n=inGroup(g).length;dialog('Project options',el('label.f',{},'Name',i),el('div.row',{},el('button.main',{},'Save name'),el('button',{type:'button',onclick:e=>work(e.currentTarget,'Working',async()=>{regrouped(await api('groups',{action:'ungroup',name:g}));shut.delete(g);close();toast(n?`Project removed. Its ${n===1?'file is':n+' files are'} under Not in a project`:'Project removed')})},'Remove project, keep files'),el('button.quiet',{type:'button',onclick:close},'Cancel')),
  async()=>{const to=i.value.trim().replace(/\s+/g,' ');regrouped(await api('groups',{action:'rename',name:g,to}));shut.set(to,shut.get(g)??false);side();close()})}
// ---- The first screen: the printer, what it's doing, and what's waiting ----
function goHome(sure){if((Object.keys(edits).length||D?.dirty)&&!sure)return dialog('Leave without saving?',el('p',{},D?.dirty?'The design you\'re working on hasn\'t been saved.':'You have settings changes that aren\'t saved as a version.'),el('div.row',{},el('button.main',{},'Leave'),el('button.quiet',{type:'button',onclick:close},'Stay here')),async()=>{close();goHome(true)});
  if(!P&&!D)return welcome();seq++;leaveShow();P=ver=D=null;edits={};V.clear();$('#layers').hidden=true;$('#empty').replaceChildren();tools();side();welcome()}
$('#home').onclick=$('#goPrinter').onclick=()=>goHome();
function welcome(){document.body.dataset.page='home';$('#desk').hidden=false;$('#empty').replaceChildren();$('#panel').replaceChildren();deskText();nextUp();homeScene()}
const spoolOn=()=>desk.spools.find(x=>x.loaded&&!x.gone),clockAt=s=>new Date(Date.now()+s*1000).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});
const WORD={ready:'Ready to print',busy:'Busy',heating:'Heating up',pause:'Paused',paused:'Paused',pausing:'Pausing',cancel:'Stopped',cancelled:'Stopped',canceling:'Stopping',completed:'Finished',calibrate_doing:'Leveling the plate',error:'Check the printer'};
const settling=()=>st?.state==='heating'&&st.nozzleTarget>0&&st.nozzle>st.nozzleTarget+5;
const word=()=>settling()?'Getting ready':st?.frozen?'Printer isn\'t starting':warm()?warm()[0]:!st?'Looking for the printer':!st.ok?'Printer not found':WORD[st.state]||(st.state==='printing'?'Printing':st.state[0].toUpperCase()+st.state.slice(1).replace(/_/g,' '));
// What a preheat is really doing. The printer says yes to everything, so this goes by its temperatures.
const cap=t=>t?t[0].toUpperCase()+t.slice(1):'';
const WARM={asking:['Starting to heat','Waiting for the temperature to rise.'],trying:['Starting to heat','Nothing yet, so the app is asking again.'],heating:['Preheating','The nozzle and plate are hot enough to burn. The heat goes off in 20 minutes if no print starts.'],cooling:['Cooling down','Waiting for the temperature to drop.'],stuck:['May still be hot','The temperature isn\'t dropping. Turn the heaters off on the printer\'s own screen.']};
const warm=()=>{const w=st?.ok&&!working()&&st.warming;return w?w.step==='failed'?['Didn\'t heat up','The printer stayed cold every way the app asked, so it may have locked up. Switch it off, wait 10 seconds, and switch it on again. Don\'t send a print until it warms up normally.']:w.step==='heating'&&w.via?[WARM.heating[0],WARM.heating[1]+` It answered ${w.via}.`]:WARM[w.step]:null};
const temp=(now,goal)=>`${Math.round(now)}${goal&&Math.abs(goal-now)>2?' of '+Math.round(goal):''}°C`;
function deskText(){if(P||D)return;const f=followed(),on=working()&&st.file,sp=spoolOn(),big=st?.state==='printing'&&!st.frozen;
  const name=f?`${f.p.name} v${f.v.n}`:on?st.file:'';
  const sub=!st?'':st.frozen?'It has the print but isn\'t heating or moving, so it has probably locked up. Switch it off, wait 10 seconds, and switch it on again. Then send the print again.':warm()?warm()[1]:!st.ok?cap(st.error)+(/[.!?]$/.test(st.error)?'':'.'):on?[name,st.layers>0&&st.layer>0&&`layer ${st.layer} of ${st.layers}`].filter(Boolean).join(', '):st.state==='error'?'Its own screen says what went wrong.':st.state==='completed'?'Let the plate cool before you take the part off.':(lp=>lp?`Last print: ${lp.p.name} v${lp.v.n}, ${{done:'finished',stopped:'stopped',never:'didn\'t start'}[lp.x.outcome]||'ended'}`:'')(lastPrint());
  $('#deskText').replaceChildren(...[el('h1',{},big?Math.round(st.progress*100)+'%':word()),big&&el('p.lead',{},st.left>0?`${cap(dur(st.left))} left, done about ${clockAt(st.left)}`:'Printing'),sub&&el('p'+(st?.ok===false?'.soft':''),{},sub),
    st?.ok&&el('dl.read',{},[['Nozzle',temp(st.nozzle,st.nozzleTarget)],['Plate',temp(st.bed,st.bedTarget)]].map(([k,v])=>el('div',{},el('dt',{},k),el('dd',{},v))),el('div',{},el('dt',{},'Spool'),el('dd',{},sp?[reelIcon(sp),`${sp.name}, ${Math.round(sp.left)} g`]:'Not set')))].filter(Boolean));
  const pa=/^paus/.test(st?.state||''),hot=['asking','trying','heating','stuck'].includes(st?.warming?.step)&&!on,key=[st?.frozen,st?.warming?.step,hot,st?.ok,st?.state,!!on,!!f,!!sp,S.projects?.length>0].join();if(key===deskText.key)return;deskText.key=key;
  const cam=el('select',{'aria-label':'Camera',onchange:e=>{if(show){show.view=e.target.value;R3.home(...shove(),show.view)}}},[['whole','Whole printer'],['close','Close-up'],['follow','Follow nozzle']].map(([v,l])=>el('option',{value:v,selected:v===show?.view},l)));
  $('#deskActs').replaceChildren(...[st&&!st.ok&&el('button.main',{onclick:()=>setup()},'Open Setup'),on&&el(pa?'button.main':'button',{onclick:()=>job(pa?'continue':'pause')},pa?'Resume':'Pause'),on&&el('button',{onclick:stopDlg},'Stop'),f&&webgl&&cam,st?.warming?.step==='failed'&&el('button.main',{onclick:()=>dialog('What the app tried',el('code',{style:'white-space:pre-wrap'},(st.warming?.log||[]).join('\n')),el('p.small.muted',{},'Copy this or take a screenshot of it, so the cause can be worked out.'))},'What it tried'),hot&&el('button.main',{onclick:e=>work(e.currentTarget,'Sending',async()=>{await api('control',{action:'cool'});setTimeout(once,500)})},'Cool down'),st?.ok&&el('button',{onclick:controls},'Light, heat and speed'),st?.ok&&!sp&&el('button',{onclick:()=>spools()},'Set the spool')].filter(Boolean))}
// The few things worth doing next, most pressing first.
function todo(){const out=[],seen=new Set(),add=(p,v,t,d,go)=>{if(p&&seen.has(p.id))return;p&&seen.add(p.id);out.push({p,v,t,d,go})},to=(p,v,t)=>async()=>{await open(p,v.n);tab=t;panel()};
  const busy=working(),a=desk.active&&S.projects.find(x=>x.id===desk.active.project);if(a&&busy)seen.add(a.id);
  const lp=lastPrint();if(lp&&lp.x.outcome!=='never'&&!lp.v.feedback)add(lp.p,lp.v,`How did ${lp.p.name} v${lp.v.n} turn out?`,desk.notice||'Rate it, so the next version can be better',async()=>{if(desk.notice)await dismiss();await to(lp.p,lp.v,'Results')()});
  const q=desk.queue[0],qp=q&&S.projects.find(x=>x.id===q.project),qv=qp?.versions.find(x=>x.n===q.n);if(qv)add(qp,qv,`Next in the queue: ${qp.name} v${qv.n}`,[qv.info?.time,qv.info?.grams&&qv.info.grams+' g'].filter(Boolean).join(', ')||'Not sliced yet',()=>goQueue(q));
  for(const p of S.projects){if(out.length>2)break;const v=p.versions.at(-1);if(!v||v.feedback)continue;if(state(v)==='Ready to print'&&!v.prints?.length)add(p,v,`${p.name} v${v.n} is ready to print`,[v.info.time,v.info.grams&&v.info.grams+' g'].filter(Boolean).join(', '),to(p,v,'Print'));else if(!v.info)add(p,v,`${p.name} v${v.n} needs slicing`,'Pick a material and a goal, then slice',to(p,v,'Settings'))}
  return out.slice(0,3)}
function nextUp(){if(P||D)return;const l=todo(),box=$('#next');if(!S.projects.length){box.replaceChildren(el('h2',{},'Start with a model'),el('p',{},'Drop an STL, 3MF, OBJ, STEP or G-code file anywhere in this window. Or choose New design and describe a part you need.'));return}
  box.replaceChildren(...(l.length?[el('h2',{},'Pick up where you left off'),...l.map(x=>el('button.todo',{onclick:e=>x.go().catch(fail)},thumb(x.p,x.v),el('span',{},el('b',{},x.t.replace(/_/g,' ')),el('span.small',{},x.d))))]:[]))}
const shove=()=>{const w=$('#stage').clientWidth;return w>760?[Math.min(230,w*.19),4]:[0,120]};
let paintHome=null;
// The printer on screen prints the app's name while the real one is free. It stops the moment there's something real to show.
let demoAt=0;const calm=matchMedia('(prefers-reduced-motion:reduce)'),resting=()=>st?.ok&&['ready','cancel','cancelled'].includes(st.state)&&!warm();
const homeLook=sp=>({light:st?.ok?st.light:false,nozzle:st?.nozzle,title:word(),line:sp?`${sp.name}, ${Math.round(sp.left)} g left`:st?.name||'',nozzleText:st?.ok?`${Math.round(st.nozzle)}°C  /  ${Math.round(st.bed)}°C`:'',share:working()?st.progress:null,spool:sp?sp.left/sp.full:.7});
async function homeScene(){if(P||D||!webgl)return;R3.label(st?.name||'workbench');const f=followed(),sp=spoolOn(),key=f?f.p.id+'/'+f.v.n:resting()?'idle '+(sp?.color||''):'';
  if(show?.home&&(show.key===key||!key&&st?.state==='completed'))return;
  if(!key){const was=!!show;leaveShow();const fresh=document.body.dataset.scene!=='home';R3.stand('home');document.body.dataset.scene='home';R3.tone(sp?.color);R3.reel(sp);
    R3.place(0,{active:false,still:true,...homeLook(sp)});if(fresh||was)R3.home(...shove());return}
  if(homeScene.on===key)return;homeScene.on=key;const k=++seq;
  if(!f){try{const tl=await wordmark();if(k!==seq||P||D||!resting())return;const same=document.body.dataset.scene==='home';leaveShow();R3.stand('show');document.body.dataset.scene='home';R3.load(tl,{color:sp?.color});R3.reel(sp);
    show={home:true,demo:true,key,tl,t:calm.matches?tl.total:demoAt,view:'whole',raf:0,was:performance.now()};if(!same)R3.home(...shove());tick(performance.now())}catch{}finally{homeScene.on=''}return}
  try{const r=await fetch(`/api/project/${f.p.id}/${f.v.n}/print.gcode`);if(!r.ok)throw 0;const text=await r.text();if(k!==seq||P||D)return;const tl=timeline(text,secs(f.v.info.time));leaveShow();R3.stand('show');document.body.dataset.scene='home';R3.load(tl,{color:sp?.color});R3.reel(sp);
    show={home:true,key,name:f.p.name,tl,live:true,t:0,play:false,speed:1,spool:sp?sp.left/sp.full:.7,view:'whole',raf:0,was:performance.now(),follow:new Follow(tl),out:el('span')};show.follow.report(st,performance.now());R3.home(...shove());tick(performance.now())}catch{}finally{homeScene.on=''}}
new ResizeObserver(()=>{clearTimeout(paintHome);paintHome=setTimeout(()=>{if(!P&&!D&&webgl&&document.body.dataset.scene==='home'&&(!show||show.view==='whole'))R3.home(...shove())},120)}).observe($('#stage'));

let target=null;
function pick(p){target=p;$('#file').value='';$('#file').click()}
$('#file').onchange=e=>e.target.files[0]&&bring(e.target.files[0],target);
async function bring(f,p){if(/\.printbench$/i.test(f.name))return bringBundle(f);toast('Opening '+f.name);try{const r=await api(`import?name=${encodeURIComponent(f.name)}${p?'&project='+p.id:near?'&group='+encodeURIComponent(near):''}`,f,true);tab='Settings';await open(r);$('#toast').className=''}catch(e){fail(e)}}
const stage=$('#stage');
for(const n of['dragover','dragleave','drop'])addEventListener(n,e=>{e.preventDefault();stage.classList.toggle('drop',n==='dragover');if(n==='drop'&&e.dataTransfer.files[0]){const f=e.dataTransfer.files[0];near=P?.group||null;P&&!/\.printbench$/i.test(f.name)?dropped(f):bring(f,null)}});
function dropped(f){dialog('Where does this file go?',el('p',{},f.name),el('div.row',{},el('button.main',{type:'button',onclick:()=>{close();bring(f,P)}},`New version of ${P.name}`),el('button',{type:'button',onclick:()=>{close();bring(f,null)}},'New file'),el('button.quiet',{type:'button',onclick:close},'Cancel')))}

let lineTypes=true;let seq=0;const plateScene=()=>{document.body.dataset.scene='plate';if(webgl){R3.stand('plate');V.tint(spoolOn()?.color)}};
async function view(){
  const k=++seq;leaveShow();if(mode==='printer'&&webgl){$('#layers').hidden=true;tools();return enterShow(k)}$('#empty').replaceChildren();tools();$('#layers').hidden=true;if(!webgl)return;plateScene();
  if(ver.type==='gcode'&&mode==='model')mode='path';if(mode==='path'&&!ver.info)mode='model';
  try{const r=await fetch('/api/'+url(mode==='path'?'print.gcode':'model.stl'));if(!r.ok)throw Error("The preview couldn't be loaded.");
    if(mode==='path'){const t=await r.text();if(k!==seq)return;V.clear();const tl=timeline(t,secs(ver.info.time)),n=tl.layers.length,s=$('#layer');s.max=n;s.value=n;$('#layers').hidden=false;const set=()=>{$('#layerOut').textContent=`${s.value} of ${n}`;R3.upTo(+s.value)};s.oninput=set;
      const paint=frame=>{R3.preview(tl,{color:spoolOn()?.color,byType:lineTypes,frame});set();$('#kinds').replaceChildren(el('div.sw',{role:'group','aria-label':'Color by'},[['Line type',true],['Filament',false]].map(([l,v])=>el('button',{'aria-pressed':String(lineTypes===v),onclick:()=>{lineTypes=v;paint(false)}},l))),...(lineTypes?R3.kinds().map(x=>el('span.kind',{},el('i',{style:`background:${x.color}`}),x.name)):[]))};paint(true)}
    else{const b=await r.arrayBuffer();if(k!==seq)return;V.showModel(b);tools(V.transform(ver.transform,true))}}catch(e){fail(e)}}
const liveHere=()=>{const f=P&&followed();return!!f&&f.p.id===P.id&&f.v.n===ver.n};
function tools(d){
  const t=$('#tools');if(!P){t.replaceChildren();return}
  const m=(x,l)=>el('button',{'aria-pressed':String(mode===x),onclick:()=>{mode=x;view()}},l);
  const turn=(a,l)=>el('button',{title:`Turn 90° around ${l}`,'aria-label':'Turn '+l,onclick:()=>move({[a]:(ver.transform[a]+90)%360})},l);
  t.replaceChildren(...[el('div.sw',{role:'group','aria-label':'Show'},ver.type!=='gcode'&&m('model','Model'),ver.info&&m('path','Print path'),ver.info&&webgl&&m('printer',liveHere()?'Live':'Simulate')),
    mode==='model'&&!['gcode','3mf'].includes(ver.type)&&[el('div.grp',{},el('span',{},'Turn'),turn('rx','X'),turn('ry','Y'),turn('rz','Z')),el('label.grp',{},'Scale % ',el('input',{type:'number',min:1,max:10000,step:'any',value:ver.transform.scale,onchange:e=>{const v=+e.target.value;v>=1&&v<=10000?move({scale:v}):e.target.value=ver.transform.scale}}))],
    mode==='model'&&d&&el('span.dims',{},d.map(x=>x.toFixed(1)).join(' x ')+' mm'+(ver.transform.copies>1?`, ${ver.transform.copies} copies`:''))].flat().filter(Boolean));
  if(mode!=='printer'&&webgl){const u=el('button',{id:'flip',onclick:()=>R3.flip()},R3.isUnder()?'From above':'From below');t.querySelector('.sw')?.after(el('div.sw',{},u))}
  if(mode!=='model'&&!sliced())t.append(el('span',{},'From the last slice. The settings have changed since.'))}
async function put(c,t){const r=await api(url('setup'),{combo:c,transform:t});return land(r)}
// A printed version stays as it was, so the change may come back as a new version.
function land(r){const n=ver.n,had=P.versions.length;take(r);if(r.versions.length>had){take(r,r.versions.at(-1).n);side();mode='model';fb=null;conf={};toast(`Saved as v${ver.n}, because v${n} was already printed`);return true}return false}
async function move(c){try{const fresh=await put(ver.combo,{...ver.transform,...c});fresh?await view():tools(V.transform(ver.transform));measure();panel()}catch(e){fail(e)}}
async function combo(c){const n={...ver.combo,...c};if(!n.supports)delete n.supports;try{if(c.machine){const l=await api('profiles?machine='+encodeURIComponent(c.machine));for(const k of['process','filament'])if(!l[k].some(p=>p.name===n[k]))n[k]=l[k][0]?.name||''}const fresh=await put(n,ver.transform);await settled(fresh)}catch(e){fail(e);panel()}}
async function settled(fresh){edits={};S.defaults=ver.combo;await load();fresh?view():tools(mode==='model'?V.transform(ver.transform):undefined)}
async function quick(b,q){await work(b,b.textContent,async()=>{const fresh=land(await api(url('quick'),q));await settled(fresh)})}

// The steps a part goes through. A tick means that step is done for this version.
const STEPS=['Design','Settings','Print','Results'],did={Design:()=>!!ver.design,Settings:()=>!!sliced(),Print:()=>ver.prints?.some(x=>x.started),Results:()=>!!ver.feedback};
// A spool seen from the side: two flanges with filament between them, in its own color, thinner as it runs down.
function reelIcon(sp){const n='http://www.w3.org/2000/svg',s=document.createElementNS(n,'svg'),add=(t,a)=>{const e=document.createElementNS(n,t);for(const k in a)e.setAttribute(k,a[k]);s.append(e)};
  const f=Math.max(.12,Math.min(1,sp.left/sp.full||0)),h=7+11*f,y=12-h/2;s.setAttribute('viewBox','0 0 24 24');s.setAttribute('class','reel');s.setAttribute('aria-hidden','true');
  add('rect',{x:5,y:9.5,width:14,height:5,class:'hub'});add('rect',{x:5.6,y,width:12.8,height:h,rx:1,fill:sp.color,class:'wound'});for(const x of[8.8,12,15.2])add('path',{d:`M${x} ${y+.6}V${y+h-.6}`,class:'turn'});
  add('rect',{x:2,y:1.5,width:3.8,height:21,rx:1.4,class:'side'});add('rect',{x:18.2,y:1.5,width:3.8,height:21,rx:1.4,class:'side'});return s}
const tick_=()=>{const n='http://www.w3.org/2000/svg',s=document.createElementNS(n,'svg'),p=document.createElementNS(n,'path');s.setAttribute('viewBox','0 0 16 16');s.setAttribute('aria-hidden','true');p.setAttribute('d','M3 8.5l3.5 3.5L13 4.5');s.append(p);return s};
let foot_=null,more={open:false};
function panel(){
  if(!P)return;const keep=$('#panel').scrollTop;foot_=null;const inside={Settings:tSettings,Design:tDesign,Print:tPrint,Results:tResults}[tab]();
  $('#panel').replaceChildren(el('header',{},el('h1',{},P.name.replace(/_/g,' '),el('span.ver',{},'v'+ver.n)),
    el('details.about',{open:more.open,ontoggle:e=>more.open=e.target.open},el('summary',{},'Project, name and history'),el('div',{},el('label.where',{},el('span.small.muted',{},'Project'),el('select',{onchange:e=>e.target.value==='+'?newGroup(P.id):regroup(P.id,e.target.value)},el('option',{value:''},'None'),S.groups.map(g=>el('option',{value:g,selected:g===P.group},g)),el('option',{value:'+'},'New project'))),
      el('p.muted.small',{},`Version ${ver.n}, ${ver.created}. ${ver.source}`),ver.tags?.length&&el('div.chips',{},ver.tags.map(t=>el('span',{},t))),ver.note&&el('p.small',{},ver.note),ver.design&&el('p.small.muted',{},'Designed here'),
      ver.changes?.length&&el('ul.small',{},ver.changes.map(c=>el('li',{},`${c.label}: ${nice(def(c),c.from||'default')} to ${nice(def(c),c.value)}`))),el('div.row',{},el('button',{onclick:rename},'Rename'),el('button',{onclick:delDlg},'Delete'))))),
    el('div.tabs',{role:'tablist'},STEPS.map(t=>el('button',{role:'tab','aria-selected':String(t===tab),onclick:()=>{const was=tab;tab=t;if(t==='Design'&&mode==='printer'){mode='model';view()}else if(was==='Design'&&D?.stl&&t!=='Design')view();panel();if(t==='Design')showDesign();$('#panel').scrollTop=0}},did[t]()&&tick_(),t))),
    el('div.body',{role:'tabpanel'},inside),foot_||'');$('#panel').scrollTop=keep}
function rename(){const i=el('input',{value:P.name,maxLength:100});dialog('Rename file',i,el('div.row',{},el('button.main',{},'Save name'),el('button.quiet',{type:'button',onclick:close},'Cancel')),async()=>{take(await api(`project/${P.id}/rename`,{name:i.value}));close();side();panel()})}

const sel=(label,k,opts)=>el('label.f',{},label,el('select',{onchange:e=>combo({[k]:e.target.value})},[...(opts.some(o=>o.name===ver.combo[k])||!ver.combo[k]?[]:[{name:ver.combo[k],gone:1,user:1}]),...opts].map(o=>el('option',{value:o.name,selected:o.name===ver.combo[k]},o.name+(o.gone?' (deleted)':k!=='machine'&&!o.user?' (built in)':'')))));
const own={open:false};let mat=null;const GOALS=['Everyday','Strong','Fine','Fast'];
function picks(){const m=mat||(S.materials.includes(vals?.material)?vals.material:'ABS');const now=/^PB [\d.]+mm (\S+) - (\w+)$/.exec(ver.combo.process);
  const same=c=>['machine','process','filament','plate','supports'].every(k=>(c[k]||'')===(ver.combo[k]||''));
  return el('section',{},el('h2',{},'What are you printing with, and for what?'),el('div.seg',{role:'group','aria-label':'Material'},S.materials.map(x=>el('button',{'aria-pressed':String(x===m),onclick:()=>{mat=x;panel()}},x))),
    el('div.goals',{},GOALS.map(g=>el('button',{'aria-pressed':String(now?.[1]===m&&now[2]===g&&vals?.material===m),onclick:e=>quick(e.currentTarget,{material:m,goal:g})},g))),
    S.setups?.length>0&&el('div.tags',{'aria-label':'Your setups'},S.setups.map(x=>el('span.mine',{},el('button',{'aria-pressed':String(same(x.combo)),onclick:e=>quick(e.currentTarget,{setup:x.name})},x.name),el('button',{title:'Remove '+x.name,'aria-label':'Remove '+x.name,onclick:async()=>{try{S.setups=await api('setups',{name:x.name,delete:true});panel()}catch(e){fail(e)}}},'×')))),
    el('p.small.muted.names',{},ver.combo.process,el('br'),ver.combo.filament),el('button.quiet',{style:'justify-self:start;padding-left:0',onclick:keep},'Save this as a setup'))}
function keep(){const i=el('input',{maxLength:40,required:true,placeholder:'For example: Outdoor clips'});dialog('Save this as a setup',el('p.small.muted',{},'It keeps the printer, both profiles, the plate and the supports choice, one click away for every file.'),el('label.f',{},'Name',i),el('div.row',{},el('button.main',{},'Save setup'),el('button.quiet',{type:'button',onclick:close},'Cancel')),async()=>{S.setups=await api('setups',{name:i.value,combo:ver.combo});close();panel()})}
function tSettings(){
  if(ver.type==='gcode')return[el('section',{},el('p',{},'This file is already sliced, so its settings are fixed. To change them, or to print several at once, add the model it came from.'),el('div.row',{},el('button',{onclick:()=>pick(P)},'Add the model as a new version')))];
  if(!lists)return[el('p.muted',{},el('span.spin'),'Reading your OrcaSlicer profiles')];
  const bed=k=>vals?.values['filament.'+k];
  const sup=vals?.values['process.enable_support']==='1';
  foot_=saveBar();return[picks(),el('section',{},el('div.fields',{},
      el('label.f',{},'Plate',el('select',{onchange:e=>combo({plate:e.target.value})},[['smooth','Smooth','hot_plate_temp_initial_layer'],['textured','Textured','textured_plate_temp_initial_layer']].map(([v,l,k])=>el('option',{value:v,selected:v===ver.combo.plate},l+(bed(k)?`, ${bed(k)}°C`:''))))),
      el('label.f',{},'Supports',el('select',{onchange:e=>combo({supports:e.target.value})},[['','Profile'+(ver.combo.supports?'':sup?', on':', off')],['off','Off'],['on','On']].map(([v,l])=>el('option',{value:v,selected:v===(ver.combo.supports||'')},l))))),
      vals?.material==='PETG'&&ver.combo.plate!=='textured'&&el('p.small.muted',{},'PETG can grip a smooth plate hard enough to damage it. Use glue stick, or the textured side.'),plateBox(),
      el('details',{open:own.open,ontoggle:e=>own.open=e.target.open},el('summary',{},'Choose profiles yourself'),el('div',{style:'display:grid;gap:10px;padding-top:6px'},sel('Printer','machine',S.machines||[]),sel('Print profile','process',lists.process),sel('Filament profile','filament',lists.filament))),
      el('button.quiet',{style:'justify-self:start',onclick:()=>pick(P)},'Add a changed model as a new version')),
    askBox(),el('section',{},el('h2',{},'Change settings yourself'),el('p.muted.small',{},'Your changes are saved as new OrcaSlicer profiles and a new version. The profiles you have now stay as they are.'),groups())]}
function copiesBox(){const n=ver.transform.copies||1,set=c=>{const t={...ver.transform};c>1?t.copies=c:delete t.copies;move2(t)};const most=shape?.max||1;
  return[el('label.f',{},'Copies on the plate',el('div.row',{style:'flex-wrap:nowrap'},el('input',{type:'number',min:1,max:400,step:1,value:n,onchange:e=>{const c=Math.round(+e.target.value);c>=1&&c<=400?set(c):e.target.value=n}}),most>1&&el('button',{type:'button',style:'white-space:nowrap',onclick:()=>set(most)},`Fill the plate (${most})`))),
    n>most&&shape&&el('p.small.bad',{},`Only ${most} fit on the plate with this profile's brim.`),
    n>1&&ver.type==='3mf'&&el('p.small.muted',{},'Copies use the shape and the profiles chosen here. Painted supports and per-part settings saved inside the 3MF only apply to a single copy.')]}
function plateBox(){if(ver.type==='3mf')return copiesBox();return[...copiesBox(),
    shape?.needsSupport&&(ver.combo.supports==='off'||!ver.combo.supports&&vals?.values['process.enable_support']!=='1')&&el('p.small.bad',{},`About ${Math.round(shape.overhang/100*10)/10} cm² of this hangs over nothing. Turn supports on, or try another side down.`),
    el('button',{style:'justify-self:start',onclick:e=>work(e.currentTarget,'Looking',async()=>{const was=JSON.stringify(ver.transform),fresh=land(await api(url('orient'),{}));if(JSON.stringify(ver.transform)===was)return toast('This side down is already the best one');fresh?await view():(mode==='model'?tools(V.transform(ver.transform,true)):view());await settled(false)})},'Best side down')]}
async function move2(t){try{const fresh=await put(ver.combo,t);fresh?await view():tools(mode==='model'?V.transform(ver.transform):undefined);panel()}catch(e){fail(e);panel()}}
function sliceBtn(){return el('button.main',{onclick:e=>work(e.currentTarget,'Slicing',async()=>{take(await api(url('slice'),{}));conf={};tab='Print';mode='path';side();panel();view()})},sliced()?'Slice again':'Slice')}
function groups(){if(!vals)return el('p.muted',{},'Pick profiles to see their settings.');
  const g=Object.groupBy(S.settings,s=>s.group);return el('div',{},Object.entries(g).map(([n,l])=>el('details',{open:l.some(s=>edits[s.kind+'.'+s.key]!=null)},el('summary',{},n),l.map(s=>{
    const id=s.kind+'.'+s.key,o=vals.values[id]??'',c=edits[id]??o;const set=v=>{if(v===o||v===''&&o==='')delete edits[id];else edits[id]=v;row.classList.toggle('on',edits[id]!=null);bar()};
    const max=s.key.startsWith('nozzle_temp')?Math.min(s.max,vals.maxNozzle):s.key.includes('plate_temp')?Math.min(s.max,vals.maxBed):s.max;
    const inp=s.bool?el('input',{type:'checkbox',id,checked:c==='1',onchange:e=>set(e.target.checked?'1':'0')}):s.opts?el('select',{id,onchange:e=>set(e.target.value)},(s.opts.includes(o)||!o?s.opts:[o,...s.opts]).map(x=>el('option',{value:x,selected:x===c},nice(s,x)))):el('input',{type:'number',id,min:s.min,max,step:s.int?1:'any',value:c.replace('%',''),placeholder:o===''?'default':'',oninput:e=>set(e.target.value===''?o:e.target.value+(s.pct?'%':''))});
    const row=el('div.set',{},el('label',{htmlFor:id},s.label),inp,el('span.u',{},s.unit||''));row.classList.toggle('on',edits[id]!=null);return row}))))}
function bar(){const b=$('#savebar');if(b)b.replaceWith(saveBar())}
const pending=()=>Object.entries(edits).map(([k,v])=>{const i=k.indexOf('.');return{kind:k.slice(0,i),key:k.slice(i+1),value:v}});
function saveBar(){const c=pending();return el('div.act',{id:'savebar'},c.length?[el('button.main',{onclick:()=>saveDlg(c)},`Save ${c.length} ${c.length===1?'change':'changes'} as v${P.versions.at(-1).n+1}`),el('button.quiet',{onclick:()=>{edits={};panel()}},'Undo changes')]:[sliceBtn(),sliced()&&el('button',{onclick:()=>{tab='Print';panel();$('#panel').scrollTop=0}},'Go to Print')])}
const REASONS=['Surface','Strength','Fit','Bed grip','Warping','Stringing','Supports','Speed'];
const usedTags=()=>[...new Set(S.projects.flatMap(p=>p.versions.flatMap(v=>v.tags||[])))].filter(t=>!REASONS.includes(t)&&t!=='Custom').slice(0,12);
async function saveDlg(c){
  let auto=true,turn=0,on=[],all=[...REASONS,...usedTags()];const chips=el('div.tags'),out=el('div.names'),add=el('input',{maxLength:30,placeholder:'Add your own','aria-label':'Add your own reason'});
  const names=async()=>{const k=++turn,r=await api(url('names'),{changes:c,tag:on[0]||''});if(k!==turn)return;if(!on.length){auto=true;on=[r.tag];draw()}out.replaceChildren(...Object.values(r.names).map(n=>el('div',{},n)))};
  const draw=()=>chips.replaceChildren(...all.map(t=>el('button',{type:'button','aria-pressed':String(on.includes(t)),onclick:()=>{on=auto?[t]:on.includes(t)?on.filter(x=>x!==t):[...on,t];auto=false;draw();names().catch(fail)}},t)));
  const own=()=>{const t=add.value.trim();if(!t)return;const h=all.find(x=>x.toLowerCase()===t.toLowerCase())||t;if(!all.includes(h))all.push(h);if(auto)on=[];auto=false;if(!on.includes(h))on.push(h);add.value='';draw();names().catch(fail)};
  add.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();own()}};
  dialog('Save as a new version',el('ul',{style:'margin:0;padding-left:20px'},c.map(x=>{const s=def(x);return el('li',{},`${s.label}: ${nice(s,vals.values[x.kind+'.'+x.key]||'default')} to ${nice(s,x.value)}`)})),
    el('div',{},el('h3',{style:'margin-bottom:8px'},'Reason'),chips,el('div.row',{style:'margin-top:8px;flex-wrap:nowrap'},add,el('button',{type:'button',onclick:own},'Add'))),
    el('div',{},el('h3',{style:'margin-bottom:4px'},'Saved in OrcaSlicer as'),out),el('p.muted.small',{},'The first reason you pick goes in the name. If OrcaSlicer is open, restart it to see the new profile there.'),
    el('div.row',{},el('button.main',{},'Save version'),el('button.quiet',{type:'button',onclick:close},'Cancel')),
    async()=>{own();const r=await api(url('apply'),{changes:c,tags:on});close();tab='Settings';await open(r);toast(`Version ${ver.n} saved`)});
  draw();try{await names()}catch(e){fail(e)}}
function delDlg(){const last=P.versions.length===1;dialog('Delete',el('p',{},last?`${P.name} has one version, so this deletes the whole file.`:`Delete only v${ver.n}, or everything in ${P.name}?`),el('p.small.muted',{},'OrcaSlicer profiles are kept. You can delete those under Profiles.'),
  el('div.row',{},!last&&el('button.main',{type:'button',onclick:e=>work(e.currentTarget,'Deleting',async()=>{const n=ver.n,r=await api(url('delete'),{});close();await open(r.project);toast(`v${n} deleted`,false,['Undo',()=>undo(r.undo)])})},`Delete v${ver.n}`),
    el(last?'button.main':'button',{type:'button',onclick:e=>work(e.currentTarget,'Deleting',async()=>{const n=P.name,r=await api(`project/${P.id}/delete`,{});close();leaveShow();P=ver=D=null;edits={};V.clear();tools();$('#layers').hidden=true;await refresh();toast(`${n} deleted`,false,['Undo',()=>undo(r.undo)])})},'Delete the file'),el('button.quiet',{type:'button',onclick:close},'Cancel')))}
async function undo(t){try{await open(await api('undo',{undo:t}))}catch(e){fail(e)}}

$('#openProfiles').onclick=()=>profiles();
async function profiles(d,view='ours'){
  try{d=d||await api('library')}catch(e){return fail(e)}const on=new Set(),key=i=>i.kind+'|'+i.name;
  const items=d[view],go=el('button.main',{type:'button',disabled:true,onclick:e=>work(e.currentTarget,'Working',async()=>{const list=items.filter(i=>on.has(key(i)));const r=await api('library/'+(view==='removed'?'restore':'remove'),{items:list.map(({kind,name})=>({kind,name}))});await after(r);toast(view==='removed'?'Restored':`${list.length} deleted. They're under Deleted if you need them back`)})},view==='removed'?'Restore':'Delete');
  const after=async r=>{profiles(r,view);await refresh();if(P){const x=S.projects.find(p=>p.id===P.id);if(x){take(x);await load()}}};
  const count=()=>{go.disabled=!on.size;go.textContent=(view==='removed'?'Restore ':'Delete ')+(on.size||'')};
  const row=i=>{const c=el('input',{type:'checkbox',onchange:e=>{e.target.checked?on.add(key(i)):on.delete(key(i));count()}});return el('label.pick',{'data-old':i.v&&!i.latest?'1':null},c,el('span',{},i.name,el('span.small.muted',{style:'display:block'},[i.kind==='process'?'Print':'Filament',i.pick?'quick pick':'',i.latest?'in use':''].filter(Boolean).join(', '))))};
  const old=items.filter(i=>i.v&&!i.latest),list=el('div.plist',{},items.length?items.map(row):el('p.muted',{},{ours:'Profiles you make here will be listed here.',own:'You have no profiles of your own.',removed:'Nothing deleted.'}[view]));
  dialog('Profiles',el('div.seg',{},[['ours','Made here'],['own','Your own'],['removed','Deleted']].map(([k,l])=>el('button',{type:'button','aria-pressed':String(k===view),onclick:()=>profiles(d,k)},`${l} (${d[k].length})`))),
    view==='ours'&&d.oldNames>0&&el('div.row',{},el('span.small',{style:'flex:1'},`${d.oldNames} ${d.oldNames===1?'profile has an old-style name.':'profiles have old-style names.'}`),el('button',{type:'button',onclick:e=>work(e.currentTarget,'Renaming',async()=>{await after(await api('library/rename',{}));toast('Renamed. Restart OrcaSlicer if it\'s open')})},'Use the standard names')),
    view==='ours'&&old.length>0&&el('button.quiet',{type:'button',style:'justify-self:start;padding-left:0',onclick:()=>{list.querySelectorAll('[data-old] input').forEach(x=>{if(!x.checked)x.click()})}},`Tick the ${old.length} from older versions`),
    list,el('p.small.muted',{},'Close OrcaSlicer before you delete or rename, so it doesn\'t write them back.'),el('div.row',{},go))}

$('#openMove').onclick=()=>moveDlg();
function moveDlg(){const link=(h,l,main)=>el('a.btn'+(main?'.main':''),{href:'/api/'+h,download:''},l);
  dialog('Move to another PC',el('h3',{},'From this PC'),el('p.small',{},'One file with your projects, models, print history, photos, OrcaSlicer profiles and setups. Your check code and Claude sign-in are never in it.'),
    el('div.row',{},link('export','Export everything',true),P&&link('export?project='+P.id,`Export only ${P.name}`)),el('p.small.muted',{},'It lands in your Downloads folder. Copy it over by USB stick or cloud folder.'),
    el('p.small.muted',{},'The app also makes its own backup once a week and keeps the last four. To bring something back, import one of them.'),el('div.row',{},el('button.quiet',{type:'button',style:'padding-left:0',onclick:()=>api('backups',{}).catch(fail)},'Open the backups folder')),el('h3',{},'On the other PC'),el('p.small',{},'Install OrcaSlicer and workbench, then bring the file in. Nothing already there is overwritten.'),el('div.row',{},el('button',{type:'button',onclick:()=>{$('#bundle').value='';$('#bundle').click()}},'Import a file'),link('installer','Save the workbench installer')))}
$('#bundle').onchange=e=>e.target.files[0]&&bringBundle(e.target.files[0]);
async function bringBundle(f){toast('Bringing in '+f.name);try{const r=await api('bring',f,true);leaveShow();P=ver=D=null;edits={};V.clear();tools();$('#layers').hidden=true;await refresh();
  const n=(k,w)=>`${k} ${w}${k===1?'':'s'}`;dialog('Import finished',el('p',{},`Added ${n(r.projects,'file')}, ${n(r.versions,'version')}, ${n(r.profiles,'profile')} and ${n(r.setups,'setup')}.`),r.projects+r.versions+r.profiles+r.setups===0&&el('p.muted',{},'Everything in the file was already here.'),r.notes.length>0&&el('ul.small',{style:'margin:0;padding-left:18px'},r.notes.map(x=>el('li',{},x))),r.printer&&el('p',{},'Next, open Setup and type the printer\'s check code on this computer.'),el('div.row',{},r.printer&&el('button.main',{type:'button',onclick:()=>setup()},'Open Setup'),el('button',{type:'button',onclick:close},'Done')))}catch(e){fail(e)}}

function askBox(){const a=ver.advice?.at(-1);const q=el('textarea',{value:draft,placeholder:ver.feedback?'For example: how do I stop the cracking?':'For example: this has to hold tight outdoors. What would you change?',oninput:e=>draft=e.target.value,'aria-label':'Question for Claude'});
  return el('section',{},el('h2',{},'Ask Claude for settings'),el('p.muted.small',{},'Claude sees this file\'s versions, settings, notes and photos. Nothing changes until you save it.'),
    a&&advice(a),q,el('div.row',{},el('button',{onclick:e=>work(e.currentTarget,'Claude is looking at it',async()=>{const id=P.id,n=ver.n;const r=await api(url('ask'),{question:draft});draft='';ticks={};const i=S.projects.findIndex(p=>p.id===id);if(P.id===id&&ver.n===n){take(r,n);panel()}else if(i>=0)S.projects[i]=r})},a?'Ask again':'Ask Claude')))}
function advice(a){const at=a.time+a.asked;if(ticks.at!==at)ticks={at,on:(a.changes||[]).map(()=>true)};const cs=a.changes||[];
  return el('div.advice',{},el('p.muted.small',{},`You asked: ${a.asked}`),el('p',{},a.summary),
    cs.map((c,i)=>el('label.pick',{},el('input',{type:'checkbox',checked:ticks.on[i],onchange:e=>{ticks.on[i]=e.target.checked}}),el('span',{},el('span.chg',{},`${c.label}: ${nice(def(c),c.from||'default')} to ${nice(def(c),c.value)}`),el('br'),el('span.small.muted',{},c.reason)))),
    a.skipped?.length&&el('p.small.bad',{},'Left out: '+a.skipped.join(' ')),
    a.model_changes&&el('div',{},el('h3',{},'The shape may need to change'),el('p',{},a.model_changes),el('button.quiet',{style:'padding-left:0',onclick:async()=>{try{await navigator.clipboard.writeText((await api(url('brief'))).text);toast('Copied. Paste it into Claude with your model file, then add the new file here as a version')}catch(e){fail(e)}}},'Copy a design request for Claude')),
    a.test_next&&el('p.small',{},el('b',{},'Check next: '),a.test_next),a.question&&el('p',{},el('b',{},a.question)),
    cs.length&&el('div.row',{},el('button.main',{onclick:()=>{const c=cs.filter((_,i)=>ticks.on[i]);if(!c.length)return toast('Tick at least one change.',true);if(!vals)return toast('Still reading your profiles. Try again in a moment.',true);saveDlg(c.map(({kind,key,value,reason})=>({kind,key,value,reason})))}},'Save as a new version')))}

const checks=l=>el('ul.checks',{},(l||[]).map(c=>el('li.'+c.level,{},icon(c.level),el('div',{},c.title,c.detail&&el('div.small.muted',{},c.detail)))));
function tPrint(){
  if(!ver.info||!sliced())return foot_=el('div.act',{},sliceBtn()),[el('section',{},el('p',{},ver.info?'The settings have changed since this was sliced.':'Slice this version to see its checks, time and filament.'),copiesBox(),ver.checks?.length&&!ver.info&&checks(ver.checks))];
  const i=ver.info,stop=ver.checks.some(c=>c.level==='stop'),warn=ver.checks.some(c=>c.level==='warn'),plate=ver.type==='gcode'?'right plate is on':(ver.combo.plate==='textured'?'textured':'smooth high-temp')+' plate is on';
  const mat=vals?.material||i.filament||'right filament',on=desk.spools.find(s=>s.loaded),need=parseFloat(i.grams)||0,wrong=on&&mat!=='right filament'&&on.material!==mat.toUpperCase();
  const box=(k,l)=>el('label.pick',{},el('input',{type:'checkbox',checked:!!conf[k],onchange:e=>{conf[k]=e.target.checked;upd()}}),l);
  const go=el('button.main',{onclick:e=>send(e.currentTarget,true)},'Start print'),only=el('button',{onclick:e=>send(e.currentTarget,false)},'Send without printing');
  const why=el('p.small.muted');const upd=()=>{const idle=st?.ok&&['ready','completed','cancel','cancelled'].includes(st.state);go.disabled=stop||!conf.bed||!conf.fil||warn&&!conf.warn||!idle;only.disabled=stop||warn&&!conf.warn||!st?.ok;why.textContent=stop?'Fix the problem above first.':!st?.ok?'The printer isn\'t connected.':!idle?`The printer is ${st.state}.`:go.disabled?'Tick the boxes to start.':''};tPrint.upd=upd;upd();
  const qb=!stop&&el('button',{onclick:async()=>{const q=queued();try{desk=await api('queue',{action:q?'remove':'add',project:P.id,n:ver.n});foot();panel()}catch(e){fail(e)}}},queued()?'Take off the queue':'Add to queue');foot_=el('div.act',{},why,go,qb);
  return[el('section',{},el('div.facts',{},[['Time',i.time],['Filament',i.grams&&i.grams+' g'],['Layers',i.layers]].filter(x=>x[1]).map(([l,v])=>el('div',{},el('b',{},v),l)),cost()),ver.type!=='gcode'&&copiesBox(),checks(ver.checks)),
    el('section',{},el('h2',{},'Before it starts'),box('bed',`The plate is empty, and the ${plate}`),desk.spools.length>0&&el('div.row',{},el('span.small',{style:'flex:1'},on?`On the printer: ${on.name}, ${Math.round(on.left)} g left`:'No spool is marked as loaded.'),el('button.quiet.small',{onclick:()=>spools()},'Change')),wrong?el('p.small.bad',{},`This was sliced for ${mat}, but the loaded spool is ${on.material}.`):on&&need>on.left&&el('p.small.bad',{},`This needs ${need.toFixed(0)} g, and that spool has ${Math.round(on.left)} g left.`),box('fil',`${on&&!wrong?on.name:mat} is loaded`),warn&&box('warn','I\'ve read the warnings above'),box('level','Level the plate first (slower)'),/^(ABS|ASA)/.test(mat)&&el('p.small.muted',{},'ABS and ASA give off fumes. Ventilate the room and keep drafts off the printer.'),
      el('p.small.muted',{},'Stay for the first layer, and keep someone nearby until it finishes.'),el('div.row',{},only,el('a.btn',{href:'/api/'+url('print.gcode?download'),download:''},'Save the print file'))),
    ver.prints?.length&&el('section',{},el('h3',{},'Sent'),ver.prints.map(p=>el('p.small',{},`${p.time}: ${p.started?({done:'finished',stopped:'stopped',never:'didn\'t start',unknown:'ended'}[p.outcome]||(desk.active?.print===p.id?'printing now':'printed')):'sent only'}${p.secs&&p.outcome!=='never'?' after '+dur(p.secs):''}${p.grams?`, ${p.grams} g`:''}`)))]}
async function send(b,start){await work(b,'Sending',async()=>{take(await api(url('print'),{start,level:!!conf.level,bedClear:!!conf.bed,filament:!!conf.fil,warnings:!!conf.warn}));conf={};desk=await api('desk');foot();side();toast(start?'Sent. Check that the printer has started heating. You can close this window, and the app will tell you when it\'s done':'Sent. Start it from the printer\'s file list');setTimeout(once,1500)});panel()}

const TAGS=['Stringing','Warping','Came off the plate','Cracked or weak','Too tight','Too loose','Rough surface','Layers shifted','Gaps or thin walls','Supports stuck'];
function tResults(){
  const f=ver.feedback;fb=fb||{rating:f?.rating||'',tags:new Set(f?.tags||[]),notes:f?.notes||''};
  const save=()=>api(url('feedback'),{rating:fb.rating,tags:[...fb.tags],notes:fb.notes});
  foot_=el('div.act',{},el('button.main',{onclick:e=>work(e.currentTarget,'Saving',async()=>{take(await save());side();panel();toast('Feedback saved')})},'Save feedback'));
  return[!ver.prints?.length&&el('p.muted',{},'This version hasn\'t been printed from here yet. You can still add notes.'),
    el('section',{},el('h2',{},'How did it turn out?'),el('div.seg',{},['Good','Needs work','Failed'].map(r=>el('button',{'aria-pressed':String(fb.rating===r),onclick:()=>{fb.rating=r;panel()}},r))),
      el('div.tags',{},TAGS.map(t=>el('button',{'aria-pressed':String(fb.tags.has(t)),onclick:e=>{fb.tags.has(t)?fb.tags.delete(t):fb.tags.add(t);e.currentTarget.setAttribute('aria-pressed',fb.tags.has(t))}},t))),
      el('label.f',{},'Notes',el('textarea',{value:fb.notes,maxLength:4000,placeholder:'What you saw, measured or felt. For example: snaps on well, but faint cracks after ten tries.',oninput:e=>fb.notes=e.target.value})),
      el('div.photos',{},(f?.photos||[]).map(x=>el('img',{src:'/api/'+url('photo/'+x),alt:'Photo of this print'}))),
      el('div.row',{},el('button',{onclick:()=>{if(!fb.rating)return toast('Pick how it turned out first.',true);$('#photo').value='';$('#photo').onchange=async e=>{const x=e.target.files[0];if(!x)return;try{await save();take(await api(url('photo'),x,true));side();panel()}catch(er){fail(er)}};$('#photo').click()}},'Add a photo'))),
    f&&ver.type!=='gcode'&&el('section',{},el('h2',{},'Next version'),el('p',{},'Claude can suggest what to change from these notes, or you can change the settings yourself.'),el('div.row',{},el('button',{onclick:()=>{tab='Settings';draft=draft||(f.rating==='Good'?'':'What should I change for the next version?');panel();$('#panel').scrollTop=0}},'Plan the next version')))]}

let act;const close=()=>$('#dlg').close();
// Every pop-up has the same X in its corner. Esc does the same thing.
const xBtn=()=>{const n='http://www.w3.org/2000/svg',s=document.createElementNS(n,'svg'),p=document.createElementNS(n,'path');s.setAttribute('viewBox','0 0 16 16');s.setAttribute('aria-hidden','true');p.setAttribute('d','M3 3l10 10M13 3L3 13');s.append(p);return el('button.x',{type:'button','aria-label':'Close',title:'Close (Esc)',onclick:close},s)};
function dialog(title,...k){const f=typeof k.at(-1)==='function'?k.pop():null;act=f;const form=el('form',{onsubmit:e=>{e.preventDefault();if(act){const b=form.querySelector('button.main');work(b,'Working',act)}}},el('h2',{},title),...k);const d=$('#dlg');d.className=SHEETS[title]?'sheet':'';for(const b of $('#nav').children)if(b.id!=='goPrinter')b.setAttribute('aria-current',String(b.id===SHEETS[title]));d.replaceChildren(form,xBtn());if(!d.open)d.showModal();if(document.activeElement?.classList.contains('x'))d.focus()}
// Lists you look things up in slide in at the side, so the bench stays in view. Clicking outside puts them away.
const SHEETS={Queue:'openQueue',Spools:'openSpools','Print history':'openHistory',Profiles:'openProfiles',Setup:'openSetup'};
$('#dlg').addEventListener('pointerdown',e=>{const d=e.currentTarget,b=d.getBoundingClientRect();if(e.target===d&&d.classList.contains('sheet')&&e.clientX<b.left)close()});
$('#dlg').addEventListener('close',()=>{for(const b of $('#nav').children)if(b.id!=='goPrinter')b.removeAttribute('aria-current');if(!P&&!D&&S.projects){deskText.key='';welcome()}});
addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&!e.shiftKey&&!e.altKey&&e.key.toLowerCase()==='o'){e.preventDefault();if(!$('#dlg').open){near=null;pick(null)}}});
$('#openSetup').onclick=()=>setup();
// Ctrl+U looks for a new version. Enter then installs it.
addEventListener('keydown',async e=>{if(!(e.ctrlKey||e.metaKey)||e.shiftKey||e.altKey||e.key.toLowerCase()!=='u')return;e.preventDefault();if(e.repeat||checkUpdate.on)return;checkUpdate.on=true;toast('Checking for updates');try{const u=await api('update?force');if(u.available){$('#toast').className='';updateDlg(u);$('#dlg button.main').focus()}else toast(`You have the newest version, ${S.version}`)}catch(x){fail(x)}checkUpdate.on=false});
// A new version is offered once, when the window opens. After that the button at the top is the reminder.
async function checkUpdate(opening){try{const u=await api(opening===true?'update?open':'update'),b=$('#update');b.hidden=!u.available;if(u.available){b.textContent='Update to '+u.version;b.title='Ctrl+U';b.onclick=()=>updateDlg(u);if(opening===true&&u.fresh&&!$('#dlg').open&&!P&&!D){updateDlg(u);$('#dlg button.main').focus();await api('update/seen',{version:u.version})}}}catch{}setTimeout(checkUpdate,36e5)}
function updateDlg(u){dialog(`Update to ${u.version}`,u.notes?.length&&el('ul',{style:'margin:0;padding-left:20px'},u.notes.map(n=>el('li',{},n))),el('p.small.muted',{},`You have ${S.version}. Your files, profiles and settings stay as they are, and a print that's running isn't affected.${['asking','trying','heating'].includes(st?.warming?.step)?' The printer is preheating. That carries on, and its shutoff time stays the same.':''}`),el('div.row',{},el('button.main',{},'Update now'),el('button.quiet',{type:'button',onclick:close},'Later')),
  async()=>{const r=await api('update',{});for(let i=0;i<80;i++){await new Promise(f=>setTimeout(f,500));try{const s=await fetch('/api/state');if(s.ok&&(await s.json()).version===r.version){location.reload();return}}catch{}}throw Error('The new version is taking a while. Close this window and open workbench again.')})}
function alertBox(){const a=el('input',{type:'checkbox',checked:desk.alerts}),p=el('input',{type:'checkbox',checked:!!desk.phone}),more=el('div',{style:'display:grid;gap:8px'});const draw=()=>more.replaceChildren(...(desk.phone?[el('p.small',{},'Install the free ntfy app on your phone, choose Subscribe to topic, and enter:'),el('code',{},desk.phone),el('p.small.muted',{},'Alerts go through ntfy.sh, a public service. Anyone who knows this name could read them, so keep it to yourself. They hold only the file name and how the print ended.')]:[]),(desk.alerts||desk.phone)?el('button',{type:'button',style:'justify-self:start',onclick:e=>work(e.currentTarget,'Sending',async()=>{await api('alerts/test',{});toast('Test alert sent')})},'Send a test alert'):'');
  const set=async()=>{try{desk=await api('alerts',{alerts:a.checked,phone:p.checked});draw()}catch(e){fail(e)}};a.onchange=p.onchange=set;draw();return el('div',{style:'display:grid;gap:8px'},el('label.pick',{},a,'On this computer'),el('label.pick',{},p,'On my phone'),more)}
async function setup(){
  const ip=el('input',{value:S.ip||'',required:true,placeholder:'For example 192.168.1.50'}),sn=el('input',{value:S.serial||'',required:true,placeholder:'SN...'}),cc=el('input',{type:'password',autocomplete:'off',placeholder:S.hasCode?'Saved. Type a new one to replace it':'8 characters',required:!S.hasCode}),ox=el('input',{value:S.orcaExe||'',placeholder:'C:\\Program Files\\OrcaSlicer\\orca-slicer.exe'});
  const cl=el('div',{style:'display:grid;gap:8px'},el('p.muted',{},el('span.spin'),'Checking Claude Code'));
  dialog('Setup',el('h3',{},'Printer'),el('label.f',{},'Address',ip),el('label.f',{},'Serial number',sn),el('label.f',{},'Check code',cc),el('p.muted.small',{},'The check code is encrypted for your Windows account and stays on this computer.'),
    el('h3',{},'OrcaSlicer'),el('label.f',{},'Program',ox),S.orcaOK?el('p.small',{},'Found.'):el('p.small.bad',{},'Not found. Paste the full path to orca-slicer.exe.'),S.profileError&&el('p.small.bad',{},S.profileError),
    el('h3',{},'Alerts when a print ends'),alertBox(),
    el('h3',{},'Claude'),cl,el('h3',{},'Updates'),el('div.row',{},el('span.small',{},`This is version ${S.version}. Ctrl+U checks for a new one from anywhere.`),S.hasCode&&el('button.quiet',{type:'button',onclick:async()=>{try{const r=await api('startlog');if(!r.text)return toast('Nothing recorded yet. It fills in the next time a print starts while workbench is open.');await navigator.clipboard.writeText(r.text);toast('Copied. It lists the temperatures and layers while the last print got ready')}catch(x){fail(x)}}},'Copy the last print\'s start-up'),el('button.quiet',{type:'button',onclick:e=>work(e.currentTarget,'Checking',async()=>{const u=await api('update?force');u.available?updateDlg(u):toast('You have the newest version')})},'Check for updates')),el('div.row',{},el('button.main',{},'Save and test')),
    async()=>{const r=await api('setup',{ip:ip.value,serial:sn.value,code:cc.value,orcaExe:ox.value===(S.orcaExe||'')?'':ox.value,orcaRoot:''});st=r;bar2();await refresh();if(r.ok){close();toast(`Connected to ${r.name}`)}else toast('Saved, but the printer didn\'t connect. '+r.error,true)});
  const show=async()=>{try{claude=(await api('claude')).state}catch{claude='missing'}
    cl.replaceChildren(...(claude==='ready'?[el('p.small',{},'Claude Code is signed in. Questions use your own Claude plan.')]:claude==='signedout'?[el('p.small',{},'Claude Code is installed. Sign in with your Claude account, then check again.'),el('div.row',{},el('button',{type:'button',onclick:()=>api('claude/signin',{}).catch(fail)},'Sign in to Claude'),el('button.quiet',{type:'button',onclick:show},'Check again'))]:[el('p.small',{},'To ask Claude for settings, install Claude Code. Open PowerShell and run:'),el('code',{},'irm https://claude.ai/install.ps1 | iex'),el('p.small.muted',{},'It needs a paid Claude plan. Slicing and printing work without it.'),el('div.row',{},el('button.quiet',{type:'button',onclick:show},'Check again'))]))};show()}

function bar2(){const b=$('#printer');if(!st){b.replaceChildren(el('span.soft',{},'Looking for the printer'));return}
  if(!st.ok){b.replaceChildren(el('button.who',{title:st.error,onclick:()=>goHome()},el('i.led.off'),'Printer not found'));return}
  const on=working(),pa=/^paus/.test(st.state);
  b.replaceChildren(el('button.who',{title:'Light, heat and speed',onclick:controls},el('i.led'+(st.state==='error'?'.off':on?'.on':'')),el('span',{},st.name)),
    on&&st.file&&(P||D)?el('span.job',{},el('progress',{max:1,value:st.progress,'aria-label':'Print progress'}),el('span.num',{},`${st.state==='printing'?'':word()+', '}${Math.round(st.progress*100)}%${st.left?', '+dur(st.left)+' left':''}`),webgl&&el('button',{onclick:watch},'Watch live'),el('button',{onclick:()=>job(pa?'continue':'pause')},pa?'Resume':'Pause'),el('button',{onclick:stopDlg},'Stop'))
      :el('span.num',{},word()+(st.nozzle>45||st.bed>45?`, nozzle ${temp(st.nozzle,st.nozzleTarget)}, plate ${temp(st.bed,st.bedTarget)}`:'')))}
async function job(a){try{await api('job',{action:a});setTimeout(once,1000)}catch(e){fail(e)}}
function stopDlg(){dialog('Stop this print?',el('p',{},`${st.file} is ${Math.round(st.progress*100)}% done. A stopped print can't be resumed.`),el('div.row',{},el('button.main',{},'Stop print'),el('button.quiet',{type:'button',onclick:close},'Keep printing')),async()=>{await api('job',{action:'cancel'});close();setTimeout(once,1000)})}
// The printer says it's printing from the moment it takes a job, but first it gets ready: it heats the plate
// and the nozzle, cools the nozzle to about 140 to measure the plate, and heats it again. The file's own
// moves only start after that, with the purge lines along the front edge. Until then this calls it heating.
const begun={key:null};const SURE=15e3;
function warmFirst(){if(!working()){begun.key=null;return}const now=Date.now(),key=desk.active?.print||st.file||'?';if(begun.key!==key)Object.assign(begun,{key,on:false,layer:0,hot:0,peak:0,dip:false,cold:false});
  if(st.state!=='printing')return;const i=followed()?.v.info,noz=i?.nozzle||st.nozzleTarget||0,bed=i?.bed||st.bedTarget||0,low=noz>0&&st.nozzleTarget>0&&st.nozzleTarget<noz-40,far=noz>0&&st.nozzle<noz-40;
  begun.peak=Math.max(begun.peak,st.nozzle);if(low&&begun.peak>noz-40)begun.dip=true;
  // A layer number left over from the last print doesn't count, but one that has moved on means it's well under way.
  if(far&&!begun.on)begun.layer=Math.max(begun.layer,st.layer||0);const first=st.layers>0?st.layer<=1||st.layer===begun.layer:st.progress<.05;
  if(begun.on&&low&&first)begun.on=false;
  if(!begun.on){const ready=!low&&st.nozzle>=noz-6&&st.bed>=bed-4;if(!ready)begun.cold=true;begun.hot=ready?begun.hot||now:0;
    // After the dip, being hot is the real start. Without one it could still be the first warm-up, so make sure it lasts.
    begun.on=!first&&!far&&!low||ready&&(begun.dip||now-begun.hot>=SURE)}
  if(!begun.on){st.state='heating';st.layer=0}else{if(begun.layer>1&&st.layer===begun.layer)st.layer=0;else if(st.layer>1)begun.layer=0;st.hotFor=begun.hot&&begun.cold?(now-begun.hot)/1000:null}}
async function once(){try{const was=st&&JSON.stringify({...st,hotFor:0});st=await api('printer');warmFirst();const c=JSON.stringify({...st,hotFor:0})!==was;show?.live&&show.follow.report(st,performance.now());if(c&&!P&&!D){deskText();homeScene()}if(c&&P)for(const b of document.querySelectorAll('#tools .sw button'))if(/^(Live|Simulate)$/.test(b.textContent))b.textContent=liveHere()?'Live':'Simulate';if(c){const a=document.activeElement;if(!$('#printer').contains(a)||st.state!==once.s)bar2();once.s=st.state;if(tab==='Print'&&P&&tPrint.upd&&sliced())tPrint.upd()}}catch(e){st={ok:false,error:e.message};bar2();if(!P&&!D)deskText()}}
async function poll(){if(S.hasCode)await once();else bar2();if(desk.active)await refreshDesk();setTimeout(poll,show?.live?2000:4000)}
addEventListener('pagehide',()=>navigator.sendBeacon('/api/bye'));
boot().catch(fail);

// ---- Queue, spools, history and the printer ----
const queued=()=>desk.queue.some(q=>q.project===P.id&&q.n===ver.n);
function foot(){$('#openQueue').textContent=desk.queue.length?`Queue (${desk.queue.length})`:'Queue';const n=$('#note'),nx=desk.queue[0];n.hidden=!desk.notice||!P&&!D;if(!P&&!D&&S.projects)nextUp();if(!desk.notice)return;
  n.replaceChildren(...[el('span',{},desk.notice),el('button',{onclick:async()=>{const a=lastPrint();await dismiss();if(a)await open(a.p,a.v.n);tab='Results';panel()}},'Rate it'),nx&&el('button.main',{onclick:async()=>{await dismiss();goQueue(nx)}},'Set up the next one'),el('button',{onclick:dismiss},'Dismiss')].filter(Boolean))}
async function dismiss(){try{desk=await api('notice',{});foot()}catch(e){fail(e)}}
const allPrints=()=>S.projects.flatMap(p=>p.versions.flatMap(v=>(v.prints||[]).filter(x=>x.started).map(x=>({p,v,x})))).sort((a,b)=>(b.x.at||0)-(a.x.at||0));
const lastPrint=()=>allPrints().find(a=>a.x.outcome)||null;
async function refreshDesk(){try{const was=desk.active?.print,n=desk.notice;desk=await api('desk');if(was!==desk.active?.print||n!==desk.notice){const s=await api('state');S.projects=s.projects;if(P){const x=S.projects.find(p=>p.id===P.id);if(x)take(x)}side();foot();if(P&&tab==='Print')panel();if(!P&&!D)welcome()}}catch{}}
async function goQueue(q){close();const p=S.projects.find(x=>x.id===q.project);if(!p||!p.versions.some(v=>v.n===q.n))return toast('That version was deleted. Take it off the queue.',true);await open(p,q.n);tab='Print';panel()}
$('#openQueue').onclick=()=>queueDlg();
function queueDlg(){const act=async(action,q)=>{try{desk=await api('queue',{action,project:q.project,n:q.n});foot();queueDlg();if(P)panel()}catch(e){fail(e)}};let mins=0;
  const row=(q,i)=>{const p=S.projects.find(x=>x.id===q.project),v=p?.versions.find(x=>x.n===q.n);return el('div.row',{style:'border-bottom:1px solid var(--line);padding:8px 0;flex-wrap:nowrap'},el('div',{style:'flex:1;min-width:0;overflow-wrap:anywhere'},el('b',{},p?`${p.name} v${q.n}`:'Deleted'),el('div.small.muted',{},[v?.info?.time||'Not sliced yet',v?.info?.filament,v?.info?.grams&&v.info.grams+' g'].filter(Boolean).join(', '))),i>0&&el('button.quiet',{type:'button','aria-label':'Move up',onclick:()=>act('up',q)},'Up'),el('button',{type:'button',onclick:()=>goQueue(q)},'Open'),el('button.quiet',{type:'button',onclick:()=>act('remove',q)},'Remove'))};
  dialog('Queue',el('p.small.muted',{},'What to print next, in order. The app tells you when the printer is free. It never starts one by itself, because someone has to clear the plate.'),desk.queue.length?desk.queue.map(row):el('p',{},'Nothing here yet. Use Add to queue on a sliced version\'s Print tab.'))}
$('#openSpools').onclick=()=>spools();
function spools(){const act=async q=>{try{desk=await api('spool',q);spools();if(P)panel()}catch(e){fail(e)}};
  dialog('Spools',el('p.small.muted',{},'Mark the spool that\'s on the printer. Prints you start here come off it, and the cost uses its price.'),
    desk.spools.length?el('div.plist',{style:'gap:0;padding:0 4px'},desk.spools.map(s=>{const f=s.left/s.full;return el('div.spool',{},reelIcon(s),el('div',{},el('b',{},s.name),el('span.small.muted',{},` ${s.material}`),s.loaded&&el('span.small',{},', on the printer'),s.link&&el('a.small',{href:s.link,target:'_blank',rel:'noopener noreferrer',style:'display:block'},'Order again')),el('div.row',{style:'flex-wrap:nowrap;gap:2px'},!s.loaded&&el('button',{type:'button',onclick:()=>act({action:'load',id:s.id})},'Load'),el('button.quiet',{type:'button',onclick:()=>spoolDlg(s)},'Edit')),
      el('div.meter',{style:'grid-column:2/3'},el('i'+(f<.12?'.low':''),{style:`width:${Math.round(f*100)}%`})),el('span.small',{style:'text-align:right;font-family:var(--num)'},`${Math.round(s.left)} of ${Math.round(s.full)} g`))})):el('p',{},'No spools yet. Add the one on your printer to track what\'s left.'),
    el('div.row',{},el('button.main',{type:'button',onclick:()=>spoolDlg()},'Add a spool')))}
function spoolDlg(s){const i=(o)=>el('input',o),nm=i({value:s?.name||'',maxLength:60,required:true,placeholder:'For example: Black ABS'}),m=el('select',{},['PLA','PETG','ABS','ASA','TPU',...(s&&!['PLA','PETG','ABS','ASA','TPU'].includes(s.material)?[s.material]:[])].map(x=>el('option',{value:x,selected:x===(s?.material||vals?.material||'ABS')},x))),c=i({type:'color',value:s?.color||'#2b2b2b'}),f=i({type:'number',min:1,max:20000,step:'any',required:true,value:s?.full??1000}),l=i({type:'number',min:0,max:20000,step:'any',required:true,value:s?Math.round(s.left):1000}),p=i({type:'number',min:0,max:5000,step:'any',required:true,value:s?.price??''});if(!s)f.oninput=()=>l.value=f.value;
  let link=s?.link||'';const from=i({value:'',maxLength:4000,placeholder:'https://www.amazon.com/...','aria-label':'Product link or title'}),said=el('p.small',{'aria-live':'polite',hidden:true}),
    fill=el('button',{type:'button',onclick:e=>work(e.currentTarget,'Reading',async()=>{const r=await api('lookup',{text:from.value}),got=[],miss=[],put=(ok,l,f)=>{ok?(f(),got.push(l)):miss.push(l)};if(r.link)link=r.link;
      put(r.name,'name',()=>nm.value=r.name);put(r.material,'material',()=>m.value=r.material);put(r.color,'color',()=>c.value=r.color);put(r.grams,'weight',()=>{f.value=r.grams;if(!s)l.value=r.grams});put(r.price,'price',()=>p.value=r.price);
      const and=a=>a.length<2?a.join(''):a.slice(0,-1).join(', ')+' and '+a.at(-1);said.hidden=false;said.className='small'+(got.length?'':' bad');
      said.textContent=[got.length?`Filled in the ${and(got)}.`:'',r.blocked&&r.link?(got.length?`The shop wouldn't show the app its page, so this came from the link.`:'The shop wouldn\'t show the app its page. The link is kept. Paste the product\'s title here to fill in the rest.'):'',got.length&&miss.length?`Add the ${and(miss)} yourself.`:'',r.pack>1?`It's a pack of ${r.pack}, so ${r.price?'the price is for one spool':'enter the price for one spool'}.`:'',r.price?'That\'s today\'s price, so change it if you paid something else.':''].filter(Boolean).join(' ')})},'Fill in');
  from.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();if(from.value.trim())fill.click()}};
  dialog(s?'Edit spool':'Add a spool',el('div.shop',{},el('label.f',{},s?.link?'New product link or title':'Product link or title',from),fill,said,s?.link&&el('a.small',{href:s.link,target:'_blank',rel:'noopener noreferrer'},'Open the product page')),el('label.f',{},'Name',nm),el('div.fields',{},el('label.f',{},'Material',m),el('label.f',{},'Color',c),el('label.f',{},'Filament when new (g)',f),el('label.f',{},'Left now (g)',l),el('label.f',{},'Price for the spool ($)',p)),el('p.small.muted',{},'To find what\'s left, weigh the spool and take off the empty spool, usually 150 to 250 g.'),
    el('div.row',{},el('button.main',{},'Save spool'),s&&el('button',{type:'button',onclick:e=>work(e.currentTarget,'Removing',async()=>{desk=await api('spool',{action:'remove',id:s.id});spools();if(P)panel()})},'Remove'),el('button.quiet',{type:'button',onclick:()=>spools()},'Back')),
    async()=>{desk=await api('spool',{action:'save',id:s?.id||'',name:nm.value,material:m.value,color:c.value,full:+f.value,left:+l.value,price:+p.value,link});spools();if(P)panel()})}
$('#openHistory').onclick=()=>historyDlg();
function historyDlg(all){const cut=Date.now()/1000-30*86400,L=allPrints().filter(a=>all||(a.x.at||0)>cut),sum=f=>L.reduce((n,a)=>n+(f(a)||0),0),done=L.filter(a=>a.x.outcome==='done').length,over=L.filter(a=>['done','stopped'].includes(a.x.outcome)).length,h=sum(a=>a.x.outcome!=='never'&&a.x.secs)/3600;
  dialog('Print history',el('div.seg',{style:'max-width:260px'},[['Last 30 days',false],['All',true]].map(([l,v])=>el('button',{type:'button','aria-pressed':String(!!all===v),onclick:()=>historyDlg(v)},l))),
    el('div.facts',{},[['Prints',L.length],['Finished',over?Math.round(done/over*100)+'%':'-'],['Hours',h?h.toFixed(1):'-'],['Filament',sum(a=>a.x.grams)>=1000?(sum(a=>a.x.grams)/1000).toFixed(2)+' kg':Math.round(sum(a=>a.x.grams))+' g'],['Cost',usd(sum(a=>a.x.cost))]].map(([l,v])=>el('div',{},el('b',{},String(v)),l))),
    L.length?el('div.tbl',{},el('table',{},el('thead',{},el('tr',{},['When','File','Outcome','Rating'].map(x=>el('th',{},x)),['Time','Filament','Cost'].map(x=>el('th.n',{},x)))),el('tbody',{},L.slice(0,300).map(({p,v,x})=>el('tr',{},el('td',{},x.time),el('td',{},el('button.quiet',{type:'button',style:'padding:0;min-height:0;text-align:left',onclick:()=>{close();tab='Results';open(p,v.n)}},`${p.name} v${v.n}`)),el('td',{},{done:'Finished',stopped:'Stopped',never:'Didn\'t start'}[x.outcome]||(desk.active?.print===x.id?'Printing':'Not recorded')),el('td',{},v.feedback?.rating||''),el('td.n',{},x.secs&&x.outcome!=='never'?dur(x.secs):''),el('td.n',{},x.grams?x.grams+' g':''),el('td.n',{},x.cost?usd(x.cost):'')))))):el('p',{},all?'Nothing printed from here yet.':'Nothing printed from here in the last 30 days.'),
    el('p.small.muted',{},'Prints sent before version 1.4 show without a time or an outcome.'),el('div.row',{},el('a.btn',{href:'/api/history.csv',download:''},'Save as a spreadsheet')));$('#dlg').classList.add('wide-dlg')}
function controls(){const go=(q,msg)=>async e=>work(e.currentTarget,'Sending',async()=>{await api('control',q);toast(msg);setTimeout(once,1200)}),idle=st?.ok&&['ready','completed','cancel','cancelled'].includes(st.state),sp=el('select',{'aria-label':'Print speed'},[50,75,100,125,150].map(x=>el('option',{value:x,selected:x===100},x+'%')));
  dialog(st?.name||'Printer',el('div.row',{},el('span',{style:'flex:1'},'Light'),el('button',{type:'button',onclick:go({action:'light-on'},'Light on')},'On'),el('button',{type:'button',onclick:go({action:'light-off'},'Light off')},'Off')),
    idle?[el('h3',{},'Preheat'),el('div.row',{},[['PLA',220,55],['PETG',240,70],['ABS',240,105]].map(([m,n,b])=>el('button',{type:'button',onclick:go({action:'preheat',nozzle:n,bed:b},`Asked for ${n}°C, plate ${b}°C. Watch the Printer screen to see it warm up`)},m)),el('button',{type:'button',onclick:go({action:'cool'},'Asked the printer to turn the heat off')},'Cool down')),el('p.small.muted',{},'The nozzle and plate get hot enough to burn. If no print starts within 20 minutes, the app turns the heat off, as long as it\'s still running.')]
      :[el('h3',{},'Print speed'),el('div.row',{},sp,el('button',{type:'button',onclick:e=>go({action:'speed',speed:+sp.value},`Speed set to ${sp.value}%`)(e)},'Set speed'))])}

// ---- Designing ----
const maker=new Worker('designer.js',{type:'module'});let mk=0;const waits=new Map();
maker.onmessage=e=>{const w=waits.get(e.data.id);waits.delete(e.data.id);w&&(e.data.error?w[1](Error(e.data.error)):w[0](e.data))};maker.onerror=()=>{for(const w of waits.values())w[1](Error('The shape builder stopped. Close and open the app again.'));waits.clear()};
const make=(design,values,model)=>new Promise((y,n)=>{const id=++mk;waits.set(id,[y,n]);maker.postMessage(model===undefined?{id,design,values}:{id,design,values,model},model?[model]:[])});
const usesModel=t=>JSON.stringify(t||'').includes('"op":"model"');
const fresh=()=>({spec:null,values:{},chat:[],base:null,stl:null,info:null,draft:'',busy:false,dirty:false,modelIn:false});
function newDesign(){leaveShow();P=ver=null;D=fresh();$('#layers').hidden=true;$('#empty').replaceChildren(el('h1',{},'Describe a part'),el('p',{},'Say what it\'s for, what it fits, and any sizes you\'ve measured. You can change it as many times as you like before you save it.'));seq++;edits={};V.clear();plateScene();if(webgl)R3.framePlate();tools();side();designOnly()}
function designOnly(){$('#panel').replaceChildren(el('header',{},el('h1',{},D.spec?.name||'New design')),el('div.body',{},designBox(),!D.chat.length&&startFrom()))}
function startFrom(){return el('section',{},el('h2',{},'Or start from a ready-made part'),el('p.small.muted',{},'These don\'t use your Claude plan. Set the sizes, then save it, or ask Claude to change it.'),el('div.goals',{},templates.map(t=>el('button',{title:t.about,onclick:()=>{const s=JSON.parse(JSON.stringify(t));delete s.about;D.spec=s;D.values={};D.stl=D.info=null;rebuild().then(redraw,e=>{fail(e);redraw()})}},t.name))))}
function redraw(){if(P){if(tab==='Design')panel()}else if(D)designOnly()}
function tDesign(){if(ver.type==='gcode')return[el('p',{},'A sliced file can\'t be reshaped. Add the model it came from as a new version.')];
  if(!D){D=fresh();const d=ver.design;if(d){D.spec=d.spec;D.values={...d.values};D.chat=[...(d.chat||[])];D.base=d.base?{project:P.id,n:ver.n}:null}else D.base={project:P.id,n:ver.n};if(d)setTimeout(rebuild)}
  return designBox()}
function showDesign(){if(D?.stl){V.showModel(D.stl.slice(0));V.transform({rx:0,ry:0,rz:0,scale:100},true)}}
let rq=0;async function rebuild(refit=true){const d=D,k=++rq;if(!d?.spec)return;try{
    let model;if(usesModel(d.spec.tree)&&!d.modelIn){if(!d.base)throw Error('this design needs a model that isn\'t here');const r=await fetch(`/api/project/${d.base.project}/${d.base.n}/base.stl`);if(!r.ok)throw Error('the original model couldn\'t be loaded');model=await r.arrayBuffer();d.modelIn=true}else if(!usesModel(d.spec.tree)&&!d.modelIn)model=null;
    const o=await make(d.spec,d.values,model);if(D!==d||k!==rq)return;d.stl=o.stl;d.info=o;d.error='';if(!P||tab==='Design'){$('#empty').replaceChildren();$('#layers').hidden=true;V.showModel(o.stl.slice(0));V.transform({rx:0,ry:0,rz:0,scale:100},refit);const x=$('#dsize');if(x)x.replaceWith(dsize())}}
  catch(e){if(D===d&&k===rq){d.error=e.message;d.info=null;const x=$('#dsize');if(x)x.replaceWith(dsize());throw e}}}
function dsize(){const o=D?.info;return el('div',{id:'dsize'},D?.error?el('p.small.bad',{},'This doesn\'t build: '+D.error+'.'):o&&[el('p.small',{},o.size.map(x=>x.toFixed(1)).join(' x ')+` mm, about ${(o.volume/1000).toFixed(1)} cm³ if solid`),o.parts>1&&el('p.small.muted',{},`It has ${o.parts} separate pieces.`),o.size.some(x=>x>220)&&el('p.small.bad',{},'That\'s bigger than the printer\'s 220 mm limit.')])}
function designBox(){const d=D,s=d.spec,q=el('textarea',{value:d.draft,maxLength:6000,oninput:e=>d.draft=e.target.value,'aria-label':'What to make or change',placeholder:s?'For example: make the hook deeper and add my initials':d.base&&P?'For example: add a 5 mm hole through the tab':'For example: a hook that hangs a 25 mm garden hose on a 1/2-inch PVC pipe'});
  const slide=p=>{const v=d.values[p.key]??+p.value,lo=Math.min(+(p.min??0),v),hi=Math.max(+(p.max??v*2),v),st=+p.step||.1;let t;const set=(x,from)=>{x=Math.min(hi,Math.max(lo,x));if(!Number.isFinite(x))return;d.values[p.key]=x;d.dirty=true;if(from!==r)r.value=x;if(from!==n)n.value=x;clearTimeout(t);t=setTimeout(()=>rebuild(false).catch(()=>{}),120)};
    const r=el('input',{type:'range',min:lo,max:hi,step:st,value:v,'aria-label':p.label||p.key,oninput:e=>set(+e.target.value,r)}),n=el('input',{type:'number',min:lo,max:hi,step:'any',value:v,'aria-label':p.label||p.key,onchange:e=>{set(+e.target.value,n);n.value=d.values[p.key]}});return el('div.slide',{},el('span',{},p.label||p.key),n,el('span.small.muted',{},p.unit||''),r)};
  return[el('section',{},el('h2',{},s?'Ask for a change':d.base&&P?'Reshape this model':'What do you want to make?'),!d.chat.length&&el('p.small.muted',{},'Claude designs it on your own plan, with sliders for the sizes that matter. It can take a few minutes. Nothing is saved until you choose to.'),
      d.chat.length>0&&el('div.said',{},d.chat.slice(-6).map(c=>el('p.'+(c.who==='me'?'me':'claude'),{},c.text))),q,el('div.row',{},el('button'+(s?'':'.main'),{disabled:d.busy,onclick:e=>askDesign(e.currentTarget)},s?'Ask Claude':'Design it'),d.busy&&el('span.small.muted',{},'You can keep looking around. Leaving this file drops the request.'))),
    s&&el('section',{},el('h2',{},'Sizes'),s.text&&el('label.f',{},s.text.label,el('input',{value:s.text.value,maxLength:40,oninput:e=>{s.text.value=e.target.value;rebuild(false).catch(()=>{})}})),(s.params||[]).map(slide),dsize(),el('div.row',{},el('button.main',{disabled:!d.info,onclick:e=>saveDesign(e.currentTarget)},P?`Save as v${P.versions.at(-1).n+1}`:'Save as a new file'),Object.keys(d.values).length>0&&el('button.quiet',{onclick:()=>{d.values={};rebuild(false).catch(()=>{});redraw()}},'Reset sizes')),el('p.small.muted',{},'Check the sizes that have to fit against the real thing, and print one before you print many.'))]}
const b64=async b=>{const r=new FileReader();return new Promise(y=>{r.onload=()=>y(r.result.split(',')[1]);r.readAsDataURL(new Blob([b]))})};
async function askDesign(b){const d=D,text=d.draft.trim();if(!text)return toast('Say what you\'d like to make or change.',true);if(d.busy)return;d.busy=true;await work(b,'Claude is designing',async()=>{
    let req={request:text,project:P?.id||d.base?.project||'',n:ver?.n||d.base?.n||0,base:!!d.base,spec:d.spec,values:d.values,chat:d.chat,shape:d.stl&&d.stl.byteLength<2e7?await b64(d.stl):''};let last='';
    for(let i=0;i<3;i++){const r=await api('design',req);if(D!==d)return;
      if(!r.spec&&!r.problem){d.chat.push({who:'me',text},{who:'claude',text:r.reply});d.draft='';return}
      let bad=r.problem;if(r.spec){const was={spec:d.spec,values:d.values,stl:d.stl,info:d.info};d.spec=r.spec;const keep={};for(const p of r.spec.params||[])if(p.key in d.values&&!was.spec?.params?.some(o=>o.key===p.key&&+o.value!==+p.value))keep[p.key]=d.values[p.key];d.values=keep;
        try{await rebuild(true);d.chat.push({who:'me',text},{who:'claude',text:r.reply});d.draft='';d.dirty=true;return}catch(e){bad=e.message;Object.assign(d,was);d.error='';if(/gaps or crossing faces/.test(bad))throw e}req={...req,spec:r.spec,values:{}}}
      last=bad;req={...req,problem:bad}}
    throw Error('Claude\'s design didn\'t build after three tries ('+last+'). Try describing it more simply.')});d.busy=false;if(D===d)redraw()}
async function saveDesign(b){const d=D;await work(b,'Saving',async()=>{const model=usesModel(d.spec.tree),name=(d.spec.name||'Design').replace(/[<>:"\/\\|?*]/g,'').slice(0,60)||'Design',said=[...d.chat].reverse().find(c=>c.who==='me')?.text||'Designed here';
    const r=await api(`import?name=${encodeURIComponent(name+'.stl')}${P?'&project='+P.id:''}&note=${encodeURIComponent(said.slice(0,160))}`,new Blob([d.stl]),true);const n=r.versions.at(-1).n;
    const o=await api(`project/${r.id}/${n}/design`,{spec:d.spec,values:d.values,chat:d.chat.slice(-20),base:model,from:model?d.base:{project:'',n:0}});tab='Settings';await open(o,n);toast(P.versions.length>1?`Version ${n} saved`:`${o.name} saved`)})}
foot();

// ---- The printer, live or as a simulation ----
const secs=t=>{let n=0;for(const[,v,u]of String(t||'').matchAll(/(\d+)\s*([dhms])/g))n+=v*{d:86400,h:3600,m:60,s:1}[u];return n},clock=s=>{s=Math.max(0,Math.round(s));const h=Math.floor(s/3600),m=Math.floor(s/60)%60;return(h?h+':'+String(m).padStart(2,'0'):m)+':'+String(s%60).padStart(2,'0')};
const working=()=>st?.ok&&!['ready','completed','cancel','cancelled','error'].includes(st.state);
const sentName=(p,v)=>`${(p.name.replace(/[^A-Za-z0-9_-]+/g,'_').replace(/^_+|_+$/g,'').slice(0,40))||'print'}_v${v.n}.gcode`;
// Which version is on the printer: the one this app started, or one whose file name matches.
function followed(){if(!working())return null;const a=desk.active;if(a){const p=S.projects.find(x=>x.id===a.project),v=p?.versions.find(x=>x.n===a.n);if(v?.info)return{p,v}}
  if(st.file)for(const p of S.projects)for(const v of p.versions)if(v.info&&st.file.split(/[\\/]/).pop()===sentName(p,v))return{p,v};return null}
const watch=()=>goHome();
function leaveShow(){if(!show)return;cancelAnimationFrame(show.raf);show=null;$('#show').hidden=true;document.body.dataset.scene=''}
async function enterShow(k){
  const box=$('#show');box.hidden=false;box.replaceChildren(el('span',{},el('span.spin'),'Setting up the printer'));V.clear();$('#empty').replaceChildren();
  try{const r=await fetch('/api/'+url('print.gcode'));if(!r.ok)throw Error("The print file couldn't be loaded.");const text=await r.text();if(k!==seq)return;await new Promise(f=>setTimeout(f,30));
    const tl=timeline(text,secs(ver.info.time));if(k!==seq)return;const f=followed(),live=f&&f.p.id===P.id&&f.v.n===ver.n;
    const used=desk.spools.find(x=>x.loaded&&!x.gone);R3.stand('show');document.body.dataset.scene='show';R3.load(tl,{color:used?.color});R3.reel(used);
    show={tl,live,t:0,play:!live,speed:Math.max(1,[1,5,20,60,200,600].reduce((a,b)=>Math.abs(tl.total/b-60)<Math.abs(tl.total/a-60)?b:a)),spool:used?used.left/used.full:.7,view:'whole',raf:0,was:performance.now(),follow:new Follow(tl)};
    if(live)show.follow.report(st,performance.now());R3.look('whole');bar3();tick(performance.now())}
  catch(e){if(k===seq){fail(e);mode='path';view()}}}
function bar3(){const s=show;if(!s)return;const box=$('#show'),cam=el('select',{'aria-label':'View',onchange:e=>{s.view=e.target.value;R3.look(s.view)}},[['whole','Whole printer'],['close','Close-up'],['follow','Follow nozzle']].map(([v,l])=>el('option',{value:v,selected:v===s.view},l)));s.out=el('span.num');
  if(s.live){box.replaceChildren(el('span.live',{},'Live'),s.out,cam,el('button',{title:'Play it at any speed instead',onclick:()=>{s.live=false;s.t=s.follow.t;s.play=true;bar3()}},'Simulate'),el('span.small.hint',{},'The layer comes from your printer. The movement inside each layer is worked out from the file.'));return}
  s.play_=el('button',{onclick:()=>{if(!s.play&&s.t>=s.tl.total)s.t=0;s.play=!s.play;s.play_.textContent=s.play?'Pause':'Play'}},s.play?'Pause':'Play');s.range=el('input',{type:'range',min:0,max:1000,step:1,value:0,'aria-label':'Point in the print',oninput:e=>{s.t=e.target.value/1000*s.tl.total}});
  const f=followed(),mine=f&&f.p.id===P.id&&f.v.n===ver.n;
  box.replaceChildren(...[el('span.muted',{},'Simulation'),s.play_,s.range,el('select',{'aria-label':'Speed',onchange:e=>s.speed=+e.target.value},[1,5,20,60,200,600].map(x=>el('option',{value:x,selected:x===s.speed},x+'x'))),s.out,cam,mine&&el('button.main',{onclick:()=>{s.live=true;s.follow=new Follow(s.tl);s.follow.report(st,performance.now());bar3()}},'Go live')].filter(Boolean))}
function tick(now){const s=show;if(!s)return;const dt=Math.min(.25,(now-s.was)/1000);s.slow=(s.slow||0)*.95+Math.min(250,now-s.was)*.05;if(s.slow>45&&!s.eased){s.eased=true;R3.ease()}s.was=now;const tl=s.tl,N=tl.layers.length;let o;
  if(s.demo){ // finished, it waits a while, then clears the plate and starts over
    if(!calm.matches){s.t+=dt;if(s.t>tl.total+4&&!s.seen){s.seen=true;s.close=R3.admire(shove()[0])}if(s.t>tl.total+60){s.t=0;s.seen=false;if(s.close)R3.home(...shove());s.close=false}demoAt=s.t}const gap=calm.matches?700:s.eased?140:40;
    if(R3.touched()||now-(s.drew||0)>gap){R3.place(Math.min(s.t,tl.total),{...homeLook(spoolOn()),still:calm.matches||s.t>=tl.total,away:calm.matches?1:Math.max(0,Math.min(1,(s.t-tl.total)/4))});s.drew=now}s.raf=requestAnimationFrame(tick);return}
  if(s.live){const t=s.follow.step(dt);s.t=t;const run=st?.ok&&(st.state==='printing'||/^paus/.test(st.state)||st.state==='completed'),L=st?.layers>0&&st.layer>0?st.layer:layerAt(tl,t),all=st?.layers>0?st.layers:N;
    const word=!st?.ok?'Lost contact with the printer':st.state==='completed'?'Finished':/^paus/.test(st.state)?'Paused':st.state==='printing'?(L<1?'Priming the nozzle':`Layer ${L} of ${all}`):st.state==='heating'&&!settling()?`Heating: nozzle ${Math.round(st.nozzle)}°C, plate ${Math.round(st.bed)}°C`:'Getting ready';
    const eta=st?.ok&&st.state==='printing'&&st.left>0?`, done about ${new Date(Date.now()+st.left*1000).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'})}`:'';s.out.textContent=word+(run&&st.state!=='completed'?`, ${Math.round((st.progress||0)*100)}%`:'')+eta;
    o={nozzleText:st?.ok?`${Math.round(st.nozzle)}°C  /  ${Math.round(st.bed)}°C`:'',active:run||t>0,still:st?.state!=='printing',nozzle:st?.nozzle,light:st?.light,title:word.split(':')[0],line:st?.left>0&&st.state!=='completed'?dur(st.left)+' left':s.name||P?.name||'',share:st?.progress}}
  else{if(s.play){s.t+=dt*s.speed;if(s.t>=tl.total){s.t=tl.total;s.play=false;s.play_.textContent='Play again'}}
    if(document.activeElement!==s.range||s.play)s.range.value=s.t/tl.total*1000;const L=layerAt(tl,s.t);s.out.textContent=`${clock(s.t)} of ${clock(tl.total)}, layer ${L} of ${N}`;o={nozzleText:clock(s.t),still:!s.play,light:true,title:`Layer ${L} of ${N}`,line:P?.name||'',share:s.t/tl.total}}
  // Nothing to redraw while it's paused and nobody is turning the view.
  const touched=R3.touched();if(touched||!o.still||s.t!==s.shown||now-(s.drew||0)>700){R3.place(s.t,{...o,spool:s.spool});s.shown=s.t;s.drew=now}s.raf=requestAnimationFrame(tick)}
