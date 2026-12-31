// What the printer on the first screen does while the real one has nothing to do: it prints the app's name,
// slowly, standing up on the plate. It's only a picture. Nothing here is ever sent to the printer.
import {outline} from './shapes.js';
import {timeline} from './timeline.js';

const WIDE=156,DEEP=7,LAYER=.7,LINE=1.15,LONG=540; // mm, mm, mm, mm, seconds
const AT=[-14,-66]; // toward the front left, where no post is in the way
let made=null;
export function wordmark(){return made??=fetch('letters.json').then(r=>r.json()).then(font=>{
  const polys=outline(font,'workbench',30);let a=1e9,b=-1e9,lo=1e9,hi=-1e9;for(const p of polys)for(const[x,y]of p){a=Math.min(a,x);b=Math.max(b,x);lo=Math.min(lo,y);hi=Math.max(hi,y)}
  const s=WIDE/(b-a),n=Math.round((hi-lo)*s/LAYER),out=['G90','M83','G1 X-86 Y60 Z6 F9000'];let e=0;
  const go=(x,y)=>out.push(`G0 X${(x+AT[0]).toFixed(2)} Y${(y+AT[1]).toFixed(2)} F9000`),line=(x,y)=>out.push(`G1 X${(x+AT[0]).toFixed(2)} Y${(y+AT[1]).toFixed(2)} E1 F1500`);
  for(let i=0;i<n;i++){
    // Where this height cuts the letters: ink starts and stops at each crossing.
    const y=lo+(i+.5)*LAYER/s,cut=[];for(const p of polys)for(let k=0;k<p.length;k++){const[x0,y0]=p[k],[x1,y1]=p[(k+1)%p.length];if(y0<=y!==y1<=y)cut.push((x0+(y-y0)/(y1-y0)*(x1-x0)-(a+b)/2)*s)}
    cut.sort((p,q)=>p-q);const z=(i+1)*LAYER;out.push(';LAYER_CHANGE',`;Z:${z.toFixed(2)}`,`G0 Z${z.toFixed(2)} F600`);
    let runs=[];for(let k=0;k+1<cut.length;k+=2)if(cut[k+1]-cut[k]>.5)runs.push([cut[k]+LINE/2,Math.max(cut[k]+LINE/2+.05,cut[k+1]-LINE/2)]);if(i%2)runs=runs.reverse().map(([p,q])=>[q,p]);
    const d=DEEP/2-LINE/2;for(const[p,q]of runs){out.push(';TYPE:Outer wall');go(p,-d);line(q,-d);line(q,d);line(p,d);line(p,-d);out.push(';TYPE:Top surface');for(let v=-d+LINE,f=0;v<d-LINE/2;v+=LINE,f++){const m=f%2?q:p,o=f%2?p:q;go(m,v);line(o,v)}}}
  const tl=timeline(out.join('\n'),LONG);tl.wide=LINE;return tl})}
