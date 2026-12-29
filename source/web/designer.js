// Turns a design into a mesh, away from the page, so a slow shape never freezes the app.
import Module from './manifold.js';
import {build,toMesh,toSTL} from './shapes.js';
const ready=(async()=>{const w=await Module({locateFile:()=>new URL('./manifold.wasm',import.meta.url).href});w.setup();return w})();
const font=fetch(new URL('./letters.json',import.meta.url)).then(r=>r.json()).catch(()=>null);
let base=null;
onmessage=async e=>{const {id,design,values,model}=e.data;try{const w=await ready;
    if(model!==undefined){base=null;if(model){const d=new DataView(model),n=d.getUint32(80,true),v=new Float32Array(n*9);for(let i=0;i<n;i++)for(let j=0;j<9;j++)v[i*9+j]=d.getFloat32(84+i*50+12+j*4,true);base=toMesh(w,v)}}
    const m=build(w,design,values,{model:base,font:await font}),b=m.boundingBox(),stl=toSTL(m);
    postMessage({id,stl,size:[0,1,2].map(i=>b.max[i]-b.min[i]),volume:m.volume(),parts:m.decompose().length},[stl])}
  catch(x){postMessage({id,error:String(x?.message||x)})}};
