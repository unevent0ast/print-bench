// A made-up open-frame printer that works the way yours does: the nozzle moves left, right, forward
// and back at a fixed height, and the plate goes down as the part grows.
import * as T from './three.module.min.js';
import {kit} from './viewer.js';
import {at,strokes} from './timeline.js';

const N=236; // height of the nozzle tip above the bench
let K,rig=null,head,beam,bed,spool,tube,glow,lamp,strip,screen,sctx,shell=null,core=null,tip=null,tl=null,ln=null,ghost=[],front=[],aim=null,mat,last='',spoolMat,saved=null,m4=new T.Matrix4();

function build(){
  rig=new T.Group();ghost=[];front=[];const M=(c,o={})=>new T.MeshStandardMaterial({color:c,roughness:.65,metalness:.1,...o}),frame=M(0x93a2a7),dark=M(0x3a4950),see=(c,o={})=>{const m=M(c,o);ghost.push(m);return m},steel=M(0xa9b5b8,{roughness:.5,metalness:.25}),yellow=M(0xf2c230),black=M(0x151b1e);
  const box=(w,d,h,m,x,y,z,p=rig)=>{const o=new T.Mesh(new T.BoxGeometry(w,d,h),m);o.position.set(x,y,z);p.add(o);return o};
  const rod=(r,l,axis,m,x,y,z,p=rig,s=20)=>{const o=new T.Mesh(new T.CylinderGeometry(r,r,l,s),m);if(axis==='x')o.rotation.z=Math.PI/2;if(axis==='z')o.rotation.x=Math.PI/2;o.position.set(x,y,z);p.add(o);return o};
  box(372,372,60,frame,0,0,-34);box(340,340,6,dark,0,0,-3);for(const a of[-1,1])for(const b of[-1,1]){rod(16,10,'z',black,a*160,b*160,-69);box(24,24,312,frame,a*174,b*174,150)}
  for(const s of[-1,1]){{const f=box(372,24,24,frame,0,s*174,318);if(s<0)front.push(f)}box(24,372,24,frame,s*174,0,318);rod(4,330,'y',steel,s*158,0,284);box(3,330,6,black,s*150,0,296)}
  front.push(strip=box(300,6,4,new T.MeshStandardMaterial({color:0x9fb0b5,emissive:0xffffff,emissiveIntensity:0}),0,-160,304));
  for(const s of[-1,1]){rod(5,290,'z',steel,s*70,158,145);rod(3.5,290,'z',black,s*110,158,145)}
  beam=new T.Group();rig.add(beam);const rail=see(0xa9b5b8);rod(4,316,'x',rail,0,-7,284,beam);rod(4,316,'x',rail,0,7,284,beam);for(const s of[-1,1])box(26,38,26,dark,s*156,0,284,beam);
  head=new T.Group();beam.add(head);const body=see(0x3a4950);box(48,42,50,body,0,0,N+44,head);box(50,3,30,see(0xf2c230),0,-22,N+50,head);rod(14,3,'y',see(0x151b1e),0,-24.5,N+44,head,28);box(20,20,13,see(0xa9b5b8),0,0,N+13,head);
  const cone=new T.Mesh(new T.CylinderGeometry(4.2,.8,7,20),glow=M(0xc79a4a,{metalness:.6,roughness:.35,emissive:0xff5a14,emissiveIntensity:0}));cone.rotation.x=Math.PI/2;cone.position.z=N+3.6;head.add(cone);
  bed=new T.Group();rig.add(bed);box(236,236,5,steel,0,0,-5.2,bed);box(224,224,2.4,M(0x31424a,{roughness:.95}),0,0,-1.3,bed);const g=new T.GridHelper(220,22,0x6a8089,0x465b64);g.rotation.x=Math.PI/2;bed.add(g);box(200,46,14,dark,0,136,-14,bed);for(const s of[-1,1])box(22,22,30,dark,s*70,158,-14,bed);
  // spool, on the left
  box(24,40,14,frame,-196,40,190);rod(9,80,'x',dark,-226,40,190);spool=new T.Group();spool.position.set(-232,40,190);rig.add(spool);spoolMat=M(0xf2c230,{roughness:.5});
  for(const s of[-1,1]){const f=new T.Mesh(new T.CylinderGeometry(94,94,3,48),black);f.rotation.z=Math.PI/2;f.position.x=s*30;spool.add(f);for(let k=0;k<3;k++){const h=new T.Mesh(new T.CylinderGeometry(17,17,3.4,20),frame);h.rotation.z=Math.PI/2;h.position.set(s*30,Math.cos(k*2.094)*58,Math.sin(k*2.094)*58);spool.add(h)}}
  const coil=new T.Mesh(new T.CylinderGeometry(1,1,56,48),spoolMat);coil.rotation.z=Math.PI/2;spool.add(coil);spool.userData.coil=coil;
  tube=new T.Mesh(new T.BufferGeometry(),M(0xdfe7e8,{transparent:true,opacity:.75}));rig.add(tube);
  // little screen
  const cv=document.createElement('canvas');cv.width=320;cv.height=160;sctx=cv.getContext('2d');screen=new T.CanvasTexture(cv);screen.colorSpace=T.SRGBColorSpace;box(112,8,56,black,104,-187,-32);const s=new T.Mesh(new T.PlaneGeometry(100,50),new T.MeshBasicMaterial({map:screen}));s.rotation.x=Math.PI/2;s.position.set(104,-191.2,-32);rig.add(s);
  lamp=new T.PointLight(0xffffff,0,900,1.2);lamp.position.set(0,-120,290);rig.add(lamp);
  mat=M(0xf2c230,{roughness:.55});
}

