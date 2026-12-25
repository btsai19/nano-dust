import { UMB, ORB, LENS, CELL, GROUND, CUP, GLASS } from './shapes.js';
const f = (x) => { const s = Number(x).toFixed(5); return s; };

export const COMMON = () => /* glsl */`
#define PI 3.14159265
const float GROUND = ${f(GROUND)};

float hash13(vec3 p){ p = fract(p*.1031); p += dot(p, p.zyx+31.32); return fract((p.x+p.y)*p.z); }

// 每個分量不含自己的座標，所以散度為零，粒子會打轉而不是聚成點
vec3 flow(vec3 p){
  vec3 a = vec3(sin(p.y*1.31+p.z*.73)+cos(p.z*1.87+1.7), sin(p.z*1.23+p.x*.81+2.1)+cos(p.x*1.71+.4), sin(p.x*1.41+p.y*.67+4.2)+cos(p.y*1.93+3.1));
  vec3 q = p*2.17 + a.yzx*.55;
  vec3 b = vec3(sin(q.y+1.1)+cos(q.z*1.3), sin(q.z+2.7)+cos(q.x*1.2), sin(q.x+.3)+cos(q.y*1.4));
  return a*.5 + b*.25;
}

// 攝影棚打光：上方大柔光箱、右側長條燈、邊緣反光
float studio(vec3 n, vec3 v, float tone){
  vec3 r = reflect(-v, n);
  float diff = max(dot(n, normalize(vec3(-.45,.8,.55))), 0.);
  float hemi = .5+.5*n.y;
  float box = smoothstep(.62,.97, dot(r, normalize(vec3(-.42,.78,.46))));
  float strip = smoothstep(.72,.98, dot(r, normalize(vec3(.92,.18,.34))));
  float rim = pow(1.-abs(dot(n,v)), 3.);
  if(tone<.045){                                  // 亮面玻璃：全黑，只有燈箱的倒影
    float a=smoothstep(-.62,-.6,r.x)*(1.-smoothstep(-.4,-.38,r.x))*smoothstep(-.5,.25,r.y)*step(0.,r.z);   // 長條燈
    float b=smoothstep(.55,.56,r.x)*(1.-smoothstep(.6,.61,r.x))*smoothstep(-.7,.4,r.y)*step(0.,r.z);
    float k=tone<.02?.14:1.;                      // 手機螢幕的倒影比較淡
    return .022+k*(.72*a+.5*b)+.3*rim+.16*smoothstep(.45,1.,r.y);
  }
  return tone*(.2+.62*diff+.42*hemi) + (.1+tone*.55)*(.75*box+.45*strip) + rim*(.08+.16*tone);
}
// 塵的顏色：-1 黑、0 灰、1 白。玻璃不變色
uniform float uFinish;
float finish(float l, float tone){
  if(tone<.045) return l;
  return uFinish<0. ? mix(l,.02+l*.4,-uFinish) : mix(l,.62+l*.42,uFinish);
}
`;

