// layer.glsl - Cloud Lab volumetric cloud layer as an equirect sky map.
// Ported from Cloud Lab engine/trace.glsl (MIT, Copyright (c) 2026 Lovis Odin).
// Rewritten for STRAND: one upper-hemisphere equirect output, linear radiance
// plus transmittance, lit by render/light.ts's U instead of a standalone sky rig.
// Inputs: volume.glsl's 3D fields and uniforms, lib/sky.glsl's skyRadiance for
// the haze colour, plus the camera/light/sky uniforms set by cloudLabGpu.
// Output: RGBA16F (premultiplied cloud radiance, cloud transmittance); sky shaders
// composite it as `rgb + a * skyRadiance(dir)`. The GL device may scissor-draw a
// row band into the full-size target; gl_FragCoord stays target-absolute.
// Invariants: direction mapping MUST match cloudLabUV() in lib/clouds.glsl
// (azimuth atan(x,z), v = elevation / (pi/2), v=0 horizon, v=1 zenith).
// How to change safely: keep integrate()'s cloud-only contract (no background
// added); a changed step/light formula changes cloud brightness in every
// material that includes lib/clouds.glsl.

uniform vec2 resolution;
uniform vec3 eye;
uniform vec3 direct, sky, bounce, astroSun;
uniform float seconds, scattering, haze;
uniform int quality;
uniform vec3 flow;

layout(location=0) out vec4 frag;

// A deck drifts as one body: its shear stays bounded in time (webgpuLayer.wgsl advect).
vec3 advect(vec3 p){
  float h=coord(p).y;
  float t=seconds*.018;
  if(blanket())p.x-=flow.x*.56*t;
  vec3 q=p;
  q.x-=flow.x*sin(t)*.84*(.1+h*h);
  float spin=flow.z*(kind==6?.74:.23)*sin(t*.86)*(.4+.7*h);
  if(kind==6)spin+=.074*sin(.007*seconds+p.y*.25);
  if(blanket())spin=0.;
  q.xz=mat2(cos(spin),-sin(spin),sin(spin),cos(spin))*q.xz;
  vec4 w=noise3(q*.126+seconds*vec3(-.0011,-.00053,.00034));
  float billow=sin(t*1.27+.54*q.x+.75*q.z)-sin(.54*q.x+.75*q.z);
  float layer=kind==3?.33:kind==4?-.52:1.;
  q.y-=layer*flow.y*(.22*sin(t*1.67)*(.5+w.r)+.142*billow)*smoothstep(.05,.52,h);
  q+=textureStrength()*(.174+.21*flow.z*sin(.68*t))*(w.rgb-.5);
  q.x+=.09*sin(.017*seconds+.8*p.y);
  if(blanket())q.y+=.34*sin(q.x*.43+q.z*.13+seconds*.002);
  vec3 edge=abs(coord(p)-.5);
  float wall=blanket()?edge.y:max(max(edge.x,edge.y),edge.z);
  return mix(q,p,smoothstep(.396,.499,wall));
}
float boundary(vec3 p,float d,bool fine){
  vec3 scroll=seconds*vec3(-.0031,-.0018,.00048);
  if(kind==2){
    p.y-=.24*sin(.75*p.x+.48*p.z+offset.z*4.)+.13*p.x-.019*p.x*p.x;
    p*=vec3(.082,1.73,.62);
  }
  vec4 a=noise3(p*1.48+scroll);
  vec4 b=noise3(p*3.84+.047*(a.brg-.5)+scroll*1.72);
  float ripple=.207*cell(a)+.101*(a.r-.5)+.096*cell(b);
  if(fine){
    vec4 c=noise3(p*9.5+.052*(b.rab-.5)+scroll*2.96);
    ripple+=.052*cell(c)+.029*(c.r-.5);
  }
  return d+erosion*ripple*textureStrength();
}

