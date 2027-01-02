/* parts/earth-view/earth-pbr.mjs — Pure natural Earth close-ground PBR surface arrays (dirt, rock, sand).
 *
 * Bakes the exact 3 natural ground layers sampled by planet-look-glsl.mjs below 2.5 m pixel footprint
 * into a compact mip-mapped 3-layer WebGLArrayRenderTarget (zero game/architecture dependency). */
import * as THREE from 'three';

export const GROUND_LAYER = { dirt: 0, rock: 1, sand: 2 };
const COUNT = 3;

const BAKE = /* glsl */`
precision highp float; precision highp int;
varying vec2 vUv; uniform int uL; uniform int uPass;
vec2 h2(ivec2 p){ uvec2 q=uvec2(p)*uvec2(1597334677u,3812015801u); uint n=(q.x^q.y)*1597334677u; n^=n>>15; n*=2246822519u; n^=n>>13; uint m=n*48271u; m^=m>>16; return vec2(float(n),float(m))/4294967295.; }
float gn(vec2 p, vec2 per, int s){ vec2 i=floor(p), f=p-i, u=f*f*f*(f*(f*6.-15.)+10.); ivec2 a=ivec2(mod(i,per))+s*131, b=ivec2(mod(i+1.,per))+s*131;
  #define G(X,Y,O) dot(h2(ivec2(X,Y))*2.-1., f-O)
  return .5+.72*mix(mix(G(a.x,a.y,vec2(0)),G(b.x,a.y,vec2(1,0)),u.x),mix(G(a.x,b.y,vec2(0,1)),G(b.x,b.y,vec2(1)),u.x),u.y); }
float fb(vec2 uv, vec2 per, int oct, int s){ float r=0.,a=.5,n=0.; for(int i=0;i<oct;i++){ r+=a*gn(uv*per,per,s+i); n+=a; a*=.52; per*=2.; } return r/n; }
vec4 vor(vec2 uv, vec2 per, float jit, int s){ vec2 p=uv*per,i=floor(p),f=p-i; float a=9.,b=9.; vec2 id=vec2(0);
  for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){ vec2 g=vec2(x,y); vec2 r=h2(ivec2(mod(i+g,per))+s*177); float d=length(g+.5+(r-.5)*jit-f); if(d<a){b=a;a=d;id=r;}else if(d<b)b=d; } return vec4(a,b-a,id); }
float st(float a,float b,float x){ return smoothstep(a,b,x); }
void surf(vec2 uv, out vec3 c, out float h, out float r){
  float n1=fb(uv,vec2(3),6,1), n2=fb(uv,vec2(9),5,7), n3=fb(uv,vec2(40),3,13);
  c=vec3(.5); h=.5; r=.9;
  if(uL==0){ /* trodden earth (dirt) */
    vec4 v=vor(uv,vec2(38),1.,8), v2=vor(uv,vec2(15),1.,2); float p=st(.36,.1,v.x)*step(.80,v.z), P=st(.30,.12,v2.x)*step(.90,v2.w);
    h=.45*n1+.25*n2+.14*n3+.22*p+.4*P; c=mix(vec3(.265,.19,.122),vec3(.47,.365,.25),n1*.5+n2*.5); c*=.82+.36*n3; c=mix(c,vec3(.46,.43,.38)*(.6+.6*v.w),max(p,P)*.85); r=.96;
  } else if(uL==1){ /* natural rock */
    float rd=1.-abs(2.*fb(uv,vec2(4),7,11)-1.); float sr=fb(uv+vec2(0,n1*.12),vec2(2,18),5,15); vec4 v=vor(uv+(n2-.5)*.08,vec2(5),1.,5); float cr=st(.0,.05,v.y);
    h=.5*rd+.3*sr+.2*cr; c=mix(vec3(.205,.19,.172),vec3(.46,.435,.395),h*.7+n3*.3); c=mix(c,vec3(.29,.29,.19),st(.58,.72,n1)*.4); r=.9;
  } else { /* silt and sand */
    float rp=.5+.5*sin((uv.y*16.+n1*3.2)*6.2831); h=.3*rp*st(.4,.6,n2)+.45*n1+.2*n3; c=mix(vec3(.33,.265,.18),vec3(.55,.465,.335),h*.6+n2*.4); c*=.9+.2*n3; r=.88;
  }
  h=clamp(h,0.,1.);
}
void main(){ vec3 c; float h,r; surf(vUv,c,h,r); gl_FragColor=uPass==0?vec4(pow(clamp(c,0.,1.),vec3(1./2.2)),h):vec4(h,r,0.,1.); }`;

const RELIEF = /* glsl */`
varying vec2 vUv; uniform sampler2D tH;
void main(){ vec2 s=texture2D(tH,vUv).rg; float e=1./1024., h=s.r, hx=texture2D(tH,vUv+vec2(e,0)).r, hy=texture2D(tH,vUv+vec2(0,e)).r, ao=0.;
  for(int i=0;i<10;i++){ float a=float(i)*2.4, d=(.003+.0022*float(i)); ao+=max(0.,texture2D(tH,vUv+vec2(cos(a),sin(a))*d).r-h); }
  vec2 t=clamp(vec2(h-hx,h-hy)*22.,-1.,1.); gl_FragColor=vec4(t*.5+.5,s.g,1.-clamp(ao*.34,0.,.85)); }`;

export function bakeEarthSurfaces(renderer, size = 512) {
  const scene = new THREE.Scene();
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const flat = { depthTest: false, depthWrite: false, vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }' };
  const mat = new THREE.ShaderMaterial({ uniforms: { uL: { value: 0 }, uPass: { value: 0 } }, ...flat, fragmentShader: BAKE });
  const hgt = new THREE.WebGLRenderTarget(size, size, { type: THREE.HalfFloatType, depthBuffer: false, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter });
  const relief = new THREE.ShaderMaterial({ uniforms: { tH: { value: hgt.texture } }, ...flat, fragmentShader: RELIEF });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
  scene.add(quad);
  const makeArray = () => {
    const rt = new THREE.WebGLArrayRenderTarget(size, size, COUNT, { depthBuffer: false });
    Object.assign(rt.texture, { wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, magFilter: THREE.LinearFilter, minFilter: THREE.LinearMipmapLinearFilter, anisotropy: 8 });
    return rt;
  };
  const A = makeArray(), N = makeArray();
  const draw = (m, rt, layer) => { quad.material = m; renderer.setRenderTarget(rt, layer); renderer.render(scene, cam); };
  for (let i = 0; i < COUNT; i++) {
    A.texture.generateMipmaps = N.texture.generateMipmaps = i === COUNT - 1;
    mat.uniforms.uL.value = i;
    mat.uniforms.uPass.value = 0; draw(mat, A, i);
    mat.uniforms.uPass.value = 1; draw(mat, hgt, 0); draw(relief, N, i);
  }
  renderer.setRenderTarget(null);
  mat.dispose(); relief.dispose(); hgt.dispose(); quad.geometry.dispose();
  return {
    tA: { value: A.texture },
    tN: { value: N.texture },
    layers: GROUND_LAYER,
    dispose() { A.dispose(); N.dispose(); },
  };
}