// 物件自己的動作：粒子和霧面實體共用同一份
export const DEFORM = () => /* glsl */`
const float APEX=${f(UMB.apex)}, UR=${f(UMB.R)}, UH=${f(UMB.half)}, UARC=${f(UMB.arc)};
const vec2 RIB=vec2(${f(UMB.midR)},${f(UMB.midY)});
const float RUN=${f(UMB.runner)}, STR=${f(Math.hypot(UMB.midR, UMB.midY - UMB.runner))};

vec2 foldPt(vec2 q, float o, out float da){
  float d = length(q), b = atan(q.x, -q.y);
  float s = 2.*UR*asin(min(d/(2.*UR), 1.));
  float b2 = mix(.03, b, o), d2 = mix(s, d, o);
  da = b2-b;
  return vec2(sin(b2), -cos(b2))*d2;
}
vec2 stretcherRoot(float o){
  float da; vec2 rb = foldPt(RIB, o, da); rb.x += (1.-o)*.03;
  return vec2(0., rb.y - sqrt(max(STR*STR - rb.x*rb.x, 0.)));
}
void umbrellaFold(float part, float o, inout vec3 p, inout vec3 n){
  if(part < .5) return;
  float r = length(p.xz), th = atan(p.z, p.x), y = p.y-APEX;
  if(part < 1.5){
    float da; vec2 q = foldPt(vec2(r,y), o, da);
    float s = clamp(-q.y/UARC, 0., 1.);
    float k = PI/4., l = abs(mod(th+k*.5, k)/k-.5)*2.;     // 傘骨上 0，布中間 1
    float c = 1.-o;
    float girth = .03 + .075*sin(PI*pow(s,.8)) ;
    q.x = mix(q.x, q.x*.4+girth*(1.-.45*l), c*c);
    float t2 = th + c*c*s*.9;
    vec2 e = vec2(cos(th), sin(th)), e2 = vec2(cos(t2), sin(t2));
    float nr = dot(n.xz, e), nt = dot(n.xz, vec2(-e.y, e.x));
    float cr = cos(da), sr = sin(da);
    float nr2 = nr*cr - n.y*sr, ny2 = nr*sr + n.y*cr;
    nt += c*(l-.5)*.9;
    n = normalize(vec3(e2.x*nr2 - e2.y*nt, ny2, e2.y*nr2 + e2.x*nt));
    p = vec3(e2.x*q.x, APEX+q.y, e2.y*q.x);
  } else if(part < 2.5){
    float a = floor(th/(PI/4.)+.5)*PI/4.;
    vec2 e = vec2(cos(a), sin(a));
    vec2 q = vec2(dot(p.xz,e), y), A = vec2(0.,RUN), B = RIB, ab = B-A;
    float lat = dot(p.xz, vec2(-e.y,e.x)), t = dot(q-A,ab)/dot(ab,ab);
    vec2 off = q-(A+ab*t);
    float da; vec2 B1 = foldPt(RIB, o, da); B1.x += (1.-o)*.03;
    q = mix(stretcherRoot(o), B1, t) + off;
    p = vec3(e.x*q.x - e.y*lat, APEX+q.y, e.y*q.x + e.x*lat);
  } else {
    p.y += stretcherRoot(o).y - RUN;
  }
}

uniform float uIris,uPress,uTiles,uFold,uTint;
// 相機：光圈葉片開合、快門鈕下壓
void cameraMove(float part, inout vec3 p, inout vec3 n){
  if(part>4.5){ p.y -= uPress*.045; return; }
  if(part<3.5) return;
  const vec2 L=vec2(${f(LENS.x)},${f(LENS.y)}); const float RB=${f(LENS.r)}, K=2.*PI/7.;
  vec2 q=p.xy-L; float r=length(q)/RB, th=atan(q.y,q.x)+(1.-uIris)*.9;
  float a=RB*mix(.13,.84,uIris);
  float edge=a*cos(K*.5)/cos(mod(th-(1.-uIris)*.9,K)-K*.5);
  float rr=mix(edge,RB,r), u=(th+rr*4.2)/K, k=floor(u)*K, w=fract(u);
  p.xy=L+rr*vec2(cos(th),sin(th)); p.z+=w*.016;
  n=normalize(vec3(cos(k),sin(k),0.)*(.12+.2*w)+vec3(0.,0.,1.));
}
// 手機：畫面一格一格浮出來
void phoneMove(float part, float time, inout vec3 p){
  if(part<19.5) return;
  float i=part-20., h=fract(sin(i*12.99)*437.58), row=clamp((.8-p.y)/1.7,0.,1.);
  float k=smoothstep(0.,1.,clamp(uTiles*1.9-row*.7-h*.2,0.,1.));
  p.z += k*(.1+.07*h+.012*sin(time*1.4+i*1.7));
}
// 眼鏡：鏡腳繞鉸鏈收摺
void glassesMove(float part, inout vec3 p, inout vec3 n){
  if(part<30.5) return;
  float s=part<31.5?1.:-1., k=1.-clamp(s>0.?uFold*1.25:uFold*1.25-.25,0.,1.), a=s*k*1.5, c=cos(a), q=sin(a);
  vec2 h=vec2(s*${f(GLASS.hx)},${f(GLASS.hz)}); mat2 R=mat2(c,-q,q,c);
  p.xz=h+R*(p.xz-h); n.xz=R*n.xz;
  if(s<0.) p.z-=.07*k;
}
// 鏡片變深：從上往下
float lensCover(float y){ float d=clamp((.4-y)/.8,0.,1.); return smoothstep(d,d+.3,uTint*1.3); }
`;

