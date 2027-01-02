// What a line is for. The numbers index ROLES.
export const ROLES=['Outer wall','Inner wall','Support','Brim and priming','Top surface','Overhang','Bridge','Sparse infill','Solid infill','Bottom surface'];
const KIND={'Outer wall':0,'Inner wall':1,Support:2,'Support interface':2,'Support transition':2,Brim:3,Skirt:3,Custom:3,'Prime tower':3,'Top surface':4,Ironing:4,'Overhang wall':5,Bridge:6,'Internal Bridge':6,'Internal bridge':6,'Sparse infill':7,'Internal solid infill':8,'Gap infill':8,'Bottom surface':9};

// Reads a print file into a timeline: where the nozzle is at every moment, and which layer that is.
export function timeline(text,seconds){
  const X=[],Y=[],Z=[],TM=[],EX=[],SEG=[],starts=[],LAY=[];let x=0,y=0,z=0,f=3000,t=0,acc=5000,rel=false,erel=false,le=0,out=0,h=.2,lz=0,kind=1,count=0,i=0;const n=text.length;
  let type=3;
  X.push(0);Y.push(0);Z.push(0);TM.push(0);EX.push(0);
  while(i<n){let j=text.indexOf('\n',i);if(j<0)j=n;const l=text.slice(i,j);i=j+1;const c=l.charCodeAt(0);
    if(c===59){if(l.startsWith(';TYPE:'))type=KIND[l.slice(6).trim()]??8;else if(l.startsWith(';LAYER_CHANGE')){starts.push(t);LAY.push(count)}else if(l.startsWith(';Z:')){const v=parseFloat(l.slice(3));if(v>lz)h=v-lz;lz=v}continue}
    if(c===77){if(l.startsWith('M83'))erel=true;else if(l.startsWith('M82'))erel=false;else if(l.startsWith('M204')){const m=/[SP](\d+)/.exec(l);if(m&&+m[1]>0)acc=+m[1]}continue}
    if(c===83){const m=/ACCEL=(\d+)/.exec(l);if(m&&+m[1]>0)acc=+m[1];continue}
    if(c!==71)continue;
    if(l.startsWith('G90')){rel=false;continue}if(l.startsWith('G91')){rel=true;continue}if(l.startsWith('G92')){const m=/E(-?[\d.]+)/.exec(l);if(m)le=+m[1];continue}
    if(l.startsWith('G4 ')){const m=/([PS])(\d+\.?\d*)/.exec(l);if(m)t+=m[1]==='P'?m[2]/1000:+m[2];continue}
    if(!/^G[0-3]\s/.test(l))continue;
    let nx=x,ny=y,nz=z,e=null;const q=l.indexOf(';'),s=q<0?l:l.slice(0,q);
    for(const w of s.split(/\s+/)){const v=parseFloat(w.slice(1));if(Number.isNaN(v))continue;const k=w[0];if(k==='X')nx=rel?x+v:v;else if(k==='Y')ny=rel?y+v:v;else if(k==='Z')nz=rel?z+v:v;else if(k==='E')e=v;else if(k==='F'&&v>0)f=v}
    let de=0;if(e!==null){de=erel?e:e-le;if(!erel)le=e}
    const d=Math.hypot(nx-x,ny-y,nz-z),v=f/60;t+=d>0?Math.max(d/v,2*Math.sqrt(d/acc)):Math.abs(de)/v;if(de>0)out+=de;
    if(d>0){if(de>0&&(nx!==x||ny!==y)){SEG.push(x,y,nx,ny,nz,h,type);count++}X.push(nx);Y.push(ny);Z.push(nz);TM.push(t);EX.push(count);x=nx;y=ny;z=nz}}
  LAY.push(count);const k=seconds>0&&t>0?seconds/t:1,time=Float64Array.from(TM,v=>v*k),layers=starts.map(v=>v*k);
  return{x:Float32Array.from(X),y:Float32Array.from(Y),z:Float32Array.from(Z),time,count:Uint32Array.from(EX),seg:Float32Array.from(SEG),layers,first:Uint32Array.from(LAY),total:t*k,filament:out}}

