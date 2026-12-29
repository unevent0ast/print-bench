import * as V from './viewer.js';
const $=s=>document.querySelector(s);
function el(t,a={},...k){const[tag,...c]=t.split('.');const e=document.createElement(tag||'div');if(c.length)e.className=c.join(' ');
  for(const[n,v]of Object.entries(a)){if(v==null||v===false)continue;if(n.startsWith('on'))e.addEventListener(n.slice(2),v);else if(n in e&&n!=='list')e[n]=v;else e.setAttribute(n,v===true?'':v)}
  for(const x of k.flat(9))if(x!=null&&x!==false)e.append(x);return e}
async function api(path,body,raw){
  const o=body===undefined?{}:{method:'POST',body:raw?body:JSON.stringify(body)};let r;
  try{r=await fetch('/api/'+path,o)}catch{throw Error('Print Bench stopped running. Close this window and open it again.')}
  const d=await r.json().catch(()=>({error:'Something went wrong.'}));if(!r.ok)throw Error(d.error||'Something went wrong.');return d}
let tt;function toast(m,bad,act){const t=$('#toast');t.replaceChildren(m,act?el('button.quiet',{onclick:()=>{t.className='';act[1]()}},act[0]):'');t.className='show'+(bad?' bad':'');clearTimeout(tt);tt=setTimeout(()=>t.className='',bad||act?10000:4500)}
const fail=e=>toast(e.message,true);
async function work(btn,label,f){const old=[...btn.childNodes];btn.disabled=true;btn.replaceChildren(el('span.spin'),label);try{return await f()}catch(e){fail(e)}finally{btn.disabled=false;btn.replaceChildren(...old)}}

let S={},P=null,ver=null,tab='Settings',vals=null,lists=null,edits={},st=null,mode='model',webgl=true,upTo=null,claude=null,draft='',fb=null,conf={},ticks={},names={};
const url=(x='')=>`project/${P.id}/${ver.n}/${x}`;
const sliced=()=>ver.info&&(ver.type==='gcode'||ver.sliced===JSON.stringify([ver.combo,ver.transform]));
const usd=v=>v>0&&v<.01?'<$0.01':'$'+v.toFixed(2);
const material=()=>ver.type==='gcode'?ver.info?.filament||'':vals?.material||ver.info?.filament||'';
function perKg(m){const own=S.prices?.[m];if(own!=null)return own;const p=parseFloat(vals?.perKg);return ver.type!=='gcode'&&p>0?p:null}
function cost(){const g=parseFloat(ver.info?.grams),m=material(),k=perKg(m);if(!(g>0)||!m)return null;
  return el('div',{},el('button.cost',{title:`Filament only. ${k==null?'Set':'Change'} the price of ${m}`,onclick:priceDlg},k==null?'Set price':usd(g*k/1000)),'Cost')}
let unit='kg';const KG={g:.001,kg:1,lb:.45359237};
function priceDlg(){const m=material(),k=perKg(m),own=S.prices?.[m]!=null,pr=el('input',{type:'number',min:0,max:2000,step:'any',required:true,value:k??''}),kg=el('input',{type:'number',min:0,step:'any',required:true,value:+(1/KG[unit]).toFixed(2)}),out=el('p.small',{'aria-live':'polite'});
  const rate=()=>pr.value/(kg.value*KG[unit]),show=()=>{const r=rate();out.textContent=pr.value!==''&&kg.value>0&&isFinite(r)?`That's ${usd(r/10)} per 100 g.`:''};pr.oninput=kg.oninput=show;
  const un=el('select',{'aria-label':'Unit',onchange:e=>{const w=kg.value*KG[unit];unit=e.target.value;kg.value=+(w/KG[unit]).toFixed(2);show()}},Object.keys(KG).map(u=>el('option',{value:u,selected:u===unit},u)));show();
  dialog(`${m} price`,el('p.small.muted',{},own?'This is the price you entered.':k!=null?`$${k} per kg comes from your OrcaSlicer filament profile. Enter what you paid for a better number.`:'Enter what you paid for the spool.'),
    el('div.row',{style:'flex-wrap:nowrap'},el('label.f',{style:'flex:1'},'Spool price ($)',pr),el('label.f',{style:'flex:1'},'Weight on the label',kg),el('label.f',{style:'width:74px'},'Unit',un)),out,el('p.small.muted',{},`Used for every ${m} print. The cost covers filament, including brim and supports, but not electricity.`),
    el('div.row',{},el('button.main',{},'Save price'),el('button.quiet',{type:'button',onclick:close},'Cancel')),async()=>{S.prices=await api('price',{material:m,perKg:rate()});close();panel()})}