const PARTICLE_HEAD = () => /* glsl */`
precision highp float; precision highp int; precision highp sampler2D;
${COMMON()} ${DEFORM()}
uniform sampler2D uPosA,uNrmA,uPosB,uNrmB;
uniform mat4 uMA,uMB;
uniform int uKA,uKB,uBack;
uniform float uT,uTime,uOpen,uWave,uSize,uPx,uLoose,uIntro,uPullK;
uniform vec3 uPull, uShift; uniform float uShrink;   // 預購頁：整團縮小、移到旁邊
in vec4 aRnd; in float aId;
const vec3 ORBC = vec3(0.,${f(ORB.y)},0.);

// 塵團：一圈圈懸空的細環疊成球，慢慢起伏；滑鼠那側會被吸出一個尖
float orbH(vec3 d){
  vec3 w = flow(d*1.25+uTime*.1);
  float a = 1.-dot(d,uPull);
  return w.x*.05+w.y*.03 + uPullK*(.42*exp(-a*13.)+.1*exp(-a*3.5));
}
void orb(inout vec3 p, inout vec3 n){
  const float N = 25.;
  vec3 d = normalize(p); float r = length(p);
  float lat = asin(clamp(d.y,-1.,1.)), id = floor((lat/PI+.5)*N), mid = ((id+.5)/N-.5)*PI;
  lat = mid + (lat-mid)*.3;
  float th = atan(d.z,d.x) + .7*sin(uTime*.12+id*.37);     // 每環來回漂移，不會越轉越遠
  d = vec3(cos(lat)*cos(th), sin(lat), cos(lat)*sin(th));
  float tz = .3+.05*sin(uTime*.17), c=cos(tz), s=sin(tz);
  d.xy = mat2(c,s,-s,c)*d.xy; d.yz = mat2(.978,.208,-.208,.978)*d.yz;
  float h = orbH(d);
  vec3 up = normalize(vec3(-s,c,.2));
  n = normalize(d + up*(aRnd.z-.35)*.9);
  p = ORBC + d*(r+h) + up*sin(id*.55-uTime*.5)*.012;
  float k = 1.-uIntro;                                       // 載入時從四周聚攏
  p += (d*(1.2+3.2*aRnd.x) + flow(d*2.+aRnd.xyz)*1.3)*k*k;
}

// 種類：0 塵團 1 粉塵 2 耳機 3 雨傘 4 相機 5 手機 6 眼鏡
void shape(int kind, mat4 m, inout vec3 p, inout vec3 n, float part, inout float sz){
  if(kind==0){
    orb(p,n);
    sz *= 1.02;
    if(aRnd.y < .008){ p += flow(p*2.2+uTime*.2+aRnd.x*6.)*.16; sz *= .6; }
  } else if(kind==1){
    p += flow(p*.55 + uTime*.05)*.16;
    sz *= .72;
  } else {
    if(kind==3) umbrellaFold(part, uOpen, p, n);
    if(kind==4) cameraMove(part, p, n);
    if(kind==5) phoneMove(part, uTime, p);
    if(kind==6){ if(abs(part-30.)<.5) sz *= step(aRnd.z+.002, lensCover(p.y)); glassesMove(part, p, n); }
    if(kind==2 && uWave>0.){
      vec3 c = vec3(sign(p.x)*${f(CUP.x)}, ${'${CUPY}'}, 0.);
      float d = length(p-c);
      p += n*sin(d*26.-uTime*7.)*.011*uWave*exp(-d*.9);
      if(aRnd.z < .085){                            // 部分粒子離開表面，排成往外傳的聲波環
        float ph = fract(floor(aRnd.y*3.)/3. + uTime*.2);
        float rr = .43+ph*.38, a = aRnd.w*2.*PI, s = sign(p.x);
        float wob = fract(aRnd.y*37.)-.5; wob *= abs(wob)*4.;
        vec3 q = c + vec3(s*(.26+ph*.62), sin(a)*(rr+wob*.05), cos(a)*(rr+wob*.05));
        float k = smoothstep(0.,1.,uWave*1.6-aRnd.w*.6);
        p = mix(p, q, k);
        n = normalize(mix(n, vec3(s,sin(a),cos(a)), k));
        sz *= mix(1., .82*smoothstep(0.,.12,ph)*(1.-smoothstep(.4,1.,ph)), k);
      }
    }
    if(aRnd.y < .012){ p += (n*.03 + flow(p*2.6+uTime*.22+aRnd.x*6.)*.05*(.3+aRnd.x))*uLoose; sz *= .55; }   // 少數沒貼緊的粉
    p = (m*vec4(p,1.)).xyz; n = mat3(m)*n;
  }
}
float solidity(int k){ return k==1 ? 0. : 1.; }

void solve(out vec3 p, out vec3 n, out float tone, out float formed, out float sz, out float fly, out float iw){
  int id = int(aId);
  ivec2 uv = ivec2(id % 512, id / 512);
  vec4 a = texelFetch(uPosA,uv,0), b = texelFetch(uPosB,uv,0);
  vec4 na = texelFetch(uNrmA,uv,0), nb = texelFetch(uNrmB,uv,0);
  vec3 pa=a.xyz, pb=b.xyz, nna=na.xyz, nnb=nb.xyz;
  float sa=1., sb=1.;
  shape(uKA,uMA,pa,nna,floor(na.w+.001),sa);
  shape(uKB,uMB,pb,nnb,floor(nb.w+.001),sb);

  float spatial = .5+.5*sin(flow(a.xyz*.7).x*2.2 + b.y*1.1);
  bool back = uBack==1;
  float K = back ? .74 : .5, rw = back ? .8 : .46;
  float t = clamp((uT - K*(spatial*(1.-rw)+aRnd.x*rw))/(1.-K), 0., 1.);
  float e = t*t*t*(t*(t*6.-15.)+10.);
  fly = 4.*e*(1.-e);

  if(back){
    // 收回：捲成一道細流，繞回原本那團塵
    vec3 cA = uMA[3].xyz, c1 = vec3(-.6,3.1,-1.2), c2 = vec3(-6.4,-.9,1.4);
    float i = 1.-e;
    vec3 sp = i*i*i*cA + 3.*i*i*e*c1 + 3.*i*e*e*c2 + e*e*e*ORBC;
    float tw = e*17.+aRnd.w*.9, rad = (.025+.11*aRnd.y*aRnd.y*aRnd.y)*smoothstep(0.,.25,fly);
    vec3 thread = vec3(cos(tw)*rad, sin(tw)*rad, sin(tw*.7)*rad) + flow(sp*1.6+uTime*.1)*.07*fly;
    p = sp + (pa-cA)*(1.-smoothstep(0.,.26,e)) + (pb-ORBC)*smoothstep(.78,1.,e) + thread;
    formed = max(1.-smoothstep(0.,.1,e), smoothstep(.9,1.,e));
  } else {
    p = mix(pa,pb,e);
    float ss = step(.5, solidity(uKA)*solidity(uKB)), big = .7+.55*ss;
    vec3 w = flow(p*.62 + vec3(0.,uT*1.4,aRnd.x*.22));
    vec3 w2 = flow(p*1.9 + w + 3.);
    p += (w*big + w2*.34 - vec3(0.,.85*ss,0.))*fly;
    // 每顆粉自己的散開幅度，團塊才會化成粉
    p += (aRnd.xyz-.5)*(.35+1.5*aRnd.w*aRnd.w)*sqrt(max(fly,0.))*(1.+ss*vec3(1.9,.7,.7));
    formed = mix(solidity(uKA), solidity(uKB), e)*(1.-fly*.9);
  }
  vec3 tumble = normalize(vec3(sin(aRnd.x*40.+uT*9.), sin(aRnd.y*50.+uT*7.), sin(aRnd.z*60.+uT*8.))+1e-3);
  n = normalize(mix(nna,nnb,e)+1e-4);
  n = normalize(mix(n, tumble, clamp(fly,0.,1.)*.85));
  iw = mix(uKA==0?.22:uKA<2?1.:fract(na.w)*4., uKB==0?.22:uKB<2?1.:fract(nb.w)*4., e);
  tone = mix(a.w,b.w,e);
  sz = mix(sa,sb,e)*mix(.72+.75*aRnd.w*aRnd.w, .62, formed*.9);
  p = ORBC+(p-ORBC)*(1.-uShrink)+uShift;
}
`;