export function show(on){
  K=K||kit();if(on){if(!rig)build();if(!saved)saved=K.bed.visible;K.bed.visible=false;if(!rig.parent)K.scene.add(rig);K.quiet(true)}
  else if(rig?.parent){K.scene.remove(rig);K.bed.visible=true;saved=null;K.quiet(false);drop();K.draw()}}
function drop(){for(const o of[shell,core,tip])if(o){bed.remove(o);o.geometry.dispose();o.dispose?.()}shell=core=tip=null;tl=ln=aim=null}

// A stroke of plastic: top and four sides. Nobody sees the underside.
const bar=()=>{const g=new T.BoxGeometry(1,1,1);g.translate(.5,0,-.5);const ix=[...g.index.array];ix.splice(30,6);g.setIndex(ix);return g};
const DEEP=90000; // most inside strokes to draw at once
// The outside is drawn for the whole part. The inside is only drawn for the newest layers, because the rest is covered.
export function load(line,o={}){
  drop();tl=line;ln=strokes(line);const c=new T.Color(o.color||'#f2c230'),hsl={};c.getHSL(hsl);if(hsl.l<.22)c.setHSL(hsl.h,hsl.s*.6,.24);if(hsl.l>.9)c.setHSL(hsl.h,hsl.s,.86);mat.color.set(0xffffff);spoolMat.color.copy(c);
  const s=ln.seg,n=ln.from.length,tint=(k,z,h)=>{const q=(Math.round(z/h)%2?.93:1),t=c.clone();if(k===3)return t.lerp(new T.Color(0x93a6ad),.72).multiplyScalar(.8);if(k===2)return t.set(0x6fa9c4).multiplyScalar(q);if(k===1)return t.multiplyScalar(.6*q);if(k===4)return t.multiplyScalar(q).lerp(new T.Color(0xffffff),.1);return t.multiplyScalar(q)};
  const outs=[],ins=[];for(let i=0;i<n;i++)(s[i*7+6]===1?ins:outs).push(i);
  const fill=(m,a,b,list)=>{for(let k=a;k<b;k++){const i=list[k]*7;m.setMatrixAt(k-a,lay(s[i],s[i+1],s[i+2],s[i+3],s[i+4],s[i+5]));m.setColorAt(k-a,tint(s[i+6],s[i+4],s[i+5]))}m.instanceMatrix.needsUpdate=true;if(m.instanceColor)m.instanceColor.needsUpdate=true};
  shell=new T.InstancedMesh(bar(),mat,Math.max(outs.length,1));fill(shell,0,outs.length,outs);shell.userData={list:Uint32Array.from(outs)};
  core=new T.InstancedMesh(bar(),mat,Math.max(1,Math.min(ins.length,DEEP)));core.userData={list:Uint32Array.from(ins),a:-1,b:-1,fill};
  for(const m of[shell,core]){m.frustumCulled=false;bed.add(m)}
  tip=new T.InstancedMesh(bar(),mat,1);tip.frustumCulled=false;bed.add(tip);tip.userData={tint};
  let a=1e9,b=-1e9,cc=1e9,d=-1e9,h=0;for(let i=0;i<n;i++){const k=i*7;if(s[k+6]===3)continue;a=Math.min(a,s[k+2]);b=Math.max(b,s[k+2]);cc=Math.min(cc,s[k+3]);d=Math.max(d,s[k+3]);h=Math.max(h,s[k+4])}
  line.box=n&&b>a?{x:(a+b)/2,y:(cc+d)/2,r:Math.max(b-a,d-cc,h,15)}:{x:0,y:0,r:60};last='';line.drawn={outside:outs.length,inside:ins.length,pieces:line.seg.length/7}}
