// An open-frame printer of the app's own design. It works the way yours does: the nozzle moves left,
// right, forward and back at a fixed height, and the plate goes down as the part grows.
import * as T from './three.module.min.js';
import {kit} from './viewer.js';
import {at,strokes,ROLES} from './timeline.js';

const TOP=392,BELT=294; // the frame's top bars, and the length of a belt's straight run
const N=340; // height of the nozzle tip above the base
let under=false,below,grid0,byType=false,belts=[],reelC,reelT,K,rig=null,head,beam,bed,spool,cable,glow,lamp,key,strip,led,screen,sctx,fans=[],wheels=[],shell=null,core=null,tip=null,tl=null,ln=null,ghost=[],hide=[],aim=null,plate,mats,mode='',mat,last='',spoolMat,env=null,m4=new T.Matrix4();

// ---- Small shapes everything is made from ----
const TAU=Math.PI*2;
function round(w,d,r){const s=new T.Shape(),x=w/2,y=d/2;r=Math.min(r,x-.01,y-.01);s.moveTo(-x+r,-y);s.lineTo(x-r,-y);s.absarc(x-r,-y+r,r,-Math.PI/2,0);s.lineTo(x,y-r);s.absarc(x-r,y-r,r,0,Math.PI/2);s.lineTo(-x+r,y);s.absarc(-x+r,y-r,r,Math.PI/2,Math.PI);s.lineTo(-x,-y+r);s.absarc(-x+r,-y+r,r,Math.PI,Math.PI*1.5);return s}
const disc=(r,x=0,y=0)=>{const s=new T.Shape();s.absarc(x,y,r,0,TAU);return s},hole=(r,x,y)=>{const p=new T.Path();p.absarc(x,y,r,0,TAU,true);return p};
const solid=(s,h,b=1,c=10)=>{const g=new T.ExtrudeGeometry(s,{depth:h-2*b,bevelEnabled:b>0,bevelThickness:b,bevelSize:b,bevelOffset:-b,bevelSegments:3,curveSegments:c});g.translate(0,0,b-h/2);return g};
// Slotted aluminum bar, the kind machine frames are built from.
function slotted(s){const a=s/2,q=[[a,-a+1.2],[a,-3.1],[a-1.9,-3.1],[a-1.9,-5.6],[a-4.2,-5.6],[a-6.6,-3.2],[a-6.6,3.2],[a-4.2,5.6],[a-1.9,5.6],[a-1.9,3.1],[a,3.1],[a,a-1.2]],p=[];for(let k=0;k<4;k++){const c=Math.cos(k*Math.PI/2),n=Math.sin(k*Math.PI/2);for(const[x,y]of q)p.push(new T.Vector2(x*c-y*n,x*n+y*c))}return new T.Shape(p)}
function paint(w,h,f,o={}){const c=document.createElement('canvas');c.width=w;c.height=h;f(c.getContext('2d'),w,h);const t=new T.CanvasTexture(c);t.colorSpace=o.data?T.NoColorSpace:T.SRGBColorSpace;t.anisotropy=8;if(o.repeat){t.wrapS=t.wrapT=T.RepeatWrapping;t.repeat.set(...o.repeat)}return t}
const grain=(n,lo,hi,rep)=>paint(n,n,(c)=>{const d=c.createImageData(n,n);let a=7;for(let i=0;i<n*n;i++){a=(a*16807)%2147483647;const v=lo+(hi-lo)*(a/2147483647);d.data.set([v,v,v,255],i*4)}c.putImageData(d,0,0)},{data:true,repeat:rep});

function surroundings(R){ // a plain studio for the metal to reflect
  const s=new T.Scene(),w=(x,y,z,sx,sy,sz,c,e)=>{const m=new T.Mesh(new T.BoxGeometry(sx,sy,sz),new T.MeshBasicMaterial({color:new T.Color(c).multiplyScalar(e)}));m.position.set(x,y,z);s.add(m)};
  const r=new T.Mesh(new T.SphereGeometry(30,24,16),new T.MeshBasicMaterial({color:0x2b363b,side:T.BackSide}));s.add(r);w(0,0,18,22,22,.5,0xffffff,3.2);w(-20,-8,5,.5,14,12,0xdfefff,3.4);w(20,-6,4,.5,8,14,0xfff1dc,2.2);w(0,24,3,20,.5,5,0xcfe3ee,1.3);w(0,-26,6,9,.5,4,0xffffff,1.6);w(0,0,-14,40,40,.5,0x3a4246,.6);
  const g=new T.PMREMGenerator(R),t=g.fromScene(s,.03).texture;g.dispose();return t}

// Parts that never move on their own are joined, so the graphics card draws a few big pieces instead of hundreds.
function join(p){const sets=new Map();for(const o of p.children)if(o.isMesh&&!o.isInstancedMesh&&!o.material.transparent){const k=[o.material.uuid,o.castShadow,hide.includes(o)].join();sets.has(k)?sets.get(k).push(o):sets.set(k,[o])}
  for(const list of sets.values()){if(list.length<2)continue;const gs=list.map(o=>{o.updateMatrix();return(o.geometry.index?o.geometry.toNonIndexed():o.geometry.clone()).applyMatrix4(o.matrix)}),g=new T.BufferGeometry();
    for(const[k,n]of[['position',3],['normal',3],['uv',2]]){const a=new Float32Array(gs.reduce((t,x)=>t+x.attributes.position.count*n,0));let i=0;for(const x of gs){a.set(x.attributes[k].array,i);i+=x.attributes.position.count*n}g.setAttribute(k,new T.BufferAttribute(a,n))}
    const f=list[0],o=new T.Mesh(g,f.material);o.castShadow=f.castShadow;o.receiveShadow=f.receiveShadow;p.add(o);if(hide.includes(f)){hide=hide.filter(x=>!list.includes(x));hide.push(o)}for(const x of list){p.remove(x);x.geometry.dispose()}}}