const head = () => PARTICLE_HEAD().replace('${CUPY}', f(CUP.wy));

export const particleVert = () => head() + /* glsl */`
uniform mat4 viewMatrix,projectionMatrix; uniform vec3 cameraPosition;
uniform vec2 uMouse; uniform float uMouseF, uFocus, uClearK, uZoom; uniform vec4 uClear;
out float vL; out float vF; out float vBig;
void main(){
  vec3 p,n; float tone,formed,sz,fly,iw;
  solve(p,n,tone,formed,sz,fly,iw);
  p *= uZoom;                                    // 聚焦：以畫面中心放大整片粉塵
  sz *= uZoom*(1.-smoothstep(11.,26.,uZoom));
  vec4 mv = viewMatrix*vec4(p,1.);
  // 小字的位置，粉塵自己讓開
  if(uClearK > .001){
    float zf = uFocus/max(-mv.z,.1);
    vec2 s = (mv.xy*zf-uClear.xy)/uClear.zw; float d = pow(pow(abs(s.x),4.)+pow(abs(s.y),4.),.25);
    float soft = 1.-formed;   // 只動飄著的粉，不動成形的表面
    if(d<2.4){ float d2 = 1.+d*.5833; mv.xy += s/max(d,.02)*(d2-d)*uClear.zw/zf*uClearK*soft; }
  }
  // 滑鼠撥開：疊加在外，不影響滑動決定的位置
  if(uMouseF > .001){
    vec2 s = mv.xy*(uFocus/max(-mv.z,.1)) - uMouse;
    float d2 = dot(s,s), k = exp(-d2/.075)*uMouseF;
    
    vec3 fl = flow(p*2.3+aRnd.xyz*1.5);
    mv.xy += (normalize(s+1e-4)*.34 + fl.xy*.16)*k;
    mv.z += (.12+.3*aRnd.x)*k;
  }
  vec3 v = normalize(cameraPosition-p);
  float nv = dot(n,v);
  if(nv<0.) n = -n;
  vL = finish(studio(n, v, tone), tone);
  vL += (aRnd.z-.5)*mix(.16,.11,formed);
  vL *= mix(1., .86, clamp(fly,0.,1.));
  vF = formed;
  gl_Position = projectionMatrix*mv;
  float px = uSize*sz*uPx/max(-mv.z,.2);
  gl_PointSize = px<.4 ? 0. : clamp(px, 1., 110.);
  if(px<.4 || -mv.z<.6) gl_Position = vec4(2.,2.,2.,1.);
  vBig = smoothstep(9.,34.,px);
}`;