const icon=k=>{const d={ok:'M3 8.5l3.5 3.5L13 4.5',info:'M8 7v5M8 4v.5',warn:'M8 3v6M8 12v.5',stop:'M4 4l8 8M12 4l-8 8'}[k];const s=document.createElementNS('http://www.w3.org/2000/svg','svg');s.setAttribute('viewBox','0 0 16 16');s.setAttribute('role','img');s.setAttribute('aria-label',{ok:'Passed',info:'Note',warn:'Warning',stop:'Problem'}[k]);const p=document.createElementNS(s.namespaceURI,'path');p.setAttribute('d',d);p.setAttribute('fill','none');p.setAttribute('stroke','currentColor');p.setAttribute('stroke-width','2.4');s.append(p);return s};
const dur=s=>{s=Math.round(s/60);return s>=60?`${Math.floor(s/60)} h ${s%60} min`:`${s} min`};
const nice=(s,v)=>s.bool?(v==='1'?'On':'Off'):s.opts?v.replace(/[_-]/g,' ').replace('(auto)',''):v+(s.unit&&!s.pct?' '+s.unit:'');
const def=c=>S.settings.find(s=>s.kind===c.kind&&s.key===c.key)||{};

async function boot(){
  webgl=V.start();if(!webgl)$('#view').append(el('p',{style:'color:#fff;padding:80px 20px'},'The 3D preview needs graphics acceleration. Slicing and printing still work.'));
  await refresh();poll();checkUpdate();if(!S.hasCode||!S.orcaOK)setup();
}
async function refresh(){S=await api('state');side();if(!P)welcome()}
function take(p,n){P=p;const i=S.projects.findIndex(x=>x.id===p.id);if(i>=0)S.projects.splice(i,1);S.projects.unshift(p);ver=p.versions.find(v=>v.n===(n??ver?.n))||p.versions.at(-1)}
async function open(p,n){take(p,n??p.versions.at(-1).n);edits={};vals=lists=null;fb=null;mat=null;conf={};ticks={};names={};draft='';mode=sliced()?'path':'model';side();panel();view();await load()}
async function load(){if(ver.type==='gcode')return;const c=ver.combo,id=P.id,n=ver.n;
  try{const[l,v]=await Promise.all([api('profiles?machine='+encodeURIComponent(c.machine)),api('values',c)]);if(P.id!==id||ver.n!==n)return;lists=l;vals=v}catch(e){fail(e);lists=lists||{process:[],filament:[]}}panel()}

const shut=new Map();let near=null;
const inGroup=g=>S.projects.filter(p=>(p.group||'')===g);
function fileRow(p){const row=el('div.proj',{draggable:true,ondragstart:e=>{e.dataTransfer.setData('text/x-pb',p.id);e.dataTransfer.effectAllowed='move'}},
    el('button',{'aria-expanded':String(P?.id===p.id),onclick:()=>open(p)},p.name,P?.id!==p.id&&el('span.small.muted',{},` v${p.versions.at(-1)?.n??''}`)),
    P?.id===p.id&&el('ol.stack',{'aria-label':'Versions, newest first'},[...p.versions].reverse().map(v=>el('li',{},el('button',{'aria-current':v.n===ver.n?'true':null,onclick:()=>open(p,v.n)},el('b',{},'v'+v.n),el('span',{},v.feedback?v.feedback.rating+(v.feedback.tags?.length?': '+v.feedback.tags.join(', ').toLowerCase():''):v.prints?.length?'Printed, no notes yet':v.tags?.length?v.tags.join(', '):v.note||'Not printed yet'))))));return row}
function dropOn(e,g){for(const[n,f]of[['dragover',x=>{if(x.dataTransfer.types.includes('text/x-pb')){x.preventDefault();x.stopPropagation();e.classList.add('over')}}],['dragleave',()=>e.classList.remove('over')],['drop',x=>{const id=x.dataTransfer.getData('text/x-pb');e.classList.remove('over');if(id){x.preventDefault();x.stopPropagation();regroup(id,g)}}]])e.addEventListener(n,f);return e}
function side(){
  const keep=$('#side').scrollTop,loose=inGroup('');
  const folder=g=>{const l=inGroup(g),open=shut.has(g)?!shut.get(g):P?.group===g;
    return dropOn(el('section.folder',{},el('div.fhead',{},el('button',{'aria-expanded':String(open),onclick:()=>{shut.set(g,open);near=g;side()}},el('i',{'aria-hidden':'true'}),el('span',{},g),el('span.muted',{},String(l.length))),el('button.quiet.dots',{title:'Project options','aria-label':'Options for '+g,onclick:()=>groupDlg(g)},'…')),
      open&&el('div.inside',{},l.length?l.map(fileRow):el('p.small.muted',{},'Empty. Drag a file here, or open one.'),el('button.quiet.small',{onclick:()=>{near=g;pick(null)}},'Open a file here'))),g)};
  $('#side').replaceChildren(el('button.main',{onclick:()=>{near=null;pick(null)}},'Open a file'),el('button.wide',{onclick:()=>newGroup()},'New project'),
    ...S.groups.map(folder),dropOn(el('section.folder.loose',{},S.groups.length>0&&loose.length>0&&el('h3.small.muted',{},'Not in a project'),loose.map(fileRow),S.groups.length>0&&!loose.length&&el('p.small.muted',{},'Drop a file here to take it out of its project.')),''));$('#side').scrollTop=keep}
