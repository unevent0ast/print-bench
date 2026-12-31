// What the printer on the first screen does while the real one has nothing to do: it prints the wordmark, lying flat
// on the plate, the way a slicer would. Outlines first, then fill that changes direction every layer, then a solid top.
// It's only a picture. Nothing here is ever sent to the printer.
import {timeline} from './timeline.js';

const LAYER=.5,TALL=9,LONG=960; // mm, layers, seconds
const AT=[0,-14],TURN=.29; // turned to face the first screen's camera
let made=null;
export function wordmark(){return made??=fetch('wordmark.json').then(r=>r.json()).then(({line,parts})=>{
  const c=Math.cos(TURN),s=Math.sin(TURN),out=['G90','M83'],P=(x,y)=>`X${(x*c-y*s+AT[0]).toFixed(2)} Y${(x*s+y*c+AT[1]).toFixed(2)}`;
  const path=q=>{out.push(`G0 ${P(q[0],q[1])} F9000`);for(let k=2;k<q.length;k+=2)out.push(`G1 ${P(q[k],q[k+1])} E1 F2400`)};
  const right=p=>Math.max(...p.o[0].filter((_,i)=>i%2===0));parts.sort((a,b)=>right(a)-right(b));
  for(let i=0;i<TALL;i++){const top=i===TALL-1,z=((i+1)*LAYER).toFixed(2);out.push(';LAYER_CHANGE',`;Z:${z}`,`G0 Z${z} F600`);
    for(const p of parts){out.push(';TYPE:Outer wall');p.o.forEach(path);out.push(top?';TYPE:Outer wall':';TYPE:Inner wall');p.i.forEach(path);out.push(top?';TYPE:Top surface':';TYPE:Solid infill');(i%2?p.a:p.b).forEach(path)}}
  const tl=timeline(out.join('\n'),LONG);tl.wide=line;tl.even=true;tl.deep=2600;return tl})}