export const particleFrag = /* glsl */`
precision highp float;
in float vL; in float vF; in float vBig; out vec4 o;
void main(){
  vec2 c = gl_PointCoord*2.-1.; float r = dot(c,c);
  if(r>1.) discard;
  float l = vL + (dot(c, vec2(-.4,-.7))*.09)*(1.-.35*vF);
  if(vBig>0.){                                   // 夠近時就是一顆小球
    vec3 n = vec3(c.x,-c.y,sqrt(1.-r));
    float s = .1+.34*max(dot(n,normalize(vec3(-.45,.8,.55))),0.)+.5*smoothstep(.9,.99,dot(n,normalize(vec3(-.3,.55,.8))))+.22*pow(1.-n.z,3.);
    l = mix(l,s,vBig);
  }
  o = vec4(vec3(clamp(l,.045,.93)),1.);
}`;

// 由正上方看下來的投影，做成地面的接觸陰影
export const shadowVert = () => head() + /* glsl */`
uniform float uGroundY, uSpan;
out float vA;
void main(){
  vec3 p,n; float tone,formed,sz,fly,iw;
  solve(p,n,tone,formed,sz,fly,iw);
  float h = p.y-uGroundY;
  vA = h<-.06 ? 0. : iw*(.55*exp(-max(h,0.)*3.6)+.2*exp(-max(h,0.)*.4));
  if(aRnd.y<.012) vA=0.;
  gl_Position = vec4((p.x+h*.16)/uSpan, -(p.z-h*.05)/uSpan, 0., 1.);
  gl_PointSize = 3.;
}`;
export const shadowFrag = /* glsl */`
precision highp float; in float vA; out vec4 o; uniform float uK;
void main(){ o = vec4(vA*uK,0.,0.,1.); }`;

export const blurFrag = /* glsl */`
precision highp float; in vec2 vUv; out vec4 o; uniform sampler2D uTex; uniform vec2 uDir;
void main(){
  float s=0., w=0.;
  for(int i=-8;i<=8;i++){ float g=exp(-float(i*i)/26.); s+=texture(uTex,vUv+uDir*float(i)).r*g; w+=g; }
  o = vec4(s/w,0.,0.,1.);
}`;
export const quadVert = /* glsl */`
in vec3 position; out vec2 vUv; void main(){ vUv=position.xy*.5+.5; gl_Position=vec4(position.xy,.9999,1.); }`;