function regrouped(r){S.groups=r.groups;S.projects=r.projects;if(P){const x=S.projects.find(p=>p.id===P.id);if(x)take(x)}side();panel()}
async function regroup(id,g){try{const p=S.projects.find(x=>x.id===id);if(!p||(p.group||'')===g)return;regrouped(await api(`project/${id}/group`,{group:g}));if(g)shut.set(g,false);side()}catch(e){fail(e)}}
function newGroup(id){const i=el('input',{maxLength:60,required:true,placeholder:'For example: Christmas lights'});dialog('New project',el('p.small.muted',{},'A project holds any number of files, and each file keeps its own versions.'),el('label.f',{},'Name',i),el('div.row',{},el('button.main',{},'Create project'),el('button.quiet',{type:'button',onclick:()=>{close();panel()}},'Cancel')),
  async()=>{const g=i.value.trim().replace(/\s+/g,' ');const r=await api('groups',{action:'create',name:g});shut.set(g,false);regrouped(r);if(id)await regroup(id,g);close()})}
function groupDlg(g){const i=el('input',{value:g,maxLength:60,required:true}),n=inGroup(g).length;dialog('Project options',el('label.f',{},'Name',i),el('div.row',{},el('button.main',{},'Save name'),el('button',{type:'button',onclick:e=>work(e.currentTarget,'Working',async()=>{regrouped(await api('groups',{action:'ungroup',name:g}));shut.delete(g);close();toast(n?`Project removed. Its ${n===1?'file is':n+' files are'} under Not in a project`:'Project removed')})},'Remove project, keep files'),el('button.quiet',{type:'button',onclick:close},'Cancel')),
  async()=>{const to=i.value.trim().replace(/\s+/g,' ');regrouped(await api('groups',{action:'rename',name:g,to}));shut.set(to,shut.get(g)??false);side();close()})}
function welcome(){$('#empty').replaceChildren(el('h1',{},'Drop a model on the plate'),el('p',{},'STL, 3MF, OBJ and STEP files are sliced with your own OrcaSlicer profiles. G-code files are checked, then printed as they are.'),el('button.main',{onclick:()=>pick(null)},'Open a file'));$('#panel').replaceChildren(el('div.body',{},el('h2',{},'No file open'),el('p.muted',{},'Every change you try is kept as a version of the file, with your notes on how it printed. Use projects to keep related files together.')))}

let target=null;
function pick(p){target=p;$('#file').value='';$('#file').click()}
$('#file').onchange=e=>e.target.files[0]&&bring(e.target.files[0],target);
async function bring(f,p){if(/\.printbench$/i.test(f.name))return bringBundle(f);toast('Opening '+f.name);try{const r=await api(`import?name=${encodeURIComponent(f.name)}${p?'&project='+p.id:near?'&group='+encodeURIComponent(near):''}`,f,true);tab='Settings';await open(r)}catch(e){fail(e)}}
const stage=$('#stage');
for(const n of['dragover','dragleave','drop'])addEventListener(n,e=>{e.preventDefault();stage.classList.toggle('drop',n==='dragover');if(n==='drop'&&e.dataTransfer.files[0]){const f=e.dataTransfer.files[0];near=P?.group||null;P&&!/\.printbench$/i.test(f.name)?dropped(f):bring(f,null)}});
function dropped(f){dialog('Where does this file go?',el('p',{},f.name),el('div.row',{},el('button.main',{type:'button',onclick:()=>{close();bring(f,P)}},`New version of ${P.name}`),el('button',{type:'button',onclick:()=>{close();bring(f,null)}},'New file'),el('button.quiet',{type:'button',onclick:close},'Cancel')))}

let seq=0;
async function view(){
  const k=++seq;$('#empty').replaceChildren();tools();$('#layers').hidden=true;if(!webgl)return;
  if(ver.type==='gcode')mode='path';if(mode==='path'&&!ver.info)mode='model';
  try{const r=await fetch('/api/'+url(mode==='path'?'print.gcode':'model.stl'));if(!r.ok)throw Error("The preview couldn't be loaded.");
    if(mode==='path'){const t=await r.text();if(k!==seq)return;const n=V.showGcode(t);const s=$('#layer');s.max=n;s.value=n;$('#layers').hidden=false;const set=()=>{$('#layerOut').textContent=`${s.value} of ${n}`;V.layer(+s.value)};s.oninput=set;set()}
    else{const b=await r.arrayBuffer();if(k!==seq)return;V.showModel(b);tools(V.transform(ver.transform,true))}}catch(e){fail(e)}}