function build(){
  rig=new T.Group();ghost=[];hide=[];fans=[];wheels=[];
  const M=(c,o={})=>new T.MeshStandardMaterial({color:c,roughness:.55,metalness:0,...o}),see=(c,o)=>{const m=M(c,o);ghost.push(m);return m};
  const rough=grain(128,120,255,[3,3]),alu=M(0xb9c2c6,{metalness:.92,roughness:.36}),frame=M(0xa7b3b8,{metalness:.8,roughness:.4}),chrome=M(0xe3e9eb,{metalness:1,roughness:.14}),dark=M(0x1d2427,{roughness:.62,roughnessMap:rough}),shellM=M(0x3a4442,{roughness:.48}),yellow=M(0xffc526,{roughness:.38}),rubber=M(0x101416,{roughness:.95}),brass=M(0xd2a24a,{metalness:.95,roughness:.28}),bolt=M(0x8d979b,{metalness:.95,roughness:.3});
  const put=(g,m,x=0,y=0,z=0,p=rig,rx=0,ry=0,rz=0)=>{const o=new T.Mesh(g,m);o.position.set(x,y,z);o.rotation.set(rx,ry,rz);o.castShadow=o.receiveShadow=true;p.add(o);return o};
  const slab=(w,d,h,r,m,x,y,z,p,b=1.2)=>put(solid(round(w,d,r),h,b),m,x,y,z,p);
  const rod=(r,l,ax,m,x,y,z,p,n=28)=>put(new T.CylinderGeometry(r,r,l,n),m,x,y,z,p,ax==='z'?Math.PI/2:0,0,ax==='x'?Math.PI/2:0);
  const screw=(x,y,z,ax,p=rig,r=3.2)=>{const g=solid(Object.assign(disc(r),{holes:[(()=>{const h=new T.Path();for(let k=0;k<6;k++){const a=k*TAU/6;h[k?'lineTo':'moveTo'](Math.cos(-a)*r*.55,Math.sin(-a)*r*.55)}h.closePath();return h})()]}),2.6,.35,16);const o=put(g,bolt,x,y,z,p);if(ax==='y')o.rotation.x=Math.PI/2;if(ax==='x')o.rotation.y=Math.PI/2;return o};

  // Base
  slab(440,440,52,30,shellM,0,0,-38,rig,3);slab(444,444,3,31,yellow,0,0,-9.5,rig,.6);slab(436,436,6,29,dark,0,0,-5,rig,1.5);
  for(const a of[-1,1])for(const b of[-1,1]){rod(17,12,'z',rubber,a*180,b*180,-69);rod(11,3,'z',alu,a*180,b*180,-63)}
  for(let k=0;k<11;k++)slab(2.4,4,22,1,rubber,220.4,60+k*9,-40,rig,.4);
  const pc=document.createElement('canvas');pc.width=1024;pc.height=120;plate=new T.CanvasTexture(pc);plate.colorSpace=T.SRGBColorSpace;plate.anisotropy=8;put(new T.PlaneGeometry(120,14),new T.MeshBasicMaterial({map:plate,transparent:true}),-122,-220.3,-54.5,rig,Math.PI/2).castShadow=false;

  // Frame
  const up=solid(slotted(26),TOP-8,.3,4),across=solid(round(26,26,4),346,.6,4);
  for(const a of[-1,1])for(const b of[-1,1]){put(up,frame,a*180,b*180,(TOP-12)/2);const c=slab(38,38,34,8,dark,a*180,b*180,TOP,rig,2);if(b<0)hide.push(c);slab(38,38,12,8,dark,a*180,b*180,4,rig,1.5);screw(a*180,b*193.6,10,'y');screw(a*180,b*180,TOP+17.4,'z',rig,4.5);const s=screw(a*199.6,b*180,TOP,'x');if(b<0)hide.push(s)}
  for(const q of[-1,1]){const f=put(across,frame,0,q*180,TOP,rig,0,Math.PI/2);if(q<0)hide.push(f)} // the closed top keeps the posts square
  for(const s of[-1,1]){put(across,frame,s*180,0,TOP,rig,Math.PI/2)}
  // back panel
  {const s=round(334,TOP-17,6);for(let r=0;r<5;r++)for(let k=0;k<9;k++)s.holes.push(hole(4.2,-96+k*24+(r%2)*12,-TOP/2+118-r*19));put(solid(s,3,.6,8),M(0x465258,{metalness:.4,roughness:.55}),0,186,(TOP-13)/2,rig,Math.PI/2)}
  strip=slab(286,9,5,2,new T.MeshStandardMaterial({color:0xdde6e8,emissive:0xf4fbff,emissiveIntensity:0,roughness:.4}),0,176,TOP-15.5,rig,.8);

  // Rails, belts and motors
  const rail=(l,p,x,y,z,m)=>{const s=new T.Shape([[-5,-5],[5,-5],[5,-1],[3.6,.6],[3.6,2.2],[5,3.8],[5,5],[-5,5],[-5,3.8],[-3.6,2.2],[-3.6,.6],[-5,-1]].map(q=>new T.Vector2(...q))),o=put(solid(s,l,.2,3),m,x,y,z,p);return o};
  const beltPic=document.createElement('canvas');{beltPic.width=2048;beltPic.height=16;const c=beltPic.getContext('2d');c.fillStyle='#14191b';c.fillRect(0,0,2048,16);c.fillStyle='#343d41';for(let k=0;k<2048;k+=13.2)c.fillRect(k,0,6.6,16);c.fillStyle='#c9d3d0';for(let k=0;k<4;k++){c.fillRect(k*512+40,5,96,6);c.fillRect(k*512+150,5,22,6)}}
  belts=[];const beltM=()=>{const t=new T.CanvasTexture(beltPic);t.colorSpace=T.SRGBColorSpace;t.wrapS=T.RepeatWrapping;t.anisotropy=8;return new T.MeshStandardMaterial({map:t,roughness:.85,side:T.DoubleSide})};
  // The arm runs between the two side bars, on rails bolted to their inside faces
  const across_=(o,s)=>o.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(new T.Vector3(0,0,1),new T.Vector3(-s,0,0),new T.Vector3(0,-s,0)));
  for(const s of[-1,1]){across_(rail(330,rig,s*162,0,TOP,chrome),s);for(let y=-150;y<=150;y+=60)screw(s*157.2,y,TOP,'x',rig,1.9);
    // One loop on each side: two straight runs, and a half turn around each pulley
    const pair=[-1,1].map(q=>{const m=beltM(),b=put(new T.BoxGeometry(BELT,1.4,6),m,s*160+q*8.6,-3,372,rig,0,0,Math.PI/2);b.castShadow=false;return m.map});belts.push(pair);
    for(const e of[-1,1]){const g=new T.CylinderGeometry(8.6,8.6,6,20,1,true,0,Math.PI),u=g.attributes.uv;for(let k=0;k<u.count;k++)u.setX(k,u.getX(k)*27/BELT);const m=beltM(),h=put(g,m,s*160,e<0?-150:144,372,rig,Math.PI/2,e<0?-Math.PI/2:Math.PI/2);h.rotation.set(Math.PI/2,e<0?-Math.PI/2:Math.PI/2,0);h.castShadow=false;pair.push(m.map)}
    // motor and pulleys
    slab(38,38,34,5,dark,s*160,144,345,rig,1.5);slab(38.4,38.4,3,5,alu,s*160,144,363,rig,.8);slab(10,46,22,2,dark,s*176,144,372,rig,1);
    {const b=slab(26,26,4,3,dark,s*166,-150,364,rig,.8),c=slab(10,26,20,2,dark,s*176,-150,371,rig,.8);hide.push(b,c)}
    for(const y of[-150,144]){const w=new T.Group();w.position.set(s*160,y,372);rig.add(w);rod(7.6,9,'z',alu,0,0,0,w);for(const z of[-4.6,4.6])rod(10.5,1.2,'z',chrome,0,0,z,w);for(let k=0;k<3;k++)rod(1.7,10.6,'z',rubber,Math.cos(k*TAU/3)*5.4,Math.sin(k*TAU/3)*5.4,0,w,12);wheels.push(w)}}

  // The bar that carries the print head
  beam=new T.Group();rig.add(beam);const bar=see(0xa7b3b8,{metalness:.8,roughness:.38}),railM=see(0xe3e9eb,{metalness:1,roughness:.16}),blk=see(0x2a3338,{roughness:.5});
  put(solid(slotted(20),300,.3,3),bar,0,4,TOP,beam,0,Math.PI/2);rail(286,beam,0,-11,TOP,railM).quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(new T.Vector3(0,0,1),new T.Vector3(0,-1,0),new T.Vector3(1,0,0)));
  for(const s of[-1,1]){slab(13,36,22,3,blk,s*157,0,TOP,beam,1.2);slab(44,26,4,3,alu,s*141,1,TOP+12.8,beam,1);slab(5,16,20,1.5,blk,s*151.4,0,TOP-18,beam,.6);for(const x of[130,154])screw(s*x,1,TOP+15.6,'z',beam,2.4)}

  // Print head
  head=new T.Group();beam.add(head);const hs=see(0x2f3a40,{roughness:.42}),hy=see(0xffc526,{roughness:.34}),hd=see(0x14191c,{roughness:.7}),hf=see(0xb9c2c6,{metalness:.9,roughness:.3}),hc=see(0xe3e9eb,{metalness:1,roughness:.15});
  slab(30,14,26,3,hf,0,-15,TOP,head,1);slab(56,44,58,9,hs,0,-38,N+58,head,3);slab(58.6,30,5,8,hy,0,-41,N+84,head,1.2);
  {const f=round(46,46,7);f.holes.push(hole(19,0,0));put(solid(f,5,1,24),hy,0,-61,N+58,head,Math.PI/2)}
  const ring=new T.Mesh(new T.TorusGeometry(19.5,1.1,10,48),hd);ring.rotation.x=Math.PI/2;ring.position.set(0,-63.6,N+58);head.add(ring);
  const fan=new T.Group();fan.position.set(0,-59.5,N+58);head.add(fan);rod(6.5,4,'y',hd,0,0,0,fan);for(let k=0;k<7;k++){const s=new T.Shape();s.moveTo(5,-1.5);s.quadraticCurveTo(12,-6,18,-3.5);s.lineTo(18,3.5);s.quadraticCurveTo(11,2.5,5,2.5);const b=put(solid(s,1,.2,6),hd,0,0,0,fan,Math.PI/2+.42);const w=new T.Group();w.rotation.y=k*TAU/7;fan.remove(b);w.add(b);fan.add(w)}fans.push(fan);
  for(const s of[-1,1]){const d=new T.Shape([[0,0],[9,0],[9,-26],[2,-34],[-5,-34],[-1,-24]].map(q=>new T.Vector2(q[0],q[1])));const o=put(solid(d,20,1,3),hs,s*28,-38,N+36,head,Math.PI/2);if(s<0)o.rotation.y=Math.PI}
  for(let k=0;k<6;k++)rod(10.5,1.5,'z',hf,0,-38,N+17.5+k*2.6,head,32);rod(4,20,'z',hf,0,-38,N+22,head);
  slab(20,17,10,2,see(0xd8dee0,{metalness:.7,roughness:.35}),0,-38,N+10.5,head,.8);
  glow=brass.clone();glow.emissive=new T.Color(0xff5410);glow.emissiveIntensity=0;put(new T.CylinderGeometry(4.6,4.6,2.6,6),glow,0,-38,N+4.7,head,Math.PI/2);put(new T.CylinderGeometry(4.1,.55,3.6,24),glow,0,-38,N+1.8,head,Math.PI/2);
  led=put(new T.CylinderGeometry(1.6,1.6,1,16),new T.MeshStandardMaterial({color:0x334,emissive:0x5fe08a,emissiveIntensity:1.4}),21,-60.6,N+79,head);
  // everything above is drawn around y=-38, so bring the nozzle back over the point it prints
  head.children.forEach(o=>o.position.y+=0);beam.userData.lead=38;

  // Plate and what lifts it
  bed=new T.Group();rig.add(bed);
  const top=paint(1024,1024,(c,w)=>{c.fillStyle='#39454b';c.fillRect(0,0,w,w);c.strokeStyle='rgba(196,214,220,.13)';c.lineWidth=1.5;for(let k=0;k<=22;k++){const v=22+k*(w-44)/22;c.beginPath();c.moveTo(v,22);c.lineTo(v,w-22);c.moveTo(22,v);c.lineTo(w-22,v);c.stroke()}c.strokeStyle='rgba(214,228,232,.42)';c.lineWidth=3;c.strokeRect(22,22,w-44,w-44);c.beginPath();c.moveTo(w/2-16,w/2);c.lineTo(w/2+16,w/2);c.moveTo(w/2,w/2-16);c.lineTo(w/2,w/2+16);c.stroke();c.fillStyle='rgba(214,228,232,.4)';c.font='600 24px Bahnschrift,"Segoe UI",sans-serif';c.fillText('220 x 220',34,w-34)});
  const sheet=M(0xffffff,{map:top,roughness:.82,metalness:.05,bumpMap:grain(256,0,255,[5,5]),bumpScale:.35});
  slab(236,236,5,8,alu,0,0,-5.2,bed,1);slab(230,230,1.8,7,M(0x596469,{metalness:.5,roughness:.5}),0,0,-1.6,bed,.4);const pl=put(new T.PlaneGeometry(229,229),sheet,0,0,-.62,bed);pl.castShadow=false;slab(46,16,1.8,5,M(0x596469,{metalness:.5,roughness:.5}),0,-120,-1.6,bed,.4);
  slab(30,250,14,4,shellM,-72,12,-17,bed,2);slab(30,250,14,4,shellM,72,12,-17,bed,2);slab(210,30,18,5,shellM,0,136,-17,bed,2);
  for(const a of[-1,1])for(const b of[-1,1]){rod(4.4,7,'z',yellow,a*72,b*92,-11,bed,20)}
  for(const s of[-1,1]){rod(13,30,'z',alu,s*72,158,-17,bed);rod(9,34,'z',brass,s*108,158,-17,bed);slab(100,34,16,6,shellM,s*87,156,-17,bed,2)}
  const thread=paint(8,16,(c)=>{const g=c.createLinearGradient(0,0,0,16);g.addColorStop(0,'#fff');g.addColorStop(.5,'#444');g.addColorStop(1,'#fff');c.fillStyle=g;c.fillRect(0,0,8,16)},{data:true,repeat:[1,74]});
  for(const s of[-1,1]){rod(6,368,'z',chrome,s*72,158,188);put(new T.CylinderGeometry(4.2,4.2,368,24),M(0x9da7ab,{metalness:.95,roughness:.35,bumpMap:thread,bumpScale:1.6}),s*108,158,188,rig,Math.PI/2);slab(24,24,16,4,dark,s*108,158,4,rig,1.5);for(const x of[72,108])slab(24,34,8,4,dark,s*x,163,374.6,rig,1.5)}

  // Spool: a reel with real windings, hanging from the top frame on a bracket
  const S=new T.Vector3(-238,46,196);
  {const p=new T.Shape();p.moveTo(-11,196);p.lineTo(11,196);p.lineTo(8,14);p.absarc(0,0,15,.9,Math.PI-.9,true);p.lineTo(-11,196);const arm=solid(p,7,1,20);arm.rotateY(Math.PI/2);const m=arm;m.rotateX(Math.PI/2);put(m,shellM,-197,46,196);
    slab(9,64,24,5,shellM,-197,46,TOP,rig,1.6);for(const y of[24,68])screw(-203,y,TOP,'x',rig,4)}
  rod(9.5,92,'x',alu,-240,46,196);rod(15,5,'x',yellow,-287,46,196);rod(6,4,'x',bolt,-291,46,196,rig,6);rod(12.5,5,'x',chrome,-203.5,46,196);
  spool=new T.Group();spool.position.copy(S);rig.add(spool);spoolMat=M(0xf2c230,{roughness:.36});
  const flm=M(0x39434a,{roughness:.45}),lip=M(0x4a565d,{roughness:.36}),W=6,spoke=.17;
  const fl=disc(97);for(let k=0;k<W;k++){const a=k*TAU/W+spoke,b=(k+1)*TAU/W-spoke,h=new T.Path(),R1=82,R0=45,c=5;
    // windows with rounded corners
    h.absarc(0,0,R1,a+c/R1,b-c/R1);h.quadraticCurveTo(Math.cos(b)*R1,Math.sin(b)*R1,Math.cos(b)*(R1-c),Math.sin(b)*(R1-c));h.lineTo(Math.cos(b)*(R0+c),Math.sin(b)*(R0+c));h.quadraticCurveTo(Math.cos(b)*R0,Math.sin(b)*R0,Math.cos(b-c/R0)*R0,Math.sin(b-c/R0)*R0);h.absarc(0,0,R0,b-c/R0,a+c/R0,true);h.quadraticCurveTo(Math.cos(a)*R0,Math.sin(a)*R0,Math.cos(a)*(R0+c),Math.sin(a)*(R0+c));h.lineTo(Math.cos(a)*(R1-c),Math.sin(a)*(R1-c));h.quadraticCurveTo(Math.cos(a)*R1,Math.sin(a)*R1,Math.cos(a+c/R1)*R1,Math.sin(a+c/R1)*R1);fl.holes.push(h)}
  for(let k=1;k<W;k+=2)for(const d of[-.07,.07])fl.holes.push(hole(1.7,Math.cos((k+.5)*TAU/W+d)*90,Math.sin((k+.5)*TAU/W+d)*90)); // where the loose end is tucked in
  fl.holes.push(hole(14,0,0));const flg=solid(fl,3.4,.7,36);
  const ribs=(r,t,x)=>{const o=put(new T.TorusGeometry(r,t,8,80),lip,x,0,0,spool,0,Math.PI/2);return o};
  reelC=document.createElement('canvas');reelC.width=reelC.height=1024;reelT=new T.CanvasTexture(reelC);reelT.colorSpace=T.SRGBColorSpace;reelT.anisotropy=8;const ink=new T.MeshStandardMaterial({map:reelT,transparent:true,roughness:.6,depthWrite:false});
  for(const q of[-1,1]){put(flg,flm,q*31.5,0,0,spool,0,Math.PI/2);ribs(96,1.9,q*31.5);ribs(84.5,.9,q*33.2);ribs(43,1.1,q*33.2);ribs(16.5,2,q*33.4);
    for(let k=0;k<W;k++){const t=(k+.5)*TAU/W;if(k%3===(q>0?2:0))continue;const o=put(new T.BoxGeometry(1.8,38,2.6),lip,q*33.4,0,0,spool);o.position.y=Math.cos(t)*63.5;o.position.z=Math.sin(t)*63.5;o.rotation.x=t}
    const d=put(new T.RingGeometry(18,95,96),ink,q*33.45,0,0,spool,0,q*Math.PI/2);d.rotation.z=q>0?0:Math.PI;d.castShadow=false;d.renderOrder=1}
  rod(33,60,'x',flm,0,0,0,spool,64);
  const coil=new T.Mesh(new T.BufferGeometry(),spoolMat);coil.castShadow=coil.receiveShadow=true;spool.add(coil);spool.userData={coil,r:0};

  cable=new T.Group();rig.add(cable);cable.userData={feed:new T.Mesh(new T.BufferGeometry(),new T.MeshStandardMaterial({color:0xf0f5f6,roughness:.25,transparent:true,opacity:.62})),loom:new T.Mesh(new T.BufferGeometry(),M(0x171c1f,{roughness:.8,bumpMap:grain(64,0,255,[40,4]),bumpScale:1}))};{const u=cable.userData;u.strand=new T.Mesh(new T.CylinderGeometry(1.15,1.15,1,10),spoolMat);u.strand.rotation.x=Math.PI/2;u.collar=new T.Mesh(solid(Object.assign(disc(4.6),{holes:[hole(1.6,0,0)]}),12,1,20),yellow)}for(const o of[cable.userData.feed,cable.userData.loom,cable.userData.strand,cable.userData.collar]){o.castShadow=true;cable.add(o)}

  // Screen, on a tilted pod
  const pod=new T.Group();pod.position.set(82,-236,-26);pod.rotation.x=Math.PI/2-.42;rig.add(pod);slab(134,76,16,9,shellM,0,0,-8,pod,3);slab(128,70,2.4,7,rubber,0,0,1,pod,.8);
  const cv=document.createElement('canvas');cv.width=768;cv.height=400;sctx=cv.getContext('2d');screen=new T.CanvasTexture(cv);screen.colorSpace=T.SRGBColorSpace;screen.anisotropy=8;const sm=new T.MeshBasicMaterial({map:screen,toneMapped:false});const sc=new T.Mesh(new T.PlaneGeometry(119,62),sm);sc.position.z=2.4;pod.add(sc);slab(110,26,26,6,shellM,82,-222,-48,rig,2);

  // A cutting mat, printed with a centimeter grid and a ruler along the front, and the lights
  mats=new T.Group();rig.add(mats);const grid=paint(1024,1024,(c,w)=>{c.fillStyle='#164f45';c.fillRect(0,0,w,w);for(let k=0;k<=10;k++){const v=k*w/10,big=k%5===0;c.fillStyle=big?'rgba(226,240,196,.36)':'rgba(226,240,196,.13)';const t=big?3:2;c.fillRect(v-t/2,0,t,w);c.fillRect(0,v-t/2,w,t)}},{repeat:[50,50]});
  const mt=new T.Mesh(new T.PlaneGeometry(5000,5000),M(0xffffff,{map:grid,roughness:.86,bumpMap:grain(128,90,255,[400,400]),bumpScale:.4}));mt.position.z=-75.2;mt.receiveShadow=true;mats.add(mt);
  const rule=paint(2048,150,(c,w,h)=>{c.clearRect(0,0,w,h);c.fillStyle='#e8e79c';c.fillRect(24,8,w-48,4);c.font='600 44px Bahnschrift,"Segoe UI",sans-serif';c.textAlign='center';for(let k=0;k<=500;k+=5){const x=24+k*(w-48)/500,l=k%50===0?52:k%10===0?36:20;c.fillRect(x-1.5,8,3,l);if(k%50===0)c.fillText(k/10,Math.max(40,Math.min(w-40,x)),104)}});
  // The wordmark, on the front of the printer
  {const t=new T.CanvasTexture(document.createElement('canvas'));t.image.width=1904;t.image.height=362;t.colorSpace=T.SRGBColorSpace;t.anisotropy=8;const B=new T.Mesh(new T.PlaneGeometry(134,25.5),new T.MeshBasicMaterial({map:t,transparent:true,toneMapped:false}));
    B.position.set(-115,-220.3,-31);B.rotation.x=Math.PI/2;rig.add(B);const im=new Image();im.onload=()=>{t.image.getContext('2d').drawImage(im,0,0,1904,362);t.needsUpdate=true;K.draw()};im.src='wordmark.svg'}
  const pool=paint(512,512,(c,w)=>{const g=c.createRadialGradient(w/2,w/2,w*.1,w/2,w/2,w/2);g.addColorStop(0,'rgba(14,58,52,0)');g.addColorStop(.45,'rgba(14,58,52,.28)');g.addColorStop(1,'rgba(14,58,52,1)');c.fillStyle=g;c.fillRect(0,0,w,w)});
  for(const[g,m,y,z]of[[new T.PlaneGeometry(500,36.6),rule,-318,-74.9],[new T.RingGeometry(0,2600,64),null,0,-74.6]]){const o=new T.Mesh(g,new T.MeshBasicMaterial({map:m||pool,transparent:true,depthWrite:false,toneMapped:false}));o.position.set(0,y,z);o.renderOrder=m?-2:-1;mats.add(o)}
  key=new T.DirectionalLight(0xfff6ea,2.7);key.position.set(-260,-420,620);key.target.position.set(0,0,120);key.castShadow=true;key.shadow.mapSize.set(2048,2048);Object.assign(key.shadow.camera,{left:-380,right:380,top:380,bottom:-380,near:200,far:1300});key.shadow.radius=5;key.shadow.bias=-.0006;key.shadow.normalBias=.6;rig.add(key,key.target);
  const rim=new T.DirectionalLight(0x9fd0ea,1.1);rim.position.set(420,380,330);rig.add(rim);
  lamp=new T.PointLight(0xf4fbff,0,700,1.1);lamp.position.set(0,-120,370);rig.add(lamp);
  // For looking up from underneath: the plate gives way to a thin outline, and a light comes on below
  below=new T.DirectionalLight(0xffffff,2.6);below.position.set(-160,-260,-420);below.visible=false;rig.add(below,below.target);
  grid0=new T.GridHelper(220,22,0xbfe0d2,0xbfe0d2);grid0.rotation.x=Math.PI/2;grid0.position.z=.02;grid0.material.transparent=true;grid0.material.opacity=.2;grid0.material.depthWrite=false;grid0.visible=false;rig.add(grid0);
  mat=M(0xffffff,{roughness:.46});
  for(const p of[rig,beam,head,bed,spool,...wheels,...fans])join(p);
  tone();reel();label('workbench');
}

