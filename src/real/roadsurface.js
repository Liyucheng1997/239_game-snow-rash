import * as THREE from 'three';
import { color, texture, patch, NOISE } from './assets.js';
import { EDGE } from '../roadpath.js';

// Shared by asphalt, verge and rock so rain falls on everything at once.
export function weatherUniforms() {
  return {
    uWet: { value: 0 }, uRain: { value: 0 }, uClock: { value: 0 }, uHist: { value: null }, uHistVP: { value: new THREE.Matrix4() }, uHistV: { value: new THREE.Matrix4() }, uHistOn: { value: 0 },
    uNight: { value: 0 },
  };
}

const SSR = /* glsl */`
  uniform sampler2D uHist; uniform mat4 uHistVP,uHistV; uniform float uHistOn;
  float past(vec2 uv){ return texelFetch(uHist,ivec2(uv*vec2(textureSize(uHist,0))),0).a; }   // never blend a leaf with the sky behind it
  vec4 trace(vec3 p,vec3 r,float jitter,float lod){          // last frame, marched in world space
    if(uHistOn<.5||r.y<.0)return vec4(0.);
    float t=.12+.10*jitter, st=.16;
    for(int i=0;i<30;i++){
      vec3 q=p+r*t; vec4 h=uHistVP*vec4(q,1.); if(h.w<=0.)break; vec2 uv=h.xy/h.w*.5+.5;
      if(uv.x<.002||uv.x>.998||uv.y>.998||uv.y<.002)break;
      float zq=-(uHistV*vec4(q,1.)).z, zs=past(uv), dz=zq-zs;
      if(dz>0.&&dz<st*1.6+.12+zq*.018){
        float lo=t-st,hi=t; for(int k=0;k<4;k++){ float m=(lo+hi)*.5; vec3 a=p+r*m; vec4 c=uHistVP*vec4(a,1.); vec2 u2=c.xy/c.w*.5+.5; if(-(uHistV*vec4(a,1.)).z>past(u2)){hi=m;uv=u2;}else lo=m; }
        // Marching past a thin lamp arm is not a hit: the refined point must touch it.
        if(abs(-(uHistV*vec4(p+r*hi,1.)).z-past(uv))>.40+zq*.03){ t+=st; st*=1.19; continue; }
        vec2 e=min(uv,1.-uv); float edge=smoothstep(0.,.07,e.x)*smoothstep(0.,.05,e.y);
        return vec4(min(textureLod(uHist,uv,lod).rgb,vec3(60.)),edge);
      }
      t+=st; st*=1.19;
    }
    return vec4(0.);
  }`;

const RIPPLES = /* glsl */`
  vec2 ring(vec2 p,float t){
    vec2 id=floor(p), f=fract(p)-.5; float h=hash12(id), n=fract(t*(.9+.5*h)+h*13.); vec2 c=(vec2(hash12(id+3.1),hash12(id+7.7))-.5)*.5;
    vec2 d=f-c; float r=length(d), w=r-n*.42; return d/max(r,.001)*sin(w*62.)*exp(-w*w*420.)*(1.-n)*(1.-n);
  }
  vec2 rainRings(vec2 p,float t){ return ring(p*3.1,t)+ring(p*4.7+9.3,t*1.13+.4)+ring(p*7.3+2.7,t*.91+.7)*.8; }`;