export const bgFrag = /* glsl */`
precision highp float; in vec2 vUv; out vec4 o; uniform float uWet;
float h(vec2 p){ return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453); }
void main(){
  float d = length((vUv-vec2(.5,.62))*vec2(1.05,1.));
  float l = mix(.995,.885,smoothstep(.15,1.,d)) - uWet*.055;
  o = vec4(vec3(l+(h(gl_FragCoord.xy)-.5)/255.),1.);
}`;

export const groundVert = /* glsl */`
in vec3 position; uniform mat4 viewMatrix,projectionMatrix; uniform float uGroundY; out vec3 vP;
void main(){ vP=vec3(position.x,uGroundY,position.z); gl_Position=projectionMatrix*viewMatrix*vec4(vP,1.); }`;
export const groundFrag = /* glsl */`
precision highp float; in vec3 vP; out vec4 o;
uniform sampler2D uTex; uniform float uSpan,uShadow,uWet,uDry;
void main(){
  vec2 uv = vec2(vP.x,-vP.z)/uSpan*.5+.5;
  float s = 1.-exp(-texture(uTex,uv).r);
  vec2 e = abs(uv-.5)*2.; s *= 1.-smoothstep(.75,1.,max(e.x,e.y));
  float r = length(vP.xz);
  float wet = uWet*.13*smoothstep(uDry-.6,uDry+.25,r)*(1.-smoothstep(2.2,5.,r));
  float a = 1.-(1.-s*.5*uShadow)*(1.-wet);
  o = vec4(vec3(.06),a);
}`;

/* 霧面實體：粒子到位後，以顆粒狀的雜訊從粉末間長出來 */
export const solidVert = () => /* glsl */`
precision highp float;
${COMMON()} ${DEFORM()}
in vec3 position, normal, color;
uniform mat4 modelMatrix,viewMatrix,projectionMatrix; uniform float uOpen,uTime; uniform int uKind;
out vec3 vN,vP,vO,vV; out float vTone,vPart;
void main(){
  vec3 p=position,n=normal; vO=position;
  if(uKind==3) umbrellaFold(color.g, uOpen, p, n);
  if(uKind==4) cameraMove(color.g, p, n);
  if(uKind==5) phoneMove(color.g, uTime, p);
  if(uKind==6) glassesMove(color.g, p, n);
  vPart = color.g + (uKind==6 ? 1000. : 0.);
  p -= n*.004;
  vec4 w = modelMatrix*vec4(p,1.);
  vP=w.xyz; vN=mat3(modelMatrix)*n; vTone=color.r;
  vec4 mv=viewMatrix*w; vV=mv.xyz;
  gl_Position=projectionMatrix*mv;
}`;
export const solidFrag = () => /* glsl */`
precision highp float;
${COMMON()}
in vec3 vN,vP,vO,vV; in float vTone,vPart; out vec4 o; uniform float uTint;
float lensCover(float y){ float d=clamp((.4-y)/.8,0.,1.); return smoothstep(d,d+.3,uTint*1.3); }
uniform vec3 cameraPosition; uniform float uSolid,uMouseF,uFocus; uniform vec2 uMouse;
void main(){
  float g = hash13(floor(vO*150.)+7.);
  vec2 s = vV.xy*(uFocus/-vV.z)-uMouse;
  float k = uSolid - exp(-dot(s,s)/.06)*uMouseF*1.3;
  if(g >= k) discard;
  if(abs(vPart-1030.)<.5 && hash13(floor(vO*210.)+3.) >= lensCover(vO.y)){   // 透明鏡片：只留一道反光
    float st=abs(vO.x)*.8+vO.y; st=smoothstep(.36,.38,st)*(1.-smoothstep(.5,.52,st))+smoothstep(.56,.57,st)*(1.-smoothstep(.6,.61,st));
    if(hash13(floor(vO*260.)+11.) > st*.34) discard;
    o=vec4(vec3(.66),1.); return;
  }
  vec3 v = normalize(cameraPosition-vP), n = normalize(vN);
  if(dot(n,v)<0.) n=-n;
  float l = finish(studio(n,v,vTone),vTone) + (hash13(floor(vO*230.))-.5)*(vTone<.045?0.:.05);
  if(abs(vPart-1030.)<.5){ float st=abs(vO.x)*.8+vO.y; l += .2*smoothstep(.33,.36,st)*(1.-smoothstep(.52,.55,st))*(.5+vO.y); }   // 墨鏡上的斜反光
  o = vec4(vec3(clamp(l,.04,.93)),1.);
}`;