// Everything happens on one bench. 'home' and 'show' have the whole printer; 'plate' is just its plate, brought down
// to the bench for working on a model.
export function stand(m){
  K=K||kit();if(!rig){build();env=surroundings(K.R);K.scene.add(rig);K.studio(env);K.watch(side)}
  const was=mode,plate_=m==='plate';mode=m;K.glow(plate_?.8:1.15);K.reach(Math.PI*(plate_?.985:.52));if(!plate_)side(1);K.quiet(m==='show');if(m!=='show')drop();if(was===m)return;
  if(plate_){if(was)K.lift(-bed.position.z);bed.position.z=0}else if(was==='plate'){bed.position.z=N-(pose?.z??PARK);K.lift(bed.position.z)}
  mats.position.z=plate_?-14:0;for(const o of rig.children)if(!o.isLight&&o!==bed&&o!==mats&&o!==key.target&&o!==grid0&&o!==below.target)o.visible=!plate_;if(!plate_)look('stay');else K.draw()}
export const framePlate=()=>K.fly([0,0,0],[190,-370,250]);
const PARK=78; // how far the plate waits below the nozzle
export function home(dx,dy=0,how='whole'){if(how!=='whole')return look(how);look('stay');const k=Math.max(1,1.28/K.aspect());homeAt=[-34+292*k,-930*k,172+710*k];K.fly([-34,0,172],homeAt,[dx,dy])}
// Moves in on the finished wordmark, unless someone has turned the view themselves, and back out again.
let homeAt=null;const near_=(a,b)=>a&&b&&Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2])<4;
export function admire(dx){if(!near_(K.from()[1],homeAt))return false;const k=Math.max(1,1.28/K.aspect());K.fly([2,14,N-50],[2+44*k,14-146*k,N-50+278*k],[dx,0]);return true}
// The spool, and anything printed from it, take the color of the spool that's loaded. Black is lifted a little so it has a shape.
const hue=c=>{const k=new T.Color(c||'#f2c230'),h={};k.getHSL(h);if(h.l<.22)k.setHSL(h.h,h.s*.6,.24);if(h.l>.9)k.setHSL(h.h,h.s,.86);return k};
// Filament wound on the reel: every turn is its own rounded ridge, across the top and up both sides.
function wind(r){const u=spool.userData;if(Math.abs(u.r-r)<.6)return;u.r=r;const w=2.6,X=29.2,n=Math.round(2*X/w),P=[],up=(a,b)=>new T.Vector2(a,b);
  let seed=5;const wob=()=>{seed=(seed*16807)%2147483647;return seed/2147483647-.5};
  const m=Math.max(1,Math.round((r-33)/w)),rh=(r-33)/m,arc=[-1,-.55,0,.55,.96];
  for(let i=0;i<m;i++){const j=wob()*.5;for(const t of arc)P.push(up(33+(i+.5+t/2)*rh,-X-Math.sqrt(1-t*t)*1.05-j*.5))}
  for(let i=0;i<n;i++){const j=wob()*.7;for(const t of arc)P.push(up(r-1+Math.sqrt(1-t*t)*1.15+j*.5,-X+(i+.5+t/2)*(2*X/n)))}
  for(let i=m-1;i>=0;i--){const j=wob()*.5;for(const t of arc)P.push(up(33+(i+.5-t/2)*rh,X+Math.sqrt(1-t*t)*1.05+j*.5))}
  const g=new T.LatheGeometry(P,80);g.rotateZ(-Math.PI/2);u.coil.geometry.dispose();u.coil.geometry=g}