function tools(d){
  const t=$('#tools');if(!P){t.replaceChildren();return}
  const m=(x,l)=>el('button',{'aria-pressed':String(mode===x),onclick:()=>{mode=x;view()}},l);
  const turn=(a,l)=>el('button',{title:`Turn 90° around ${l}`,onclick:()=>move({[a]:(ver.transform[a]+90)%360})},'Turn '+l);
  t.replaceChildren(...[ver.type!=='gcode'&&m('model','Model'),ver.info&&ver.type!=='gcode'&&m('path','Print path'),
    mode==='model'&&!['gcode','3mf'].includes(ver.type)&&[turn('rx','X'),turn('ry','Y'),turn('rz','Z'),el('label',{},'Scale % ',el('input',{type:'number',min:1,max:10000,step:'any',value:ver.transform.scale,onchange:e=>{const v=+e.target.value;v>=1&&v<=10000?move({scale:v}):e.target.value=ver.transform.scale}}))],
    mode==='model'&&d&&el('span.dims',{},d.map(x=>x.toFixed(1)).join(' x ')+' mm')].flat().filter(Boolean));
  if(mode==='path'&&!sliced())t.append(el('span',{},'From the last slice. The settings have changed since.'))}
async function put(c,t){const r=await api(url('setup'),{combo:c,transform:t});return land(r)}
// A printed version stays as it was, so the change may come back as a new version.
function land(r){const n=ver.n,had=P.versions.length;take(r);if(r.versions.length>had){take(r,r.versions.at(-1).n);side();mode='model';fb=null;conf={};toast(`Saved as v${ver.n}, because v${n} was already printed`);return true}return false}
async function move(c){try{const fresh=await put(ver.combo,{...ver.transform,...c});fresh?await view():tools(V.transform(ver.transform));panel()}catch(e){fail(e)}}
async function combo(c){const n={...ver.combo,...c};if(!n.supports)delete n.supports;try{if(c.machine){const l=await api('profiles?machine='+encodeURIComponent(c.machine));for(const k of['process','filament'])if(!l[k].some(p=>p.name===n[k]))n[k]=l[k][0]?.name||''}const fresh=await put(n,ver.transform);await settled(fresh)}catch(e){fail(e);panel()}}
async function settled(fresh){edits={};S.defaults=ver.combo;await load();fresh?view():tools(mode==='model'?V.transform(ver.transform):undefined)}
async function quick(b,q){await work(b,b.textContent,async()=>{const fresh=land(await api(url('quick'),q));await settled(fresh)})}

function panel(){
  if(!P)return;const keep=$('#panel').scrollTop;
  $('#panel').replaceChildren(el('header',{},el('div.row',{},el('h1',{},P.name),el('button.quiet.small',{onclick:rename},'Rename'),el('button.quiet.small',{onclick:delDlg},'Delete')),
    el('label.where',{},el('span.small.muted',{},'Project'),el('select',{onchange:e=>e.target.value==='+'?newGroup(P.id):regroup(P.id,e.target.value)},el('option',{value:''},'None'),S.groups.map(g=>el('option',{value:g,selected:g===P.group},g)),el('option',{value:'+'},'New project'))),
    el('p.muted.small',{},`Version ${ver.n}, ${ver.created}. ${ver.source}`),ver.tags?.length&&el('div.chips',{},ver.tags.map(t=>el('span',{},t))),ver.note&&el('p.small',{},ver.note),
    ver.changes?.length&&el('ul.small',{style:'margin:4px 0;padding-left:18px'},ver.changes.map(c=>el('li',{},`${c.label}: ${nice(def(c),c.from||'default')} to ${nice(def(c),c.value)}`)))),
    el('div.tabs',{role:'tablist'},['Settings','Print','Results'].map(t=>el('button',{role:'tab','aria-selected':String(t===tab),onclick:()=>{tab=t;panel();$('#panel').scrollTop=0}},t))),
    el('div.body',{role:'tabpanel'},{Settings:tSettings,Print:tPrint,Results:tResults}[tab]()));$('#panel').scrollTop=keep}
function rename(){const i=el('input',{value:P.name,maxLength:100});dialog('Rename file',i,el('div.row',{},el('button.main',{},'Save name'),el('button.quiet',{type:'button',onclick:close},'Cancel')),async()=>{take(await api(`project/${P.id}/rename`,{name:i.value}));close();side();panel()})}

const sel=(label,k,opts)=>el('label.f',{},label,el('select',{onchange:e=>combo({[k]:e.target.value})},[...(opts.some(o=>o.name===ver.combo[k])||!ver.combo[k]?[]:[{name:ver.combo[k],gone:1,user:1}]),...opts].map(o=>el('option',{value:o.name,selected:o.name===ver.combo[k]},o.name+(o.gone?' (deleted)':k!=='machine'&&!o.user?' (built in)':'')))));
const own={open:false};let mat=null;const GOALS=['Everyday','Strong','Fine','Fast'];
function picks(){const m=mat||(S.materials.includes(vals?.material)?vals.material:'ABS');const now=/^PB [\d.]+mm (\S+) - (\w+)$/.exec(ver.combo.process);
  const same=c=>['machine','process','filament','plate','supports'].every(k=>(c[k]||'')===(ver.combo[k]||''));
  return el('section',{},el('h2',{},'Quick picks'),el('div.seg',{role:'group','aria-label':'Material'},S.materials.map(x=>el('button',{'aria-pressed':String(x===m),onclick:()=>{mat=x;panel()}},x))),
    el('div.goals',{},GOALS.map(g=>el('button',{'aria-pressed':String(now?.[1]===m&&now[2]===g&&vals?.material===m),onclick:e=>quick(e.currentTarget,{material:m,goal:g})},g))),
    S.setups?.length&&el('div.tags',{'aria-label':'Your setups'},S.setups.map(x=>el('span.mine',{},el('button',{'aria-pressed':String(same(x.combo)),onclick:e=>quick(e.currentTarget,{setup:x.name})},x.name),el('button',{title:'Remove '+x.name,'aria-label':'Remove '+x.name,onclick:async()=>{try{S.setups=await api('setups',{name:x.name,delete:true});panel()}catch(e){fail(e)}}},'×')))),
    el('p.small.muted.names',{},ver.combo.process,el('br'),ver.combo.filament),el('button.quiet',{style:'justify-self:start;padding-left:0',onclick:keep},'Save this as a setup'))}