/* 一顆塵的近照 */
export const grainVert = () => /* glsl */`
precision highp float;
in vec3 position,normal,color,dir; in mat4 instanceMatrix; in float iExt;
uniform mat4 viewMatrix,projectionMatrix;
out vec3 vN,vP,vO; out float vTone,vBody; out mat3 vR;
void main(){
  vec3 p=position+dir*iExt*${f(CELL.reach)};
  vec4 w=instanceMatrix*vec4(p,1.);
  vR=mat3(instanceMatrix); vP=w.xyz; vO=position; vN=normal; vTone=color.r; vBody=color.g;
  gl_Position=projectionMatrix*viewMatrix*w;
}`;
export const grainFrag = () => /* glsl */`
precision highp float; ${COMMON()}
in vec3 vN,vP,vO; in float vTone,vBody; in mat3 vR; out vec4 o; uniform vec3 cameraPosition; uniform float uFocus;
void main(){
  vec3 n=normalize(vN); float tone=vTone;
  if(vBody>.5){
    vec3 a=abs(vN); float m=max(a.x,max(a.y,a.z)), aw=fwidth(m);
    float flatness=smoothstep(${f(CELL.flat)}-aw,${f(CELL.flat)}+aw,m);
    vec3 ax=step(vec3(m-1e-5),a)*sign(vN);
    n=normalize(mix(normalize(vN),ax,flatness));
    // 機殼分模線，只在球面上
    float s=min(abs(a.x-a.y),min(abs(a.y-a.z),abs(a.x-a.z)));
    float seam=(1.-smoothstep(.003,.0075,s))*(1.-flatness);
    tone*=1.-.85*seam; tone+=.05*(hash13(floor(vO*190.))-.5);
    tone=mix(tone,tone*1.25,flatness);
  }
  n=normalize(vR*n); vec3 v=normalize(cameraPosition-vP); if(dot(n,v)<0.) n=-n;
  float l=studio(n,v,tone);
  float d=length(cameraPosition-vP);
  l=mix(l,.955,smoothstep(.6,6.5,d-uFocus)*.93);          // 遠的淡進白色
  o=vec4(vec3(clamp(l,.03,.965)),1.);
}`;

/* 大字：放在 3D 空間裡的平面，粒子才能從前後穿過 */
export const textVert = /* glsl */`
in vec3 position; in vec2 uv; uniform mat4 projectionMatrix; uniform vec4 uRect; uniform float uDepth; out vec2 vUv;
void main(){ vUv=uv; gl_Position=projectionMatrix*vec4(uRect.xy+position.xy*uRect.zw,-uDepth,1.); }`;
export const textFrag = /* glsl */`
precision highp float; in vec2 vUv; out vec4 o; uniform sampler2D uTex; uniform float uGone,uInk,uAspect; uniform vec2 uGrain;
float h(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
float vn(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y); }
void main(){
  float a = texture(uTex,vUv).a;
  if(uGone>0.){                                 // 被粉塵磨掉：成片剝落，邊緣是顆粒
    vec2 q = vUv*vec2(uAspect,1.);
    float n = vn(q*3.1)*.55+vn(q*8.3)*.25 + h(floor(vUv*uGrain))*.2;
    a *= step(uGone*1.02, n+.01);
  }
  if(a<.004) discard;
  o = vec4(vec3(uInk),a);
}`;