// What's printed on the reel: the material and name of the loaded spool, and a scale for how much is left.
let reeled='';export function reel(sp){if(!reelC)return;const key=sp?[sp.name,sp.material,sp.full].join('|'):'';if(key===reeled&&reeled!=='')return;reeled=key||' ';const c=reelC.getContext('2d'),f='Bahnschrift,"Segoe UI",sans-serif',k=512/95;c.clearRect(0,0,1024,1024);c.save();c.translate(512,512);c.fillStyle='#e6ece8';c.textAlign='center';c.textBaseline='middle';
  const round=(t,R,mid,px,flip)=>{c.font=`600 ${px}px ${f}`;const W=[...t].map(x=>c.measureText(x).width+px*.06),all=W.reduce((a,b)=>a+b,0)/R;let a=mid-(flip?-1:1)*all/2;[...t].forEach((x,i)=>{const h=W[i]/R/2*(flip?-1:1);a+=h;c.save();c.rotate(a);c.translate(0,flip?R:-R);c.fillText(x,0,0);c.restore();a+=h})};
  const kg=sp?(sp.full>=1000?+(sp.full/1000).toFixed(2)+' kg':Math.round(sp.full)+' g'):'1.75 mm';
  for(const q of[0,1]){round((sp?.material||'filament'),30.5*k,q*Math.PI,60);round(kg,30.5*k,q*Math.PI+Math.PI/2,40)}
  if(sp)for(const q of[0,1,2])round(sp.name.slice(0,22),89.6*k,q*TAU/3+TAU/12,30);
  c.fillStyle='rgba(230,236,232,.75)';
  // how full it is, up two of the spokes
  for(const q of[0,1]){c.save();c.rotate(q*Math.PI+TAU/12);for(let i=0;i<=4;i++){const R=(47+i*8.2)*k;c.fillRect(-13,-R,26,3);if(i%2===0){c.font=`600 22px ${f}`;c.fillText(i*25,0,-R-15)}}c.restore()}
  c.restore();reelT.needsUpdate=true}