// How many strokes on a list are finished, given how many pieces of the file are.
function upto(list,done){let lo=0,hi=list.length;while(lo<hi){const m=(lo+hi)>>1;ln.to[list[m]]<=done?lo=m+1:hi=m}return lo}
function lay(x0,y0,x1,y1,z,h){const l=Math.hypot(x1-x0,y1-y0)||.001,c=(x1-x0)/l,s=(y1-y0)/l,w=.44;return m4.set(c*(l+w*.3),-s*w,0,x0-c*w*.15,s*(l+w*.3),c*w,0,y0-s*w*.15,0,0,h,z,0,0,0,1)}

export function look(how){K=K||kit();const b=tl?.box||{x:0,y:0,r:60},near=how!=='whole';
  for(const m of ghost){m.transparent=near;m.opacity=near?.28:1;m.depthWrite=!near;m.needsUpdate=true}for(const o of front)o.visible=!near;if(tube)tube.visible=!near;aim=null;
  if(how==='close'){const d=Math.max(95,b.r*1.75);K.view([b.x,b.y,N-6],[b.x+d*.42,b.y-d*.86,N+d*.6])}
  else if(how==='follow'){const p=pose||{x:0,y:0};aim={x:p.x,y:p.y};K.view([p.x,p.y,N-3],[p.x+34,p.y-62,N+46])}
  else K.view([-28,0,84],[455,-960,410])}

let roll=0,pose=null;
export function place(t,s={}){
  if(!rig)return;let x=0,y=95,z=pose?.z??0,p=null;
  if(tl&&s.active!==false){p=at(tl,t);x=p.x;y=p.y;z=p.z}
  x=Math.max(-118,Math.min(118,x));y=Math.max(-118,Math.min(118,y));pose={x,y,z};
  beam.position.y=y;head.position.x=x;bed.position.z=N-z;
  if(shell){const n=p?p.done:0;shell.count=upto(shell.userData.list,n);
    const u=core.userData,e=upto(u.list,n);if(e<u.b||e>u.b||u.a<0){const cap=core.instanceMatrix.count;let a=Math.max(0,e-cap);if(u.a>=0&&e>=u.a&&e-u.a<=cap){}else{const back=Math.max(0,e-Math.floor(cap*.6));u.a=cap>=u.list.length?0:back;u.fill(core,u.a,Math.min(u.list.length,u.a+cap),u.list)}u.b=e}core.count=Math.max(0,e-u.a);
    tip.visible=!!(p&&p.printing&&p.u>0);if(tip.visible){let lo=0,hi=ln.from.length-1;while(lo<hi){const m=(lo+hi+1)>>1;ln.from[m]<=n?lo=m:hi=m-1}const q=lo*7,sg=ln.seg;if(sg[q]===undefined)tip.visible=false;else{tip.setMatrixAt(0,lay(sg[q],sg[q+1],p.x,p.y,sg[q+4],sg[q+5]));tip.setColorAt(0,tip.userData.tint(sg[q+6],sg[q+4],sg[q+5]));tip.instanceMatrix.needsUpdate=true;tip.instanceColor.needsUpdate=true}}}
  const hot=Math.max(0,Math.min(1,((s.nozzle??(s.active===false?20:220))-60)/180));glow.emissiveIntensity=hot*1.3;
  strip.material.emissiveIntensity=s.light?1.4:0;lamp.intensity=s.light?500:0;
  if(p?.printing&&!s.still)roll+=.004;spool.rotation.x=roll;const fill=Math.max(.05,Math.min(1,s.spool??.7));spool.userData.coil.scale.set(34+54*fill,1,34+54*fill);
  const top=34+54*fill,curve=new T.CubicBezierCurve3(new T.Vector3(-232,40,190+top),new T.Vector3(-225,20,430),new T.Vector3(x-20,y,N+230),new T.Vector3(x,y,N+68));tube.geometry.dispose();tube.geometry=new T.TubeGeometry(curve,28,1.8,6);
  const txt=(s.title||'')+'|'+(s.line||'')+'|'+Math.round((s.share||0)*100);if(txt!==last){last=txt;const c=sctx;c.fillStyle='#10242b';c.fillRect(0,0,320,160);c.fillStyle='#e6eeec';c.font='600 26px Bahnschrift, "Segoe UI", sans-serif';c.fillText((s.title||'').slice(0,20),18,42);c.font='22px Bahnschrift, "Segoe UI", sans-serif';c.fillStyle='#a3b3b5';c.fillText((s.line||'').slice(0,26),18,78);c.fillStyle='#2c424b';c.fillRect(18,104,284,24);c.fillStyle='#f2c230';c.fillRect(18,104,284*Math.max(0,Math.min(1,s.share||0)),24);screen.needsUpdate=true}
  if(aim){const f=s.still?1:.1,dx=(x-aim.x)*f,dy=(y-aim.y)*f;aim.x+=dx;aim.y+=dy;K.shift(dx,dy)}
  K.draw()}
export const ease=()=>K?.ease();
export const drawn=()=>tl?.drawn;
export const touched=()=>!!K?.touched();