/* ---------- 雨 ---------- */
export const RAIN = () => /* glsl */`
uniform mat4 viewMatrix,projectionMatrix,uMU; uniform vec3 cameraPosition;
uniform float uTime,uRain,uOpen;
const float APEX=${f(UMB.apex)}, UR=${f(UMB.R)}, UH=${f(UMB.half)};
const float TOP=3.1, V=7.4, G=6.5, P=1.15;
// 雨滴落點：先看有沒有碰到傘面（球面的一部分），沒有就落地
float hit(vec2 xz, out vec3 n, out float cano){
  vec3 c=(uMU*vec4(0.,APEX-UR,0.,1.)).xyz, u=mat3(uMU)*vec3(0.,1.,0.);
  vec2 d=xz-c.xz; float q=UR*UR-dot(d,d); cano=0.; n=vec3(0.,1.,0.);
  if(q>0.){ float y=c.y+sqrt(q); vec3 m=(vec3(xz.x,y,xz.y)-c)/UR;
    if(dot(m,u)>cos(UH*uOpen*.985)){ n=m; cano=1.; return y+.012; } }
  return GROUND;
}
vec2 column(vec4 r){ float cyc=floor(uTime/P+r.z); vec2 j=fract(sin(cyc*vec2(12.98,78.23)+r.xy*43.7)*437.58);
  return (j-.5)*vec2(8.4,6.4)+vec2(0.,-.4); }
`;
export const rainVert = () => /* glsl */`
precision highp float; ${COMMON()} ${RAIN()}
in vec3 position; in vec4 iR; out float vA; out vec2 vU;
void main(){
  vec3 n; float cano; vec2 xz=column(iR); float yh=hit(xz,n,cano);
  float tau=fract(uTime/P+iR.z)*P, y=TOP-V*tau, len=.2+.22*iR.w;
  float yb=max(y,yh), yt=min(y+len,TOP);
  vec3 c=vec3(xz.x,mix(yb,max(yt,yb),position.y+.5),xz.y);
  vec3 side=normalize(cross(vec3(0.,1.,0.),cameraPosition-c));
  c+=side*position.x*.0085;
  float on=step(iR.w*.98+.01,uRain)*step(yh,y+len);
  vA=on*.5; vU=position.xy+.5;
  gl_Position=on>0.?projectionMatrix*viewMatrix*vec4(c,1.):vec4(2.,2.,2.,1.);
}`;
export const rainFrag = /* glsl */`
precision highp float; in float vA; in vec2 vU; out vec4 o;
void main(){ float e=1.-abs(vU.x*2.-1.); o=vec4(vec3(.34),vA*e*(1.-vU.y*.85)); }`;

export const splashVert = () => /* glsl */`
precision highp float; ${COMMON()} ${RAIN()}
in vec4 iR; in vec4 aS; uniform float uPx; out float vA;
void main(){
  vec3 n; float cano; vec2 xz=column(iR); float yh=hit(xz,n,cano);
  float tau=fract(uTime/P+iR.z)*P-(TOP-yh)/V;
  float life=cano>.5?.62:.26;
  float on=step(iR.w*.98+.01,uRain)*step(0.,tau)*step(tau,life);
  float a=aS.x*2.*PI;
  vec3 t1=normalize(cross(n,vec3(.3,.1,1.))), t2=cross(n,t1);
  vec3 down=normalize(vec3(n.x,0.,n.z)+1e-4);
  vec3 v=n*(cano>.5?.75+.95*aS.y:1.+.7*aS.y)+(t1*cos(a)+t2*sin(a))*(.25+.55*aS.z)+down*cano*(.55+.6*aS.w);
  vec3 p=vec3(xz.x,yh,xz.y)+v*tau-vec3(0.,.5*G*tau*tau,0.);
  vA=on*(1.-smoothstep(life*.55,life,tau));
  vec4 mv=viewMatrix*vec4(p,1.);
  gl_Position=on>0.?projectionMatrix*mv:vec4(2.,2.,2.,1.);
  gl_PointSize=max((.009+.013*aS.y)*(cano>.5?1.:.7)*uPx/-mv.z,1.5);
}`;
export const splashFrag = /* glsl */`
precision highp float; in float vA; out vec4 o;
void main(){ vec2 c=gl_PointCoord*2.-1.; float r=dot(c,c); if(r>1.) discard;
  float l=mix(.2,.62,smoothstep(.0,1.,dot(c,vec2(-.5,-.7))+.4)); o=vec4(vec3(l),vA*.85); }`;

export const rippleVert = () => /* glsl */`
precision highp float; ${COMMON()} ${RAIN()}
in vec3 position; in vec4 iR; out vec2 vU; out float vK;
void main(){
  vec3 n; float cano; vec2 xz=column(iR); float yh=hit(xz,n,cano);
  float tau=fract(uTime/P+iR.z)*P-(TOP-yh)/V; float k=tau/.5;
  float on=step(iR.w*.98+.01,uRain)*step(0.,k)*step(k,1.)*(1.-cano);
  float r=.03+.15*sqrt(max(k,0.));
  vU=position.xy*2.; vK=k;
  gl_Position=on>0.?projectionMatrix*viewMatrix*vec4(xz.x+position.x*2.*r,GROUND+.004,xz.y+position.y*2.*r,1.):vec4(2.,2.,2.,1.);
}`;
export const rippleFrag = /* glsl */`
precision highp float; in vec2 vU; in float vK; out vec4 o;
void main(){ float r=length(vU); float a=smoothstep(.2,.0,abs(r-.82)); o=vec4(vec3(.2),a*.42*(1.-vK)); }`;