/** Weathered asphalt: aggregate, cracks, tar, paint, wheel polish, standing water. */
export async function asphaltMaterial(u) {
  const [ac, an, ap, cc, cp] = await Promise.all([color('tex/worn_asphalt_c.webp', { aniso: 16 }), texture('tex/worn_asphalt_n.webp', { aniso: 16 }), texture('tex/worn_asphalt_p.webp'), color('tex/asphalt_02_c.webp', { aniso: 16 }), texture('tex/asphalt_02_p.webp', { aniso: 16 })]);
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 });
  const own = { tAc: { value: ac }, tAn: { value: an }, tAp: { value: ap }, tCc: { value: cc }, tCp: { value: cp } };
  patch(m, 'asphalt', (s) => {
    Object.assign(s.uniforms, u, own);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 aRoad; varying vec3 vRh; varying vec3 vWp,vWn;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRh=aRoad; vWp=(modelMatrix*vec4(transformed,1.)).xyz; vWn=objectNormal;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', /* glsl */`#include <common>
        varying vec3 vRh; varying vec3 vWp,vWn; uniform sampler2D tAc,tAn,tAp,tCc,tCp; uniform float uWet,uRain,uClock,uNight;
        ${NOISE} ${SSR} ${RIPPLES}
        float pool, damp_, camD, paint; vec3 roadN;`)
      .replace('#include <color_fragment>', /* glsl */`#include <color_fragment>
        vec2 r=vRh.xy; camD=length(cameraPosition-vWp); float ad=abs(r.x);
        vec2 ua=r/1.55, ub=(mat2(.88,.47,-.47,.88)*r)/2.3+.31;
        float mixT=smoothstep(.35,.65,fbm2(r*.6));
        vec3 agg=mix(texture2D(tAc,ua).rgb,texture2D(tAc,ub).rgb,mixT); vec3 pk=mix(texture2D(tAp,ua).rgb,texture2D(tAp,ub).rgb,mixT);
        float al=dot(agg,vec3(.3,.6,.1)); agg=mix(vec3(al),agg,.22)*vec3(1.02,1.0,.98);
        vec3 ck=texture2D(tCc,vec2(r.x,r.y)/7.4+vec2(.13,.0)).rgb; float cl=dot(ck,vec3(.33))/.105;
        vec3 cpk=texture2D(tCp,vec2(r.x,r.y)/7.4+vec2(.13,.0)).rgb;
        float age=fbm2(r*vec2(.33,.045)+5.);
        vec3 c=agg*mix(2.05,2.75,age)*mix(1.,clamp(cl,.25,1.35),.80);
        // Tyres polish two bands per lane; oil darkens between them.
        float rut=exp(-pow((ad-.92)/.30,2.))+exp(-pow((ad-2.55)/.30,2.)); c*=1.+.10*rut-.13*exp(-pow((ad-1.72)/.36,2.))*(.6+.6*noise2(r*vec2(1.,.12)));
        // Utility cut and overlay patches, each a slightly different batch.
        float cell=floor(r.y/37.), h1=hash12(vec2(cell,3.)); float py=fract(r.y/37.)*37.;
        float x0=mix(-3.6,.4,hash12(vec2(cell,9.))), w0=1.3+1.8*hash12(vec2(cell,1.)), l0=3.+9.*hash12(vec2(cell,5.));
        vec2 q=vec2(r.x-x0,py-8.); vec2 box=min(q,vec2(w0,l0)-q); float bx=min(box.x,box.y)+.02*(noise2(r*6.)-.5);
        float pt=step(.45,h1)*smoothstep(-.005,.01,bx); c=mix(c,agg*1.55,pt*.8); float seam=step(.45,h1)*(1.-smoothstep(.018,.034,abs(bx)));
        // Crack sealant snakes.
        float sn=abs(r.x-1.55-.5*sin(r.y*.021)+.16*(noise2(vec2(r.y*1.3,2.))-.5)+.05*noise2(vec2(r.y*6.,4.))); float tar=(1.-smoothstep(.013,.022,sn))*step(.62,noise2(vec2(r.y*.03,8.)))*.8;
        tar=max(tar,seam);
        c=mix(c,vec3(.018),tar*.85);
        // Paint, chipped where the aggregate stands proud.
        float chip=smoothstep(.30,.62,pk.r*.55+fbm2(r*vec2(3.,.9))*.75-.10*rut);
        float yl=(1.-smoothstep(.050,.056,abs(ad-.125))); float wl=1.-smoothstep(.072,.079,abs(ad-3.52+.01*sin(r.y*.3)));
        paint=max(yl,wl)*mix(1.,chip,.78)*(1.-pt*.0)*(1.-tar);
        vec3 pc=mix(vec3(.60,.60,.57),vec3(.62,.36,.035),step(.001,yl))*(.72+.4*pk.r)*(.85+.25*age); c=mix(c,pc,paint*.92);
        // Dust, grit and leaves blow to the edges.
        float grit=smoothstep(3.35,3.95,ad+(fbm2(r*vec2(1.3,.35))-.5)*.9); c=mix(c,vec3(.30,.265,.21)*(.55+.8*pk.r),grit*.55*(1.-paint));
        // Water sits in ruts, low patches and along the drain.
        float low=fbm2(r*vec2(.42,.13)+11.)+.17*rut+.13*smoothstep(3.1,3.9,ad)*step(r.x,0.)-.10*pk.r-(1.-cpk.r)*.02;
        damp_=smoothstep(0.,.55,uWet+(.5-pk.r)*.25*step(.01,uWet)); pool=smoothstep(.86-.42*uWet,.96-.40*uWet,low+.0)*smoothstep(.12,.45,uWet);
        c*=mix(1.,.44,damp_*.9); c=mix(c,c*.62,pool);
        diffuseColor.rgb=c;`)
      .replace('#include <roughnessmap_fragment>', /* glsl */`
        float roughnessFactor=mix(mix(.80,1.,pk.g),.62,paint*.7); roughnessFactor=mix(roughnessFactor,.35,tar); roughnessFactor=mix(roughnessFactor,.72,rut*.25);
        roughnessFactor=mix(roughnessFactor,mix(.42,.30,1.-pk.r),damp_); roughnessFactor=mix(roughnessFactor,.15,pool);`)
      .replace('#include <normal_fragment_maps>', /* glsl */`
        vec3 up=normalize(vWn); vec2 tn=mix(texture2D(tAn,ua).xy,texture2D(tAn,ub).xy,mixT)*2.-1.; float nf=1.-smoothstep(9.,46.,camD);
        vec3 T=vec3(cos(vRh.z),0.,-sin(vRh.z)); T=normalize(T-up*dot(T,up)); vec3 B=cross(up,T);
        vec2 bump=tn*.95*nf*(1.-pool)*(1.-.55*paint)*mix(1.,.55,damp_);
        if(uRain>.01&&camD<26.)bump+=rainRings(vWp.xz,uClock)*.17*uRain*(.18+pool)*(1.-smoothstep(12.,26.,camD));
        roadN=normalize(up+T*bump.x-B*bump.y); normal=normalize((viewMatrix*vec4(roadN,0.)).xyz);`)
      .replace('#include <lights_fragment_maps>', '#include <lights_fragment_maps>\nradiance*=1.-damp_;')
      .replace('#include <opaque_fragment>', /* glsl */`
        if(damp_>.01){
          vec3 V=normalize(vWp-cameraPosition); vec3 gN=normalize(mix(roadN,normalize(vWn),.55*(1.-pool)));
          vec3 R=reflect(V,gN); R.y=max(R.y,.015); R=normalize(R); float nv=max(dot(-V,gN),.001); float F=.02+.98*pow(1.-nv,5.);
          float rg=mix(.30,.0,pool); float j=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
          vec3 sky=textureCubeUV(envMap,R,rg).rgb*envMapIntensity; vec4 hit=trace(vWp+gN*.02,R,j,max(1.2,rg*9.));
          vec3 refl=mix(sky,hit.rgb,hit.a); outgoingLight=mix(outgoingLight,refl,F*damp_*mix(.62,1.,pool));
        }
        #include <opaque_fragment>`);
  });
  return m;
}