// Joins runs of tiny, nearly straight pieces, so a big plate can be drawn as solid lines.
export function strokes(tl){
  const s=tl.seg,n=s.length/7,A=[],from=[],to=[],near=n>5e5?.09:.04;let i=0;
  while(i<n){const a=i*7,k=s[a+6],z=s[a+4];let j=i,ex=s[a+2],ey=s[a+3];const dx=ex-s[a],dy=ey-s[a+1],l=Math.hypot(dx,dy)||1,ux=dx/l,uy=dy/l;
    while(j+1<n){const b=(j+1)*7;if(s[b+6]!==k||s[b+4]!==z||s[b]!==ex||s[b+1]!==ey)break;const px=s[b+2]-s[a],py=s[b+3]-s[a+1],along=px*ux+py*uy,off=Math.abs(px*uy-py*ux);if(off>near||along<=(ex-s[a])*ux+(ey-s[a+1])*uy||along>25)break;j++;ex=s[b+2];ey=s[b+3]}
    A.push(s[a],s[a+1],ex,ey,z,s[a+5],k);from.push(i);to.push(j+1);i=j+1}
  return{seg:Float32Array.from(A),from:Uint32Array.from(from),to:Uint32Array.from(to)}}

export function at(tl,t){ // the move under way at time t, and how far through it is
  const a=tl.time;let lo=0,hi=a.length-1;t=Math.min(Math.max(t,0),a[hi]);while(hi-lo>1){const m=(lo+hi)>>1;a[m]<=t?lo=m:hi=m}
  const d=a[hi]-a[lo],u=d>0?Math.min(1,(t-a[lo])/d):1,mix=k=>tl[k][lo]+(tl[k][hi]-tl[k][lo])*u;
  return{i:lo,u,x:mix('x'),y:mix('y'),z:mix('z'),done:tl.count[lo],printing:tl.count[hi]>tl.count[lo]}}

export function layerAt(tl,t){let lo=0,hi=tl.layers.length;while(lo<hi){const m=(lo+hi)>>1;tl.layers[m]<=t?lo=m+1:hi=m}return lo}

// Keeps the picture in step with the real printer. The printer says which layer it's on, and this
// moves through that layer at the pace the file predicts, waiting at its end if it gets ahead.
export class Follow{
  constructor(tl){this.tl=tl;this.t=0;this.goal=0;this.end=0;this.rate=1;this.moving=false;this.layer=null;this.since=0;this.first=true;this.held=false}
  report(s,now){
    const tl=this.tl,on=s.state==='printing',n=tl.layers.length;this.moving=on;
    if(s.state==='completed'){this.goal=this.end=tl.total;this.moving=true;return}
    if(s.state==='heating'&&!this.first){this.first=true;this.layer=null;this.since=0;this.rate=1} // it wasn't the real start after all
    if(!on&&!/^paus/.test(s.state)){if(this.first){this.t=0;this.goal=this.end=0;this.held=s.state==='heating'}return}
    const speed=(s.speed>=10?s.speed:100)/100;
    // Watched from the start: it opens with the purge lines, which come before the first layer.
    if(s.layer>1||this.first&&s.hotFor==null)this.held=false;const lay=s.layer>0?s.layer:this.held?1:0;if(lay>0&&s.layers>0&&n){
      // Some firmware counts differently from the file, so go by the share of the print when the totals disagree.
      const L=Math.min(n,Math.max(1,Math.abs(s.layers-n)<=1||lay===1?lay:Math.round(lay/s.layers*n))),a=this.held&&L===1?0:tl.layers[L-1],b=tl.layers[L]??tl.total;
      if(this.first){this.goal=this.t=this.held&&L===1?Math.min(b,s.hotFor||0):Math.min(b,Math.max(a,(s.progress||0)*tl.total))} // seen from the start, so begin at the beginning
      else if(L!==this.layer){if(this.layer&&L===this.layer+1&&this.since){const took=(now-this.since)/1000,plan=tl.layers[L-1]-tl.layers[L-2];if(took>3&&plan>3)this.rate=Math.min(3,Math.max(.3,this.rate*.6+plan/took*.4))}this.goal=Math.max(a,Math.min(b,this.goal))}
      if(L!==this.layer){this.since=this.layer===null?0:now;this.layer=L}
      this.end=b;if(this.goal<a)this.goal=a;if(this.goal>b)this.goal=b;this.speed=speed*this.rate}
    else{const p=Math.min(1,Math.max(0,s.progress||0))*tl.total,slack=Math.max(20,tl.total*.012);if(this.first||Math.abs(this.goal-p)>slack)this.goal=p;if(this.first)this.t=p;this.end=Math.min(tl.total,p+slack);this.speed=speed}
    this.first=false}
  step(dt){
    if(this.moving)this.goal=Math.min(this.end,this.goal+dt*(this.speed||1));
    const gap=this.goal-this.t;if(Math.abs(gap)<.02)this.t=this.goal;else{const pace=this.moving?dt*(this.speed||1):0;this.t+=gap>0?Math.min(gap,Math.max(pace,gap*Math.min(1,dt*1.5))):Math.max(gap,-Math.max(pace,-gap*Math.min(1,dt*1.5)))}
    return this.t}
}
