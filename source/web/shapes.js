// Small shapes shared by the design worker and its tests: numbers, letters and the shape tree.
export function calc(src,vars){
  if(typeof src==='number'){if(!Number.isFinite(src))throw Error('a number is missing');return src}
  if(typeof src!=='string'||src.length>400)throw Error('a size must be a number or a formula');
  let i=0;const s=src,F={min:Math.min,max:Math.max,abs:Math.abs,sqrt:Math.sqrt,floor:Math.floor,ceil:Math.ceil,round:Math.round,sin:d=>Math.sin(d*Math.PI/180),cos:d=>Math.cos(d*Math.PI/180),tan:d=>Math.tan(d*Math.PI/180),asin:x=>Math.asin(x)*180/Math.PI,acos:x=>Math.acos(x)*180/Math.PI,atan2:(y,x)=>Math.atan2(y,x)*180/Math.PI};
  const ws=()=>{while(s[i]===' ')i++},eat=c=>{ws();if(s[i]===c){i++;return true}return false},bad=()=>{throw Error(`"${src}" isn't a formula this app can read`)};
  let deep=0;
  const atom=()=>{if(++deep>60)bad();ws();let v;if(eat('(')){v=sum();if(!eat(')'))bad()}else if(eat('-'))v=-power();else if(eat('+'))v=power();else{let m=/^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i.exec(s.slice(i));if(m){i+=m[0].length;v=+m[0]}else{m=/^[A-Za-z_]\w*/.exec(s.slice(i));if(!m)bad();i+=m[0].length;const n=m[0];if(eat('(')){const f=Object.hasOwn(F,n)?F[n]:bad(),a=[];if(!eat(')')){do a.push(sum());while(eat(','));if(!eat(')'))bad()}v=f(...a)}else if(Object.hasOwn(vars,n))v=vars[n];else if(n==='pi')v=Math.PI;else throw Error(`"${n}" isn't one of the design's sizes`)}}deep--;return v};
  const power=()=>{const b=atom();return eat('^')?Math.pow(b,power()):b},mul=()=>{let v=power();for(;;){if(eat('*'))v*=power();else if(eat('/'))v/=power();else return v}},sum=()=>{let v=mul();for(;;){if(eat('+'))v+=mul();else if(eat('-'))v-=mul();else return v}};
  const v=sum();ws();if(i<s.length)bad();if(!Number.isFinite(v))throw Error(`"${src}" doesn't come out as a number`);return v}

export function outline(font,text,size){ // polygons for a line of text, centered on 0,0
  const k=size/(font.resolution*.72),out=[];let x=0;
  for(const ch of String(text).slice(0,60)){const g=font.glyphs[ch]||font.glyphs['?'];if(!g)continue;if(g.o){const t=g.o.split(' ');let p=null,i=0,cx=0,cy=0;const N=()=>+t[i++];
      while(i<t.length){const c=t[i++];if(c==='m'){if(p)out.push(p);cx=N();cy=N();p=[[x+cx,cy]]}else if(c==='l'){cx=N();cy=N();p.push([x+cx,cy])}
        else if(c==='q'){const ex=N(),ey=N(),ax=N(),ay=N();for(let j=1;j<=6;j++){const u=j/6,w=1-u;p.push([x+w*w*cx+2*w*u*ax+u*u*ex,w*w*cy+2*w*u*ay+u*u*ey])}cx=ex;cy=ey}
        else if(c==='b'){const ex=N(),ey=N(),ax=N(),ay=N(),bx=N(),by=N();for(let j=1;j<=8;j++){const u=j/8,w=1-u;p.push([x+w*w*w*cx+3*w*w*u*ax+3*w*u*u*bx+u*u*u*ex,w*w*w*cy+3*w*w*u*ay+3*w*u*u*by+u*u*u*ey])}cx=ex;cy=ey}}
      if(p)out.push(p)}x+=g.ha}
  const h=font.resolution*.72;return out.map(p=>{const q=p.map(([a,b])=>[(a-x/2)*k,(b-h/2)*k]);const a=q[0],b=q.at(-1);if(q.length>3&&Math.hypot(a[0]-b[0],a[1]-b[1])<1e-6)q.pop();return q}).filter(p=>p.length>2)}