export function tone(c){spoolMat.color.copy(hue(c))}
// The printer's own name goes on its front.
let named='';export function label(t){if(!plate||t===named)return;named=t;const cv=plate.image,c=cv.getContext('2d');let z=74;do{c.font=`600 ${z}px Bahnschrift,"Segoe UI",sans-serif`;z-=4}while(c.measureText(t).width>1000&&z>26);c.clearRect(0,0,1024,120);c.fillStyle='#e9eeec';c.textBaseline='middle';c.fillText(t,8,62);plate.needsUpdate=true;K.draw()}
function drop(){for(const o of[shell,core,tip])if(o){bed.remove(o);o.geometry.dispose();o.dispose?.()}shell=core=tip=null;tl=ln=aim=null}

// A stroke of plastic: top, sides and ends. The edges are lit as if rounded, so each one reads as a bead.
const bar=()=>{const g=new T.BufferGeometry(),q=.72;g.setAttribute('position',new T.Float32BufferAttribute([0,-.5,0,1,-.5,0,1,.5,0,0,.5,0,0,-.5,-1,1,-.5,-1,1,.5,-1,0,.5,-1,0,-.5,-1,1,-.5,-1,1,.5,-1,0,.5,-1],3));g.setAttribute('normal',new T.Float32BufferAttribute([0,-q,.7,0,-q,.7,0,q,.7,0,q,.7,0,-1,-.15,0,-1,-.15,0,1,-.15,0,1,-.15,0,-.3,-1,0,-.3,-1,0,.3,-1,0,.3,-1],3));g.setIndex([8,10,9,8,11,10,0,1,2,0,2,3,0,4,5,0,5,1,3,2,6,3,6,7,1,5,6,1,6,2,0,3,7,0,7,4]);return g};
// How each kind of line is treated (outside, inside, support, brim, top), and its color when colored by kind.
const BASE=[0,1,2,3,4,0,0,1,1,0],HUES=['#ee7a2e','#f3cf3c','#4fb96b','#8fa9ad','#e24b5b','#3b62e0','#38a3c7','#a8452f','#8d62c9','#5f79d8'];
export const kinds=()=>{if(!ln)return[];const on=new Set();for(let i=6;i<ln.seg.length;i+=7)on.add(ln.seg[i]);return[...on].sort((a,b)=>a-b).map(k=>({name:ROLES[k],color:HUES[k]}))};
const DEEP=90000; // most inside strokes to draw at once
// The outside is drawn for the whole part. The inside is only drawn for the newest layers, because the rest is covered.
export function load(line,o={}){
  drop();tl=line;wide=line.wide||.44;ln=strokes(line);const c=hue(o.color);mat.color.set(0xffffff);spoolMat.color.copy(c);
  const s=ln.seg,n=ln.from.length,tint=(role,z,h)=>{const q=(Math.round(z/h)%2?(byType?.88:line.even?.965:.9):1),t=c.clone();if(byType)return t.set(HUES[role]).multiplyScalar(q);const k=BASE[role];if(k===3)return t.lerp(new T.Color(0x93a6ad),.72).multiplyScalar(.8);if(k===2)return t.set(0x6fa9c4).multiplyScalar(q);if(k===1)return t.multiplyScalar(.6*q);if(k===4)return t.multiplyScalar(q).lerp(new T.Color(0xffffff),.1);return t.multiplyScalar(q)};
  let low=1e9;for(let i=0;i<n;i++)low=Math.min(low,s[i*7+4]);low+=.05;const outs=[],ins=[];for(let i=0;i<n;i++)(BASE[s[i*7+6]]===1&&s[i*7+4]>low?ins:outs).push(i);
  const fill=(m,a,b,list)=>{for(let k=a;k<b;k++){const i=list[k]*7;m.setMatrixAt(k-a,lay(s[i],s[i+1],s[i+2],s[i+3],s[i+4],s[i+5]));m.setColorAt(k-a,tint(s[i+6],s[i+4],s[i+5]))}m.instanceMatrix.needsUpdate=true;if(m.instanceColor)m.instanceColor.needsUpdate=true};
  shell=new T.InstancedMesh(bar(),mat,Math.max(outs.length,1));fill(shell,0,outs.length,outs);shell.userData={list:Uint32Array.from(outs)};
  core=new T.InstancedMesh(bar(),mat,Math.max(1,Math.min(ins.length,line.deep||DEEP)));core.userData={list:Uint32Array.from(ins),a:-1,b:-1,fill};
  shell.castShadow=outs.length<120000;for(const m of[shell,core]){m.receiveShadow=true;m.frustumCulled=false;bed.add(m)}
  tip=new T.InstancedMesh(bar(),mat,1);tip.receiveShadow=true;tip.frustumCulled=false;bed.add(tip);tip.userData={tint};
  let a=1e9,b=-1e9,cc=1e9,d=-1e9,h=0;for(let i=0;i<n;i++){const k=i*7;if(s[k+6]===3)continue;a=Math.min(a,s[k+2]);b=Math.max(b,s[k+2]);cc=Math.min(cc,s[k+3]);d=Math.max(d,s[k+3]);h=Math.max(h,s[k+4])}
  line.tall=h;line.box=n&&b>a?{x:(a+b)/2,y:(cc+d)/2,r:Math.max(b-a,d-cc,h,15)}:{x:0,y:0,r:60};last='';line.drawn={outside:outs.length,inside:ins.length,pieces:line.seg.length/7}}