/** Verge, drain, rock cut and hillside in one material, sorted by slope and distance. */
export async function landMaterial(u) {
  const names = ['leafy_grass', 'forest_ground_04', 'cliff_side', 'rocky_trail'];
  const maps = await Promise.all(names.flatMap((n) => [color(`tex/${n}_c.webp`, { aniso: 8 }), texture(`tex/${n}_n.webp`, { aniso: 8 })]));
  const [far, rockC, conc] = await Promise.all([color('tex/aerial_grass_rock_c.webp'), color('tex/rock_face_03_c.webp', { aniso: 8 }), color('tex/concrete_wall_008_c.webp')]);
  const own = { tG: { value: maps[0] }, tGn: { value: maps[1] }, tF: { value: maps[2] }, tFn: { value: maps[3] }, tR: { value: maps[4] }, tRn: { value: maps[5] }, tP: { value: maps[6] }, tPn: { value: maps[7] }, tA: { value: far }, tR2: { value: rockC }, tC: { value: conc } };
  const m = new THREE.MeshStandardMaterial({ roughness: 0.95 });
  patch(m, 'land', (s) => {
    Object.assign(s.uniforms, u, own);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 aRoad; varying vec2 vR; varying vec3 vWp,vWn;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvR=aRoad; vWp=(modelMatrix*vec4(transformed,1.)).xyz; vWn=objectNormal;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', /* glsl */`#include <common>
        varying vec2 vR; varying vec3 vWp,vWn; uniform sampler2D tG,tGn,tF,tFn,tR,tRn,tP,tPn,tA,tR2,tC; uniform float uWet;
        ${NOISE}
        vec3 tri(sampler2D t,vec3 p,vec3 w){ return texture2D(t,p.zy).rgb*w.x+texture2D(t,p.xz).rgb*w.y+texture2D(t,p.xy).rgb*w.z; }
        vec3 triN(sampler2D t,vec3 p,vec3 w,vec3 n){
          vec2 a=texture2D(t,p.zy).xy*2.-1., b=texture2D(t,p.xz).xy*2.-1., c=texture2D(t,p.xy).xy*2.-1.;
          return vec3(0.,a.y,a.x)*w.x+vec3(b.x,0.,b.y)*w.y+vec3(c.x,c.y,0.)*w.z;
        }
        vec3 landN; float landR;`)
      .replace('#include <color_fragment>', /* glsl */`#include <color_fragment>
        vec3 n=normalize(vWn); float camD=length(cameraPosition-vWp); vec3 w=pow(abs(n),vec3(4.)); w/=w.x+w.y+w.z;
        vec2 p=vWp.xz; float big=fbm2(p*.035), mid=fbm2(p*.31+7.);
        float steep=smoothstep(.30,.48,1.-n.y+(mid-.5)*.22);
        float o=abs(vR.x)-${EDGE.toFixed(2)};
        vec3 g1=texture2D(tG,p/2.1).rgb, g2=texture2D(tG,(mat2(.6,.8,-.8,.6)*p)/5.3).rgb, a1=texture2D(tA,p/23.).rgb;
        vec3 grass=mix(g1,g2,.45)*mix(vec3(.34,.60,.20),vec3(.74,.78,.42),smoothstep(.38,.75,big+.35*(mid-.5)));
        grass*=.55+.75*mid; grass=mix(grass,grass*(a1/vec3(.20,.13,.03)*.35+.5),.45); vec3 leaf=texture2D(tF,p/2.7).rgb*.8;
        float woods=smoothstep(8.,17.,o+(big-.5)*14.); vec3 soil=mix(grass,mix(leaf,grass*.62,smoothstep(.4,.62,mid)),woods*.75);
        vec3 rp=vWp*vec3(1.,1.,1.)/3.7; rp.y+=.07*noise2(p*.16);
        vec3 k1=tri(tR,rp,w), k2=tri(tR2,vWp/7.9+.3,w); float kl=dot(k1,vec3(.3,.6,.1)); vec3 rock=mix(vec3(kl),k1,.34)*vec3(.98,1.,1.03)*(.55+1.6*dot(k2,vec3(.33)));
        rock=mix(rock*1.15,rock*.55,smoothstep(.52,.78,fbm2(vec2(dot(p,vec2(.7,.7))*.9,vWp.y*.16)))*.7);      // seepage streaks
        rock=mix(rock,grass*.7,smoothstep(.60,.72,mid+.35*n.y-.12+.25*(kl-.12))*.38);
        vec3 grav=texture2D(tP,p/1.5).rgb*.72;
        float gv=1.-smoothstep(.45,1.25,o+(mid-.5)*1.5); if(vR.x<0.)gv=1.-smoothstep(.1,.35,o);
        vec3 c=mix(soil,rock,steep); c=mix(c,grav,gv*(1.-steep));
        float dr=vR.x<0.?smoothstep(.24,.30,o)*smoothstep(1.42,1.34,o):0.; vec3 cc=texture2D(tC,vec2(vR.y,o)/1.9).rgb; cc*=.42+.5*noise2(vR.yx*vec2(.8,5.))*smoothstep(.2,.7,big+.3); 
        cc*=mix(.45,1.,smoothstep(.0,.012,abs(fract(vR.y/2.)-.5))); c=mix(c,cc,dr);
        float aow=vR.x<0.?mix(1.,.55,smoothstep(.5,1.3,o)*smoothstep(2.3,1.3,o)):1.; c*=aow;
        c*=mix(1.,.55,uWet*(1.-.3*steep)); diffuseColor.rgb=c;
        float nf=1.-smoothstep(16.,70.,camD);
        vec3 dn=mix(mix(vec3(1.,0.,1.)*(texture2D(tGn,p/2.1).xyy*2.-1.),vec3(1.,0.,1.)*(texture2D(tFn,p/2.7).xyy*2.-1.),woods*.7),triN(tRn,rp,w,n)*1.9,steep);
        dn=mix(dn,vec3(1.,0.,1.)*(texture2D(tPn,p/1.5).xyy*2.-1.),gv*(1.-steep)); dn*=1.-dr*.9;
        landN=normalize(n+dn*nf*.9); landR=mix(mix(.95,.88,steep),mix(.66,.44,clamp(steep+dr,0.,1.)),uWet);`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=landR;')
      .replace('#include <normal_fragment_maps>', 'normal=normalize((viewMatrix*vec4(landN,0.)).xyz);');
  });
  return m;
}

/** Rain darkens and glosses any ordinary prop. */
export function soak(material, u, key = 'soak') {
  return patch(material, key, (s) => {
    s.uniforms.uWet = u.uWet;
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uWet;')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\ndiffuseColor.rgb*=mix(1.,.68,uWet); roughnessFactor*=mix(1.,.52,uWet);');
  });
}