export function build(w,design,values,extra={}){ // extra: {model:{verts}, font}
  const {Manifold,CrossSection}=w,vars={};
  for(const p of design.params||[]){if(!/^[A-Za-z_]\w{0,30}$/.test(p.key))throw Error('a size has a name this app can\'t use');const v=values?.[p.key]??p.value;vars[p.key]=calc(v,vars)}
  let count=0;const n=(x,d)=>x===undefined||x===null?d:calc(x,vars),v3=(a,d)=>{if(a===undefined||a===null)return d;if(!Array.isArray(a))return[n(a),n(a),n(a)];if(a.length!==3)throw Error('a position needs three numbers');return a.map(x=>calc(x,vars))};
  const pos=(x,what)=>{if(!(x>0))throw Error(`${what} has to be more than 0`);if(x>2000)throw Error(`${what} is too big`);return x};
  const seg=d=>Math.max(24,Math.min(160,Math.ceil(d*3.2/4)*4)),tick=()=>{if(++count>4000)throw Error('the design has too many pieces')};
  const kids=(t,f)=>{const c=t.children||t.shapes||(t.child?[t.child]:[]);if(!Array.isArray(c)||!c.length)throw Error(`"${t.op}" has nothing inside it`);return c.map(f)};
  const rrect=(a,b,r)=>{r=Math.min(r,a/2-1e-3,b/2-1e-3);const s=CrossSection.square([a,b],true);return r>0?CrossSection.square([a-2*r,b-2*r],true).offset(r,'Round',2,seg(r*2)):s};
  const flat=t=>{tick();if(!t||typeof t!=='object')throw Error('a flat shape is missing');let c;
    switch(t.op){case'circle':{const d=pos(t.r!==undefined?2*n(t.r):n(t.d),'A circle');c=CrossSection.circle(d/2,n(t.sides,seg(d)));break}
      case'rect':{const a=pos(n(t.w??t.size?.[0]),'A width'),b=pos(n(t.h??t.size?.[1]),'A height');c=rrect(a,b,n(t.round,0));break}
      case'polygon':{if(!Array.isArray(t.points)||t.points.length<3||t.points.length>600)throw Error('a polygon needs at least three points');c=CrossSection.nonZero([t.points.map(p=>[n(p[0]),n(p[1])])]);break}
      case'text':{if(!extra.font)throw Error('letters aren\'t available');const o=outline(extra.font,String(t.text??'').replace('{label}',()=>design.text?.value??''),pos(n(t.size,10),'The letter size'));if(!o.length)throw Error('the text is empty');c=CrossSection.evenOdd(o);if(t.width!==undefined){const b=c.bounds(),x=b.max[0]-b.min[0],m=pos(n(t.width),'The text width');if(x>m)c=c.scale(m/x)}break}
      case'offset':{const k=kids(t,flat);c=CrossSection.union(k).offset(n(t.by??t.d),t.corners==='sharp'?'Miter':'Round',2,64);break}
      case'union':c=CrossSection.union(kids(t,flat));break;case'difference':c=CrossSection.difference(kids(t,flat));break;case'intersection':c=CrossSection.intersection(kids(t,flat));break;case'hull':c=CrossSection.hull(kids(t,flat));break;
      default:throw Error(`"${t.op}" isn't a flat shape this app knows`)}
    if(t.scale!==undefined){const s=Array.isArray(t.scale)?[n(t.scale[0]),n(t.scale[1])]:n(t.scale);c=c.scale(s)}if(t.mirror)c=c.mirror([n(t.mirror[0]),n(t.mirror[1])]);if(t.rotate!==undefined)c=c.rotate(n(Array.isArray(t.rotate)?t.rotate[2]??t.rotate[0]:t.rotate));if(t.at)c=c.translate([n(t.at[0]),n(t.at[1])]);
    if(t.repeat){const k=reps(t.repeat),all=[];for(let i=0;i<k;i++){if(t.repeat.step)all.push(c.translate([n(t.repeat.step[0])*i,n(t.repeat.step[1])*i]));else all.push(c.rotate(n(t.repeat.angle,360/k)*i))}c=CrossSection.union(all)}return c};
  const reps=r=>{const k=Math.round(n(r.count,1));if(k<1||k>400)throw Error('a repeat can make 1 to 400 copies');count+=k;return k};
  const solid=t=>{tick();if(!t||typeof t!=='object')throw Error('a shape is missing');let m;
    switch(t.op){
      case'box':{const s=v3(t.size,null);if(!s)throw Error('a box needs a size');s.forEach(x=>pos(x,'A box side'));const r=n(t.round,0),e=Math.min(n(t.round_all,0),...s.map(x=>x/2-1e-3));
        if(e>0){const b=Manifold.sphere(e,Math.min(64,seg(e*2))),q=[];for(const x of[-1,1])for(const y of[-1,1])for(const z of[-1,1])q.push(b.translate([x*(s[0]/2-e),y*(s[1]/2-e),z*(s[2]/2-e)]));m=Manifold.hull(q)}
        else m=r>0?rrect(s[0],s[1],r).extrude(s[2],0,0,[1,1],true):Manifold.cube(s,true);if(!t.center)m=m.translate([0,0,s[2]/2]);break}
      case'cylinder':{const h=pos(n(t.h),'A cylinder height'),d=n(t.d,t.r!==undefined?2*n(t.r):undefined),d2=n(t.d2,d);if(d===undefined)throw Error('a cylinder needs a diameter');if(d<0||d2<0||!(d+d2>0))throw Error('a cylinder diameter has to be more than 0');const s=n(t.sides,seg(Math.max(d,d2)));m=d>0?Manifold.cylinder(h,d/2,d2/2,s,!!t.center):Manifold.cylinder(h,d2/2,0,s,!!t.center).mirror([0,0,1]).translate([0,0,t.center?0:h]);break}
      case'sphere':{const d=pos(n(t.d,t.r!==undefined?2*n(t.r):undefined),'A sphere');m=Manifold.sphere(d/2,seg(d));break}
      case'extrude':{const h=pos(n(t.h),'A thickness'),tw=n(t.twist,0),st=t.scale_top===undefined?[1,1]:Array.isArray(t.scale_top)?t.scale_top.map(x=>n(x)):[n(t.scale_top),n(t.scale_top)];m=flat(t.shape||t.child||t.children?.[0]).extrude(h,tw||st[0]!==1||st[1]!==1?Math.max(8,Math.min(200,Math.ceil(Math.abs(tw)/4))):0,tw,st,!!t.center);break}
      case'revolve':m=flat(t.shape||t.child||t.children?.[0]).revolve(128,n(t.angle,360));break;
      case'model':if(!extra.model)throw Error('the original model isn\'t available');m=extra.model;break;
      case'union':m=Manifold.union(kids(t,solid));break;case'difference':m=Manifold.difference(kids(t,solid));break;case'intersection':m=Manifold.intersection(kids(t,solid));break;case'hull':m=Manifold.hull(kids(t,solid));break;
      default:throw Error(`"${t.op}" isn't a shape this app knows`)}
    if(t.scale!==undefined)m=m.scale(Array.isArray(t.scale)?v3(t.scale):n(t.scale));if(t.mirror)m=m.mirror(v3(t.mirror));if(t.rotate)m=m.rotate(v3(t.rotate));if(t.at)m=m.translate(v3(t.at));
    if(t.repeat){const k=reps(t.repeat),all=[],r=t.repeat,ax=Array.isArray(r.axis)?v3(r.axis):{x:[1,0,0],y:[0,1,0],z:[0,0,1]}[r.axis||'z'];for(let i=0;i<k;i++){if(r.step){const s=v3(r.step);all.push(m.translate(s.map(x=>x*i)))}else all.push(m.rotate(ax.map(x=>x*n(r.angle,360/k)*i)))}m=Manifold.union(all)}return m};
  const m=solid(design.tree);if(m.isEmpty())throw Error('nothing is left of the shape. A cut may be removing all of it');
  return m}