function keep(){const i=el('input',{maxLength:40,required:true,placeholder:'For example: Outdoor clips'});dialog('Save this as a setup',el('p.small.muted',{},'It keeps the printer, both profiles, the plate and the supports choice, one click away for every file.'),el('label.f',{},'Name',i),el('div.row',{},el('button.main',{},'Save setup'),el('button.quiet',{type:'button',onclick:close},'Cancel')),async()=>{S.setups=await api('setups',{name:i.value,combo:ver.combo});close();panel()})}
function tSettings(){
  if(ver.type==='gcode')return[el('section',{},el('p',{},'This file is already sliced, so its settings are fixed. To change them, add the model it came from.'),el('div.row',{},el('button',{onclick:()=>pick(P)},'Add the model as a new version')))];
  if(!lists)return[el('p.muted',{},el('span.spin'),'Reading your OrcaSlicer profiles')];
  const bed=k=>vals?.values['filament.'+k];
  const sup=vals?.values['process.enable_support']==='1';
  return[picks(),el('section',{},
      el('label.f',{},'Plate',el('select',{onchange:e=>combo({plate:e.target.value})},[['smooth','Smooth high-temp','hot_plate_temp_initial_layer'],['textured','Textured PEI','textured_plate_temp_initial_layer']].map(([v,l,k])=>el('option',{value:v,selected:v===ver.combo.plate},l+(bed(k)?`, ${bed(k)}°C`:''))))),
      vals?.material==='PETG'&&ver.combo.plate!=='textured'&&el('p.small.muted',{},'PETG can grip a smooth plate hard enough to damage it. Use glue stick, or the textured side.'),
      el('label.f',{},'Supports',el('select',{onchange:e=>combo({supports:e.target.value})},[['','Follow the profile'+(ver.combo.supports?'':sup?', on':', off')],['off','Off'],['on','On']].map(([v,l])=>el('option',{value:v,selected:v===(ver.combo.supports||'')},l)))),
      el('details',{open:own.open,ontoggle:e=>own.open=e.target.open},el('summary',{},'Choose profiles yourself'),el('div',{style:'display:grid;gap:10px;padding-top:6px'},sel('Printer','machine',S.machines||[]),sel('Print profile','process',lists.process),sel('Filament profile','filament',lists.filament))),
      sliceBtn(),!Object.keys(edits).length&&el('button.quiet',{style:'justify-self:start',onclick:()=>pick(P)},'Add a changed model as a new version')),
    askBox(),el('section',{},el('h2',{},'Change settings yourself'),el('p.muted.small',{},'Your changes are saved as new OrcaSlicer profiles and a new version. The profiles you have now stay as they are.'),groups()),saveBar()]}
function sliceBtn(){return el('button.main',{onclick:e=>work(e.currentTarget,'Slicing',async()=>{take(await api(url('slice'),{}));conf={};tab='Print';mode='path';side();panel();view()})},sliced()?'Slice again':'Slice')}
function groups(){if(!vals)return el('p.muted',{},'Pick profiles to see their settings.');
  const g=Object.groupBy(S.settings,s=>s.group);return el('div',{},Object.entries(g).map(([n,l])=>el('details',{open:l.some(s=>edits[s.kind+'.'+s.key]!=null)},el('summary',{},n),l.map(s=>{
    const id=s.kind+'.'+s.key,o=vals.values[id]??'',c=edits[id]??o;const set=v=>{if(v===o||v===''&&o==='')delete edits[id];else edits[id]=v;row.classList.toggle('on',edits[id]!=null);bar()};
    const max=s.key.startsWith('nozzle_temp')?Math.min(s.max,vals.maxNozzle):s.key.includes('plate_temp')?Math.min(s.max,vals.maxBed):s.max;
    const inp=s.bool?el('input',{type:'checkbox',id,checked:c==='1',onchange:e=>set(e.target.checked?'1':'0')}):s.opts?el('select',{id,onchange:e=>set(e.target.value)},(s.opts.includes(o)||!o?s.opts:[o,...s.opts]).map(x=>el('option',{value:x,selected:x===c},nice(s,x)))):el('input',{type:'number',id,min:s.min,max,step:s.int?1:'any',value:c.replace('%',''),placeholder:o===''?'default':'',oninput:e=>set(e.target.value===''?o:e.target.value+(s.pct?'%':''))});
    const row=el('div.set',{},el('label',{htmlFor:id},s.label),inp,el('span.u',{},s.unit||''));row.classList.toggle('on',edits[id]!=null);return row}))))}
