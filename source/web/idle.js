// What the printer on the first screen does while the real one has nothing to do: it prints the app's name,
// slowly, standing up on the plate. It's only a picture. Nothing here is ever sent to the printer.
import {outline} from './shapes.js';
import {timeline} from './timeline.js';

const WIDE=150,DEEP=4.6,LAYER=.4,LINE=.92,GAP=.075,LONG=540; // mm, mm, mm, mm, share of the letter size, seconds
const AT=[1,-42],TURN=Math.PI/6; // turned to face the first screen's camera, clear of the front post
let made=null;
export function wordmark(){return made??=fetch('letters.json').then(r=>r.json()).then(font=>{
  // Letters one at a time, with a little more room between them than the font gives
  const S=30,k=S/(font.resolution*.72),polys=[];let pen=0;for(const ch of'workbench'){const w=font.glyphs[ch].ha*k;for(const p of outline(font,ch,S))polys.push(p.map(([x,y])=>[x+pen+w/2,y]));pen+=w+GAP*S}
  let a=1e9,b=-1e9,lo=1e9,hi=-1e9;for(const p of polys)for(const[x,y]of p){a=Math.min(a,x);b=Math.max(b,x);lo=Math.min(lo,y);hi=Math.max(hi,y)}
  const s=WIDE/(b-a),n=Math.round((hi-lo)*s/LAYER),c=Math.cos(TURN),d0=Math.sin(TURN),out=['G90','M83'],P=(x,y)=>`X${(x*c-y*d0+AT[0]).toFixed(3)} Y${(x*d0+y*c+AT[1]).toFixed(3)}`;
  const go=(x,y)=>out.push(`G0 ${P(x,y)} F9000`),line=(x,y)=>out.push(`G1 ${P(x,y)} E1 F1500`);
  for(let i=0;i<n;i++){
    // Where this height cuts the letters: ink starts and stops at each crossing.
    const y=lo+(i+.5)*LAYER/s,cut=[];for(const p of polys)for(let k=0;k<p.length;k++){const[x0,y0]=p[k],[x1,y1]=p[(k+1)%p.length];if(y0<=y!==y1<=y)cut.push((x0+(y-y0)/(y1-y0)*(x1-x0)-(a+b)/2)*s)}
    cut.sort((p,q)=>p-q);const z=(i+1)*LAYER;out.push(';LAYER_CHANGE',`;Z:${z.toFixed(2)}`,`G0 Z${z.toFixed(2)} F600`,';TYPE:Outer wall');
    let runs=[];for(let k=0;k+1<cut.length;k+=2)if(cut[k+1]-cut[k]>.3)runs.push([cut[k]+LINE/2,Math.max(cut[k]+LINE/2+.05,cut[k+1]-LINE/2)]);if(i%2)runs=runs.reverse().map(([p,q])=>[q,p]);
    const d=DEEP/2-LINE/2;for(const[p,q]of runs){go(p,-d);line(q,-d);line(q,d);line(p,d);line(p,-d);for(let v=-d+LINE,f=0;v<d-LINE/2;v+=LINE,f++){const m=f%2?q:p,o=f%2?p:q;go(m,v);line(o,v)}}}
  const tl=timeline(out.join('\n'),LONG);tl.wide=LINE;tl.even=true;return tl})}