// How many strokes on a list are finished, given how many pieces of the file are.
function upto(list,done){let lo=0,hi=list.length;while(lo<hi){const m=(lo+hi)>>1;ln.to[list[m]]<=done?lo=m+1:hi=m}return lo}
let wide=.44;
function lay(x0,y0,x1,y1,z,h){const l=Math.hypot(x1-x0,y1-y0)||.001,c=(x1-x0)/l,s=(y1-y0)/l,w=wide;return m4.set(c*(l+w*.3),-s*w,0,x0-c*w*.15,s*(l+w*.3),c*w,0,y0-s*w*.15,0,0,h,z,0,0,0,1)}

export function look(how){K=K||kit();const b=tl?.box||{x:0,y:0,r:60},near=how!=='whole'&&how!=='stay';
  for(const m of ghost){m.transparent=near;m.opacity=near?.16:1;m.depthWrite=!near;m.needsUpdate=true}for(const o of hide)o.visible=!near;if(cable)cable.visible=!near;head?.traverse(o=>{if(o.isMesh&&o.material!==glow)o.castShadow=!near});beam?.traverse(o=>{if(o.isMesh&&ghost.includes(o.material))o.castShadow=!near});aim=null;
  if(how==='close'){const d=Math.max(95,b.r*1.75);K.view([b.x,b.y,N-6],[b.x+d*.42,b.y-d*.86,N+d*.6])}
  else if(how==='follow'){const p=pose||{x:0,y:0};aim={x:p.x,y:p.y};K.view([p.x,p.y,N-3],[p.x+34,p.y-62,N+46])}
  else if(how==='whole')home(0,-20);else K.draw()}