float forwardPhase(float mu,float g){
  float d=1.+g*g-2.*g*mu;
  return (1.-g*g)/(d*sqrt(d));
}
vec3 scatter(vec3 p,float mu,float k,float phase){
  vec3 uv=coord(p);
  vec3 dir=sun/span;
  vec3 nearP=p+.035*sun;
  float d=textureLod(field,coord(nearP),0.).r-.5;
  if(quality>0&&abs(d)<.28)d=boundary(nearP,d,false);
  float k1=mask(d);
  float k2=textureLod(field,uv+.128*dir,0.).g;
  vec4 cache=textureLod(lighting,uv+.205*dir,0.);
  float tau=(.014*k+.063*k1+.128*k2)*extinction
            +(1./max(.022,cache.r)-1.)/.24;
  float h=sat((p.y+.22)/(origin.y*2.2));
  vec4 aperture=textureLod(lighting,uv,0.);
  float openSky=aperture.g;
  float beam=phase*exp(-tau);
  float multiple=(.406+.103*mu)*exp(-.32*tau)+(.221+.02*mu)*exp(-.094*tau)+.068*exp(-.034*tau);
  vec4 local=textureLod(lighting,uv,2.);
  vec4 wide=textureLod(lighting,uv+UP*.042,3.6);
  float indirect=local.b*.31+wide.b*.52;
  vec3 fill=sky*(.038+.095*h+(.16+.34*h)*openSky)+bounce*(.245+.19*(1.-h));
  float baseLight=kind==4?1.06:kind==6?.73:.24;
  fill+=aperture.a*baseLight*(bounce*.76+direct*.041+sky*.092);
  vec3 reflected=direct*(multiple+indirect)+fill;
  float back=smoothstep(.03,.91,-mu);
  float relief=mix(.42,1.,openSky);
  float shoulder=mix(1.,.49*relief+.06,back);
  return (direct*beam+scattering*reflected)*shoulder;
}

vec2 intersect(vec3 p,vec3 rd){
  vec3 r=mix(vec3(-1.),vec3(1.),step(0.,rd))/max(abs(rd),vec3(1e-6));
  vec3 box=span;
  vec3 mid=origin;
  if(blanket()){box.xz=vec2(140.);mid.xz=p.xz;}
  vec3 a=(mid-.5*box-p)*r, b=(mid+.5*box-p)*r;
  vec3 lo=min(a,b),hi=max(a,b);
  return vec2(max(0.,max(lo.x,max(lo.y,lo.z))),min(hi.x,min(hi.y,hi.z)));
}

vec4 integrate(vec3 rd,float mu,float jitter,vec3 air){
  vec2 bounds=intersect(eye,rd);
  if(bounds.x>=bounds.y)return vec4(0.,0.,0.,1.);
  float limit=max(length(origin-eye)+.54*length(span),1.);
  if(blanket()){
    limit=42.;
    bounds.y=min(bounds.y,limit);
  }
  float phase=.22+.335*forwardPhase(mu,.64)+.043*forwardPhase(mu,.89)+.13*forwardPhase(mu,-.28);
  float T=1.;
  vec3 sum=vec3(0.);
  float t=bounds.x;
  float stepSize=quality==2?.023:quality==1?.045:.062;
  float first=0.;
  for(int i=0;i<1024;++i){
    if(t>=bounds.y||T<.004)break;
    float ds=stepSize*(.55+.45*smoothstep(.0,.72,t)+.04*t);
    if(blanket())ds+=max(.0,t-6.)*.019;
    vec3 p=advect(eye+(t+jitter*ds)*rd);
    float d=textureLod(field,coord(p),0.).r-.5;
    float skirt=.15*textureStrength()*min(1.48,erosion*.74);
    if(d< -skirt-.016){
      // Far below the cloud threshold: stride farther through clear air.
      float clear=smoothstep(.16,.42,-d-skirt);
      t+=ds*(1.+2.*clear);
      continue;
    }
    if(d<.39)d=boundary(p,d,quality>0);
    float k=mask(d);
    if(k>.0002){
      vec3 light=scatter(p,mu,k,phase);
      float local=k;
      if(t<1.4){
        vec4 eddy=noise3(p*.93-seconds*.001);
        float wet=smoothstep(.12,.84,.62*eddy.r+.38*eddy.b);
        float nearFade=smoothstep(.16,1.4,t);
        local*=mix(.024+.14*wet,1.,nearFade);
        light*=mix(.54+wet*.87,1.,nearFade);
      }
      float w=T*(1.-exp(-local*extinction*ds));
      first+=w*t;
      sum+=w*light;
      T-=w;
    }
    t+=ds;
  }
  T*=smoothstep(.004,.008,T);
  float travel=first+T*limit;
  float fog=1.-exp(-.0062*haze*travel);
  if(blanket())fog=1.-(1.-fog)*(1.-smoothstep(7.,38.,travel));
  vec3 cloud=mix(sum,air*(1.-T),fog);
  return vec4(cloud,T);
}

void main(){
  vec2 uv=gl_FragCoord.xy/resolution;
  float az=(uv.x-.5)*6.283185307179586;
  float el=uv.y*1.5707963267948966;
  float ce=cos(el);
  vec3 rd=vec3(sin(az)*ce,sin(el),cos(az)*ce);
  if(rd.y<=0.0){
    frag=vec4(0.,0.,0.,1.);
    return;
  }
  float mu=clamp(dot(rd,sun),-1.,1.);
  vec3 air=skyRadiance(rd,astroSun);
  float jitter=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
  frag=integrate(rd,mu,jitter,air);
}