// Welds a loose triangle list, then turns every face the same way out. Many downloaded files need it.
function mend(v){const key=new Map(),idx=[],pts=[];for(let i=0;i<v.length;i+=3){const k=Math.round(v[i]*2e3)+','+Math.round(v[i+1]*2e3)+','+Math.round(v[i+2]*2e3);let a=key.get(k);if(a===undefined){a=pts.length/3;key.set(k,a);pts.push(v[i],v[i+1],v[i+2])}idx.push(a)}
  const seen=new Set(),tri=[];for(let i=0;i<idx.length;i+=3){const[a,b,c]=[idx[i],idx[i+1],idx[i+2]];if(a===b||b===c||a===c)continue;const k=[a,b,c].sort((x,y)=>x-y).join();if(seen.has(k))continue;seen.add(k);tri.push([a,b,c])}
  const N=pts.length/3+1,edges=new Map();tri.forEach((t,i)=>{for(let e=0;e<3;e++){const a=t[e],b=t[(e+1)%3],k=Math.min(a,b)*N+Math.max(a,b);let l=edges.get(k);if(!l)edges.set(k,l=[]);l.push(i)}});
  const done=new Uint8Array(tri.length);for(let s0=0;s0<tri.length;s0++){if(done[s0])continue;const part=[s0];done[s0]=1;for(let q=0;q<part.length;q++){const t=tri[part[q]];for(let e=0;e<3;e++){const a=t[e],b=t[(e+1)%3];const l=edges.get(Math.min(a,b)*N+Math.max(a,b));if(l.length!==2)continue;const o=l[0]===part[q]?l[1]:l[0];if(done[o])continue;const u=tri[o];for(let f=0;f<3;f++)if(u[f]===a&&u[(f+1)%3]===b){u.reverse();break}done[o]=1;part.push(o)}}
    let vol=0;for(const i of part){const[a,b,c]=tri[i].map(x=>x*3);vol+=pts[a]*(pts[b+1]*pts[c+2]-pts[b+2]*pts[c+1])-pts[a+1]*(pts[b]*pts[c+2]-pts[b+2]*pts[c])+pts[a+2]*(pts[b]*pts[c+1]-pts[b+1]*pts[c])}if(vol<0)for(const i of part)tri[i].reverse()}
  return[new Float32Array(pts),new Uint32Array(tri.flat())]}

export function toMesh(w,verts){const n=verts.length/3,t=new Uint32Array(n);for(let i=0;i<n;i++)t[i]=i;
  try{const m=new w.Mesh({numProp:3,vertProperties:verts,triVerts:t});m.merge();return new w.Manifold(m)}catch{}
  try{const[p,q]=mend(verts);const m=new w.Mesh({numProp:3,vertProperties:p,triVerts:q});m.merge();return new w.Manifold(m)}catch{throw Error('This model has gaps or crossing faces, so it can\'t be reshaped here. Repair it first, for example with Windows 3D Builder, then add it again.')}}

export function toSTL(m){const g=m.getMesh(),n=g.numTri,b=new ArrayBuffer(84+50*n),d=new DataView(b),p=g.vertProperties,k=g.numProp;d.setUint32(80,n,true);
  for(let i=0;i<n;i++){let o=84+i*50+12;for(let j=0;j<3;j++){const v=g.triVerts[i*3+j]*k;for(let c=0;c<3;c++,o+=4)d.setFloat32(o,p[v+c],true)}}return b}