// Shows everything laid down before piece n.
function grown(n){shell.count=upto(shell.userData.list,n);
    const u=core.userData,e=upto(u.list,n);if(e<u.b||e>u.b||u.a<0){const cap=core.instanceMatrix.count;let a=Math.max(0,e-cap);if(u.a>=0&&e>=u.a&&e-u.a<=cap){}else{const back=Math.max(0,e-Math.floor(cap*.6));u.a=cap>=u.list.length?0:back;u.fill(core,u.a,Math.min(u.list.length,u.a+cap),u.list)}u.b=e}core.count=Math.max(0,e-u.a);}
// The sliced part on the plate, up to a layer, for looking it over from any side.
export function preview(line,o){byType=!!o.byType;K.glow(.72);load(line,o);byType=false;if(o.frame){const b=line.box,h=line.tall||20,d=Math.max(60,Math.max(b.r,h)*3);K.fly([b.x,b.y,h/2],[b.x+d*.42,b.y-d*.78,h/2+d*.55],lifted=[0,-52])}}
export function upTo(n){if(!tl)return;grown(tl.first[Math.min(n,tl.first.length-1)]??1e12);tip.visible=false;K.draw()}
// Flips the view between the top and the underside of whatever is on the plate.
export function flip(){const[t,c]=K.from();K.fly(t,[c[0],c[1],2*t[2]-c[2]-(under?-6:6)],tl?lifted:[0,0])}
let lifted=[0,0];
export const isUnder=()=>under;let told=null;export const onFlip=f=>told=f;
function side(z){const u=mode==='plate'&&z<-1;if(u===under)return;under=u;for(const o of bed.children)if(o!==shell&&o!==core&&o!==tip)o.visible=!u;mats.visible=!u;below.visible=u;grid0.visible=u;told?.(u)}