function bar(){const b=$('#savebar');if(b)b.replaceWith(saveBar())}
const pending=()=>Object.entries(edits).map(([k,v])=>{const i=k.indexOf('.');return{kind:k.slice(0,i),key:k.slice(i+1),value:v}});
function saveBar(){const c=pending();if(!c.length)return el('div',{id:'savebar',hidden:true});return el('div.savebar',{id:'savebar'},el('div.row',{},el('button.main',{onclick:()=>saveDlg(c)},`Save ${c.length} ${c.length===1?'change':'changes'} as v${P.versions.at(-1).n+1}`),el('button.quiet',{onclick:()=>{edits={};panel()}},'Undo changes')))}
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
    el(last?'button.main':'button',{type:'button',onclick:e=>work(e.currentTarget,'Deleting',async()=>{const n=P.name,r=await api(`project/${P.id}/delete`,{});close();P=ver=null;V.clear();tools();$('#layers').hidden=true;await refresh();toast(`${n} deleted`,false,['Undo',()=>undo(r.undo)])})},'Delete the file'),el('button.quiet',{type:'button',onclick:close},'Cancel')))}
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
    list,el('p.small.muted',{},'Close OrcaSlicer before you delete or rename, so it doesn\'t write them back.'),el('div.row',{},go,el('button.quiet',{type:'button',onclick:close},'Close')))}

$('#openMove').onclick=()=>moveDlg();
function moveDlg(){const link=(h,l,main)=>el('a.btn'+(main?'.main':''),{href:'/api/'+h,download:''},l);
  dialog('Move to another PC',el('h3',{},'From this PC'),el('p.small',{},'One file with your projects, models, print history, photos, OrcaSlicer profiles and setups. Your check code and Claude sign-in are never in it.'),
    el('div.row',{},link('export','Export everything',true),P&&link('export?project='+P.id,`Export only ${P.name}`)),el('p.small.muted',{},'It lands in your Downloads folder. Copy it over by USB stick or cloud folder.'),
    el('h3',{},'On the other PC'),el('p.small',{},'Install OrcaSlicer and Print Bench, then bring the file in. Nothing already there is overwritten.'),el('div.row',{},el('button',{type:'button',onclick:()=>{$('#bundle').value='';$('#bundle').click()}},'Import a file'),link('installer','Save the Print Bench installer')),
    el('div.row',{},el('button.quiet',{type:'button',onclick:close},'Close')))}
