import * as T from './three.module.min.js';
import {OrbitControls} from './OrbitControls.js';

const box=document.getElementById('view');
let R,lights=[],soft=false,scene,cam,ctl,floor,busy=false,moved=false,obj=null,seen=null;

export function start(){
  try{R=new T.WebGLRenderer({antialias:true,alpha:true})}catch{return false}
  R.setPixelRatio(Math.min(devicePixelRatio,2));box.append(R.domElement);
  R.domElement.setAttribute('aria-label','3D preview');
  scene=new T.Scene();cam=new T.PerspectiveCamera(38,1,2,6000);cam.up.set(0,0,1);cam.position.set(150,-260,190);
  const sky=new T.HemisphereLight(0xffffff,0x51656e,1.9);scene.add(sky);
  const d=new T.DirectionalLight(0xffffff,2.2);lights=[sky,d];d.position.set(-120,-200,300);scene.add(d);
  const plate=new T.Mesh(new T.BoxGeometry(220,220,2),new T.MeshStandardMaterial({color:0x3b4e56,roughness:.9}));plate.position.z=-1.06;floor=new T.Group();floor.add(plate);scene.add(floor);
  const g=new T.GridHelper(220,22,0x70868f,0x4d626b);g.rotation.x=Math.PI/2;floor.add(g);
  ctl=new OrbitControls(cam,R.domElement);ctl.target.set(0,0,15);ctl.maxPolarAngle=Math.PI*.95;ctl.maxDistance=1900;ctl.addEventListener('start',()=>cancelAnimationFrame(flight));ctl.addEventListener('change',()=>{seen?.(cam.position.z);busy?moved=true:draw()});
  new ResizeObserver(size).observe(box);size();return true;
}
function size(){const w=box.clientWidth,h=box.clientHeight;if(!w||!h)return;R.setSize(w,h);cam.aspect=w/h;aim();cam.updateProjectionMatrix();draw()}
function draw(){R&&R.render(scene,cam)}
// The camera glides to a new place, so it's clear that it's still the same bench. It jumps if the person or a slow PC prefers that.
const still=matchMedia('(prefers-reduced-motion:reduce)');let flight=0,off=[0,0];
function fly(to,from,o=[0,0]){cancelAnimationFrame(flight);const a=ctl.target.clone(),b=cam.position.clone(),c=new T.Vector3(...to),d=new T.Vector3(...from),q=[...off],t0=performance.now();
  const set=k=>{ctl.target.lerpVectors(a,c,k);cam.position.lerpVectors(b,d,k);off=[q[0]+(o[0]-q[0])*k,q[1]+(o[1]-q[1])*k];aim();ctl.update();draw()};
  if(still.matches||soft||document.hidden)return set(1);let was=0,late=0;const go=n=>{if(was&&n-was>110&&++late>1)return set(1);was=n;const k=Math.min(1,Math.max(0,(n-t0)/620));set(k<.5?4*k*k*k:1-(-2*k+2)**3/2);if(k<1)flight=requestAnimationFrame(go)};flight=requestAnimationFrame(go)}
// Slides the picture sideways, so the printer isn't behind the words.
function aim(){const w=box.clientWidth,h=box.clientHeight;if(off[0]||off[1])cam.setViewOffset(w,h,-off[0],-off[1],w,h);else cam.clearViewOffset()}
// What the printer view needs. While it's moving it draws every frame itself.
export const kit=()=>({R,scene,
  // Reflections, shadows and a sharper picture for the printer; the plain look for everything else.
  studio(env){scene.environment=env;scene.environmentIntensity=1.15;for(const l of lights)l.visible=false;floor.visible=false;
    scene.fog=new T.Fog(0x0e3a34,1000,2300);R.toneMapping=T.NeutralToneMapping;R.shadowMap.enabled=true;R.shadowMap.type=T.PCFSoftShadowMap;R.setPixelRatio(Math.min(2,Math.max(1.5,devicePixelRatio)));size()},
  watch(f){seen=f},glow(v){scene.environmentIntensity=v},reach(a){ctl.maxPolarAngle=a},from:()=>[ctl.target.toArray(),cam.position.toArray()],
  lift(z){ctl.target.z+=z;cam.position.z+=z;ctl.update()},fly,aspect:()=>cam.aspect,bed:floor,draw,quiet:q=>{busy=q;moved=true},touched(){const m=moved;moved=false;return m},shift(x,y){ctl.target.x+=x;ctl.target.y+=y;cam.position.x+=x;cam.position.y+=y;ctl.update()},ease(){soft=true;if(R.getPixelRatio()>1){R.setPixelRatio(1);size()}},view:fly});
export function clear(){for(const o of [obj])if(o){scene.remove(o);o.traverse?.(x=>{x.geometry?.dispose();if(x.material!==skin)x.material?.dispose()})}obj=null;draw()}
function frame(r,h){const d=Math.max(70,r*3.4);const v=new T.Vector3(.5,-.95,.62).normalize().multiplyScalar(d);const c=[0,0,h/2];v.z+=h/2;fly(c,v.toArray())}

let base=null;const skin=new T.MeshStandardMaterial({color:0xf2c230,roughness:.5,side:T.DoubleSide});
// The model is drawn in the color of the spool on the printer. Very dark ones are lifted enough to see the shape.
export function tint(c){skin.color.set(c||'#f2c230');const h={};skin.color.getHSL(h);if(h.l<.3)skin.color.setHSL(h.h,h.s*.7,.3);draw()}
export function showModel(buf){
  clear();const dv=new DataView(buf),n=dv.getUint32(80,true),p=new Float32Array(n*9);
  for(let i=0;i<n;i++)for(let j=0;j<9;j++)p[i*9+j]=dv.getFloat32(84+i*50+12+j*4,true);
  base=p;const g=new T.BufferGeometry();g.setAttribute('position',new T.BufferAttribute(p,3));g.computeVertexNormals();
  obj=new T.Group();const m=new T.Mesh(g,skin);m.castShadow=m.receiveShadow=true;obj.add(m);
  // A thin dark line along every sharp edge, so flat faces of the same color don't run together.
  if(n<2e5)m.add(new T.LineSegments(new T.EdgesGeometry(g,24),new T.LineBasicMaterial({color:0x14100a,transparent:true,opacity:.55})));scene.add(obj);
}
// Same order as the app uses when it slices: X, then Y, then Z.
export function transform(t,refit){
  if(!obj||!base)return[0,0,0];
  const r=Math.PI/180,s=t.scale/100,m=new T.Matrix4().makeRotationZ(t.rz*r).multiply(new T.Matrix4().makeRotationY(t.ry*r)).multiply(new T.Matrix4().makeRotationX(t.rx*r)).multiply(new T.Matrix4().makeScale(s,s,s));
  const mesh=obj.children[0],b=new T.Box3(),v=new T.Vector3();
  for(let i=0;i<base.length;i+=3)b.expandByPoint(v.set(base[i],base[i+1],base[i+2]).applyMatrix4(m));
  const c=b.getCenter(new T.Vector3()),z=b.getSize(new T.Vector3());
  mesh.matrixAutoUpdate=false;mesh.matrix.copy(new T.Matrix4().makeTranslation(-c.x,-c.y,-b.min.z).multiply(m));
  if(refit)frame(Math.max(z.x,z.y,z.z),z.z);else draw();
  return[z.x,z.y,z.z];
}