const ARCH=620; // how high the feed tube loops, to pass over the frame
const MOUTH=306; // where the feed tube starts, above the reel
let roll=0,pose=null,when=0;
export function place(t,s={}){
  if(!rig)return;let x=0,y=60,z=s.active===false?PARK:pose?.z??0,p=null;const now=performance.now(),dt=Math.min(.1,(now-when)/1000);when=now;
  if(tl&&s.active!==false){p=at(tl,t);x=p.x;y=p.y;z=p.z}
  x=Math.max(-118,Math.min(118,x));y=Math.max(-118,Math.min(118,y));if(s.away){const k=s.away*s.away*(3-2*s.away);x+=(0-x)*k;y+=(108-y)*k;z+=46*k}const was=pose;pose={x,y,z};
  beam.position.y=y+38;head.position.x=x;bed.position.z=N-z;
  // The belts run with the pulleys, and one side of each loop runs back the other way.
  if(was)belts.forEach((p,i)=>{const d=((i<1?1:-1)*(x-was.x)+(y-was.y))/BELT;p[0].offset.x+=d;p[1].offset.x-=d;p[2].offset.x-=d;p[3].offset.x-=d});
  if(was)wheels.forEach((w,i)=>w.rotation.z+=((i<2?1:-1)*(x-was.x)+(y-was.y))/9);
  if(shell){const n=p?p.done:0;grown(n);
    tip.visible=!!(p&&p.printing&&p.u>0);if(tip.visible){let lo=0,hi=ln.from.length-1;while(lo<hi){const m=(lo+hi+1)>>1;ln.from[m]<=n?lo=m:hi=m-1}const q=lo*7,sg=ln.seg;if(sg[q]===undefined)tip.visible=false;else{tip.setMatrixAt(0,lay(sg[q],sg[q+1],p.x,p.y,sg[q+4],sg[q+5]));tip.setColorAt(0,tip.userData.tint(sg[q+6],sg[q+4],sg[q+5]));tip.instanceMatrix.needsUpdate=true;tip.instanceColor.needsUpdate=true}}}
  const hot=Math.max(0,Math.min(1,((s.nozzle??(s.active===false?20:220))-60)/180));glow.emissiveIntensity=hot*.16;
  strip.material.emissiveIntensity=s.light?2.2:0;lamp.intensity=s.light?160:0;if(!s.still||hot>.5)for(const f of fans)f.rotation.y+=dt*(s.still?5:16);led.material.emissive.set(s.still?0xffc526:0x5fe08a);
  if(p?.printing&&!s.still)roll-=dt*.24;spool.rotation.x=roll;const fill=Math.max(.05,Math.min(1,s.spool??.7)),r=32+58*fill;wind(r);
  if(cable.visible){const hx=x,hy=y+4,u=cable.userData,V=(a,b,c)=>new T.Vector3(a,b,c);u.strand.scale.y=MOUTH-190;u.strand.position.set(-238,46-r,(MOUTH+190)/2);u.collar.position.set(-238,46-r,MOUTH+2);u.feed.geometry.dispose();u.feed.geometry=new T.TubeGeometry(new T.CubicBezierCurve3(V(-238,46-r,MOUTH),V(-238,46-r,ARCH),V(hx-40,hy,ARCH),V(hx-10,hy-6,N+86)),64,1.9,10);u.loom.geometry.dispose();u.loom.geometry=new T.TubeGeometry(new T.CubicBezierCurve3(V(60,182,TOP+9),V(60,200,560),V(hx+30,hy+40,560),V(hx+15,hy+12,N+84)),36,4,8)}
  const idle=s.share==null,pct=Math.round((s.share||0)*100),txt=[s.title,s.line,pct,s.nozzleText,s.still,idle].join('|');if(txt!==last){last=txt;const c=sctx,f='Bahnschrift,"Segoe UI",sans-serif';c.fillStyle='#0a201d';c.fillRect(0,0,768,400);screen.needsUpdate=true;c.textBaseline='middle';
    if(idle){c.textAlign='left';c.fillStyle='#eef4f2';let z=108;do{c.font=`600 ${z}px ${f}`;z-=6}while(c.measureText(s.title||'').width>660&&z>40);c.fillText(s.title||'',54,124);c.fillStyle='#a2b9b0';z=44;do{c.font=`${z}px ${f}`;z-=2}while(c.measureText(s.line||'').width>656&&z>24);c.fillText(s.line||'',56,212);c.fillStyle='#f2c230';c.fillRect(56,262,656,4);c.fillStyle='#ffb27a';c.font='600 52px '+f;c.fillText(s.nozzleText||'',56,324)}else{
    c.lineCap='round';c.lineWidth=30;c.strokeStyle='#22363e';c.beginPath();c.arc(186,200,120,0,TAU);c.stroke();if(pct>0){c.strokeStyle='#ffc526';c.beginPath();c.arc(186,200,120,-Math.PI/2,-Math.PI/2+TAU*Math.min(1,s.share));c.stroke()}
    c.fillStyle='#eef4f2';c.textAlign='center';c.textBaseline='middle';c.font='600 76px '+f;c.fillText(pct+'%',186,206);c.textAlign='left';c.font='600 50px '+f;c.fillText((s.title||'').slice(0,17),358,118);c.fillStyle='#a3b8be';c.font='38px '+f;c.fillText((s.line||'').slice(0,22),358,184);c.fillStyle='#22363e';c.fillRect(358,232,372,3);c.fillStyle='#ff9a5c';c.font='600 40px '+f;c.fillText(s.nozzleText||'',358,288)}}
  if(aim){const f=s.still?1:.1,dx=(x-aim.x)*f,dy=(y-aim.y)*f;aim.x+=dx;aim.y+=dy;K.shift(dx,dy)}
  K.draw()}
export const ease=()=>{K?.ease();if(key){key.castShadow=false}};
export const drawn=()=>tl?.drawn;
export const touched=()=>!!K?.touched();