$('#bundle').onchange=e=>e.target.files[0]&&bringBundle(e.target.files[0]);
async function bringBundle(f){toast('Bringing in '+f.name);try{const r=await api('bring',f,true);P=ver=null;V.clear();tools();$('#layers').hidden=true;await refresh();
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
  if(!ver.info||!sliced())return[el('section',{},el('p',{},ver.info?'The settings have changed since this was sliced.':'Slice this version to see its checks, time and filament.'),ver.checks?.length&&!ver.info&&checks(ver.checks),el('div.row',{},sliceBtn()))];
  const i=ver.info,stop=ver.checks.some(c=>c.level==='stop'),warn=ver.checks.some(c=>c.level==='warn'),plate=ver.type==='gcode'?'right plate is on':(ver.combo.plate==='textured'?'textured':'smooth high-temp')+' plate is on';
  const mat=vals?.material||i.filament||'right filament';
  const box=(k,l)=>el('label.pick',{},el('input',{type:'checkbox',checked:!!conf[k],onchange:e=>{conf[k]=e.target.checked;upd()}}),l);
  const go=el('button.main',{onclick:e=>send(e.currentTarget,true)},'Start print'),only=el('button',{onclick:e=>send(e.currentTarget,false)},'Send without printing');
  const why=el('p.small.muted');const upd=()=>{const idle=st?.ok&&['ready','completed','cancel','cancelled'].includes(st.state);go.disabled=stop||!conf.bed||!conf.fil||warn&&!conf.warn||!idle;only.disabled=stop||warn&&!conf.warn||!st?.ok;why.textContent=stop?'Fix the problem above first.':!st?.ok?'The printer isn\'t connected.':!idle?`The printer is ${st.state}.`:go.disabled?'Tick the boxes to start.':''};tPrint.upd=upd;upd();
  return[el('section',{},el('div.facts',{},[['Time',i.time],['Filament',i.grams&&i.grams+' g'],['Layers',i.layers]].filter(x=>x[1]).map(([l,v])=>el('div',{},el('b',{},v),l)),cost()),checks(ver.checks)),
    el('section',{},el('h2',{},'Before it starts'),box('bed',`The plate is empty, and the ${plate}`),box('fil',`${mat} is loaded`),warn&&box('warn','I\'ve read the warnings above'),box('level','Level the plate first (slower)'),/^(ABS|ASA)/.test(mat)&&el('p.small.muted',{},'ABS and ASA give off fumes. Ventilate the room and keep drafts off the printer.'),
      el('div.row',{},go,only),why,el('p.small.muted',{},'Stay for the first layer, and keep someone nearby until it finishes.'),el('a.small',{href:'/api/'+url('print.gcode?download'),download:'',style:'color:var(--link)'},'Save the print file')),
    ver.prints?.length&&el('section',{},el('h3',{},'Sent'),ver.prints.map(p=>el('p.small',{},`${p.time}: ${p.started?'printed':'sent only'} as ${p.file}`)))]}
async function send(b,start){await work(b,'Sending',async()=>{take(await api(url('print'),{start,level:!!conf.level,bedClear:!!conf.bed,filament:!!conf.fil,warnings:!!conf.warn}));conf={};side();toast(start?'Sent. Check that the printer has started heating':'Sent. Start it from the printer\'s file list');setTimeout(once,1500)});panel()}

const TAGS=['Stringing','Warping','Came off the plate','Cracked or weak','Too tight','Too loose','Rough surface','Layers shifted','Gaps or thin walls','Supports stuck'];
function tResults(){
  const f=ver.feedback;fb=fb||{rating:f?.rating||'',tags:new Set(f?.tags||[]),notes:f?.notes||''};
  const save=()=>api(url('feedback'),{rating:fb.rating,tags:[...fb.tags],notes:fb.notes});
  return[!ver.prints?.length&&el('p.muted',{},'This version hasn\'t been printed from here yet. You can still add notes.'),
    el('section',{},el('h2',{},'How did it turn out?'),el('div.seg',{},['Good','Needs work','Failed'].map(r=>el('button',{'aria-pressed':String(fb.rating===r),onclick:()=>{fb.rating=r;panel()}},r))),
      el('div.tags',{},TAGS.map(t=>el('button',{'aria-pressed':String(fb.tags.has(t)),onclick:e=>{fb.tags.has(t)?fb.tags.delete(t):fb.tags.add(t);e.currentTarget.setAttribute('aria-pressed',fb.tags.has(t))}},t))),
      el('label.f',{},'Notes',el('textarea',{value:fb.notes,maxLength:4000,placeholder:'What you saw, measured or felt. For example: snaps on well, but faint cracks after ten tries.',oninput:e=>fb.notes=e.target.value})),
      el('div.photos',{},(f?.photos||[]).map(x=>el('img',{src:'/api/'+url('photo/'+x),alt:'Photo of this print'}))),
      el('div.row',{},el('button.main',{onclick:e=>work(e.currentTarget,'Saving',async()=>{take(await save());side();panel();toast('Feedback saved')})},'Save feedback'),
        el('button',{onclick:()=>{if(!fb.rating)return toast('Pick how it turned out first.',true);$('#photo').value='';$('#photo').onchange=async e=>{const x=e.target.files[0];if(!x)return;try{await save();take(await api(url('photo'),x,true));side();panel()}catch(er){fail(er)}};$('#photo').click()}},'Add a photo'))),
    f&&ver.type!=='gcode'&&el('section',{},el('h2',{},'Next version'),el('p',{},'Claude can suggest what to change from these notes, or you can change the settings yourself.'),el('div.row',{},el('button',{onclick:()=>{tab='Settings';draft=draft||(f.rating==='Good'?'':'What should I change for the next version?');panel();$('#panel').scrollTop=0}},'Plan the next version')))]}

let act;const close=()=>$('#dlg').close();
function dialog(title,...k){const f=typeof k.at(-1)==='function'?k.pop():null;act=f;const form=el('form',{onsubmit:e=>{e.preventDefault();if(act){const b=form.querySelector('button.main');work(b,'Working',act)}}},el('h2',{},title),...k);$('#dlg').replaceChildren(form);if(!$('#dlg').open)$('#dlg').showModal()}
$('#openSetup').onclick=()=>setup();
async function checkUpdate(){try{const u=await api('update'),b=$('#update');b.hidden=!u.available;if(u.available){b.textContent='Update to '+u.version;b.onclick=()=>updateDlg(u)}}catch{}setTimeout(checkUpdate,36e5)}
function updateDlg(u){dialog(`Update to ${u.version}`,u.notes?.length&&el('ul',{style:'margin:0;padding-left:20px'},u.notes.map(n=>el('li',{},n))),el('p.small.muted',{},`You have ${S.version}. Your files, profiles and settings stay as they are, and a print that's running isn't affected.`),el('div.row',{},el('button.main',{},'Update now'),el('button.quiet',{type:'button',onclick:close},'Later')),
  async()=>{const r=await api('update',{});for(let i=0;i<80;i++){await new Promise(f=>setTimeout(f,500));try{const s=await fetch('/api/state');if(s.ok&&(await s.json()).version===r.version){location.reload();return}}catch{}}throw Error('The new version is taking a while. Close this window and open Print Bench again.')})}
async function setup(){
  const ip=el('input',{value:S.ip||'',required:true,placeholder:'For example 192.168.1.50'}),sn=el('input',{value:S.serial||'',required:true,placeholder:'SN...'}),cc=el('input',{type:'password',autocomplete:'off',placeholder:S.hasCode?'Saved. Type a new one to replace it':'8 characters',required:!S.hasCode}),ox=el('input',{value:S.orcaExe||'',placeholder:'C:\\Program Files\\OrcaSlicer\\orca-slicer.exe'});
  const cl=el('div',{style:'display:grid;gap:8px'},el('p.muted',{},el('span.spin'),'Checking Claude Code'));
  dialog('Setup',el('h3',{},'Printer'),el('label.f',{},'Address',ip),el('label.f',{},'Serial number',sn),el('label.f',{},'Check code',cc),el('p.muted.small',{},'The check code is encrypted for your Windows account and stays on this computer.'),
    el('h3',{},'OrcaSlicer'),el('label.f',{},'Program',ox),S.orcaOK?el('p.small',{},'Found.'):el('p.small.bad',{},'Not found. Paste the full path to orca-slicer.exe.'),S.profileError&&el('p.small.bad',{},S.profileError),
    el('h3',{},'Claude'),cl,el('h3',{},'Updates'),el('div.row',{},el('span.small',{},`This is version ${S.version}.`),el('button.quiet',{type:'button',onclick:e=>work(e.currentTarget,'Checking',async()=>{const u=await api('update?force');u.available?updateDlg(u):toast('You have the newest version')})},'Check for updates')),el('div.row',{},el('button.main',{},'Save and test'),el('button.quiet',{type:'button',onclick:close},'Close')),
    async()=>{const r=await api('setup',{ip:ip.value,serial:sn.value,code:cc.value,orcaExe:ox.value===(S.orcaExe||'')?'':ox.value,orcaRoot:''});st=r;bar2();await refresh();if(r.ok){close();toast(`Connected to ${r.name}`)}else toast('Saved, but the printer didn\'t connect. '+r.error,true)});
  const show=async()=>{try{claude=(await api('claude')).state}catch{claude='missing'}
    cl.replaceChildren(...(claude==='ready'?[el('p.small',{},'Claude Code is signed in. Questions use your own Claude plan.')]:claude==='signedout'?[el('p.small',{},'Claude Code is installed. Sign in with your Claude account, then check again.'),el('div.row',{},el('button',{type:'button',onclick:()=>api('claude/signin',{}).catch(fail)},'Sign in to Claude'),el('button.quiet',{type:'button',onclick:show},'Check again'))]:[el('p.small',{},'To ask Claude for settings, install Claude Code. Open PowerShell and run:'),el('code',{},'irm https://claude.ai/install.ps1 | iex'),el('p.small.muted',{},'It needs a paid Claude plan. Slicing and printing work without it.'),el('div.row',{},el('button.quiet',{type:'button',onclick:show},'Check again'))]))};show()}

function bar2(){const b=$('#printer');if(!st){b.replaceChildren(el('span.muted',{},'Looking for the printer'));return}
  if(!st.ok){b.replaceChildren(el('span.bad',{},st.error[0].toUpperCase()+st.error.slice(1)));return}
  const on=!['ready','completed','cancel','cancelled','error'].includes(st.state),pa=/^paus/.test(st.state);
  b.replaceChildren(el('span.who',{},st.name),el('span',{},st.state[0].toUpperCase()+st.state.slice(1)),el('span.num',{},`Nozzle ${Math.round(st.nozzle)}${st.nozzleTarget?' of '+Math.round(st.nozzleTarget):''}°C`),el('span.num',{},`Plate ${Math.round(st.bed)}${st.bedTarget?' of '+Math.round(st.bedTarget):''}°C`),
    on&&st.file?el('span.job',{},el('progress',{max:1,value:st.progress}),el('span.num',{},`${Math.round(st.progress*100)}%${st.left?', '+dur(st.left)+' left':''}`),el('button',{onclick:()=>job(pa?'continue':'pause')},pa?'Resume':'Pause'),el('button',{onclick:stopDlg},'Stop')):'')}
async function job(a){try{await api('job',{action:a});setTimeout(once,1000)}catch(e){fail(e)}}
function stopDlg(){dialog('Stop this print?',el('p',{},`${st.file} is ${Math.round(st.progress*100)}% done. A stopped print can't be resumed.`),el('div.row',{},el('button.main',{},'Stop print'),el('button.quiet',{type:'button',onclick:close},'Keep printing')),async()=>{await api('job',{action:'cancel'});close();setTimeout(once,1000)})}
async function once(){try{const n=await api('printer');const c=JSON.stringify(n)!==JSON.stringify(st);st=n;if(c){const a=document.activeElement;if(!$('#printer').contains(a)||st.state!==once.s)bar2();once.s=st.state;if(tab==='Print'&&P&&tPrint.upd&&sliced())tPrint.upd()}}catch(e){st={ok:false,error:e.message};bar2()}}
async function poll(){if(S.hasCode)await once();else bar2();setTimeout(poll,4000)}
addEventListener('pagehide',()=>navigator.sendBeacon('/api/bye'));
boot().catch(fail);
