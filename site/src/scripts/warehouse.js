// @ts-nocheck
import { makeCalendar } from './warehouse-calendar.js';
// The marketing warehouse at /counter/marketing (Dec 19 2026): first the angled 3D view, then the page itself.
// Phones get the rooms as plain cards instead of the 3D view. Nothing here posts anywhere: the owner reads, likes, asks
// for changes and leaves orders; Claude on the store computer does the work and schedules in Buffer after a yes in chat.
// The angled warehouse view for wide screens. The code below it owns the data and calls ISO.draw() and ISO.talk().
// World units: x runs down-right, y runs down-left, z is up. Things nearer the viewer have a larger x + y.
const ISO=(()=>{
const S=41,OX=700,OY=190,C=.866,AISLE=6.85,SPEED=3.4;
const P=(x,y,z=0)=>[OX+(x-y)*C*S,OY+(x+y)*.5*S-z*S];
const D=(x,y,z=0)=>[(x-y)*C*S,(x+y)*.5*S-z*S];
const tone=(h,k)=>'#'+[1,3,5].map(i=>Math.min(255,Math.round(parseInt(h.substr(i,2),16)*k)).toString(16).padStart(2,'0')).join('');
const poly=(a,f)=>`<polygon points="${a.map(p=>P(...p).map(n=>n.toFixed(1)).join()).join(' ')}" fill="${f}" stroke="${f}" stroke-width=".6"/>`;
const top=(x,y,z,w,d,c)=>poly([[x,y,z],[x+w,y,z],[x+w,y+d,z],[x,y+d,z]],c);
const left=(x,y,z,w,h,c)=>poly([[x,y,z],[x+w,y,z],[x+w,y,z+h],[x,y,z+h]],c);
const right=(x,y,z,d,h,c)=>poly([[x,y,z],[x,y+d,z],[x,y+d,z+h],[x,y,z+h]],c);
const box=(x,y,z,w,d,h,c)=>left(x,y+d,z,w,h,tone(c,.86))+right(x+w,y,z,d,h,tone(c,.68))+top(x,y,z+h,w,d,c);
const wallText=(x,y,z,s,size,fill,t)=>{const[a,b]=P(x,y,z);return `<text transform="matrix(.866 .5 0 1 ${a} ${b})" text-anchor="${s}" font-family="Arial Black,sans-serif" font-size="${size}" fill="${fill}">${t}</text>`};

// Section floor plans: corner, floor color, where the worker stands, and where boxes go.
const AT={manager:[.5,.5,'#f3d9ae'],planning:[5.6,.5,'#b9e4cd'],writing:[10.7,.5,'#ffd0b5'],design:[15.8,.5,'#ddd0fb'],video:[.5,8.4,'#bfe6ec'],quality:[5.6,8.4,'#d5dce9'],desk:[10.7,8.4,'#ffc9cb'],dock:[15.8,8.4,'#bfcdf5']};
const HOME={manager:[3,1.9],planning:[9,2.9],writing:[13.1,1.8],design:[19.1,2.2],video:[4,10.2],quality:[7.7,9.2],dock:[18.3,10.6]};
const lane=id=>AT[id][0]+4.2,back=id=>AT[id][1]<5;
const slot=(id,i)=>[AT[id][0]+.25+(i%3)*1.08,(back(id)?3.8:11.6)-(i>8?1.05:0),.15+Math.floor(i%9/3)*.8];
const who=id=>({manager:{shirt:'#28246f',skin:'#e8b48c',face:beard},planning:{shirt:'#1b7f5c',skin:'#8d5a3b',hair:bun},writing:{shirt:'#c9480f',skin:'#f0c39d',hair:curls,face:glasses},design:{shirt:'#7c3aed',skin:'#c98d63',cap:'#1d2030'},video:{shirt:'#0e7490',skin:'#e8b48c'},quality:{shirt:'#f8fafc',skin:'#8d5a3b',face:glasses},dock:{shirt:'#1b12c4',skin:'#c98d63'}})[id];

let svg,stage,tops,things=[],men={},view={},jobs=[],els=[],plan='',lift,truck,bubble=null,last=0,tick=0;
const node=(k,html,cls)=>{const g=document.createElementNS('http://www.w3.org/2000/svg','g');if(cls)g.setAttribute('class',cls);g.innerHTML=html;const o={k,g};things.push(o);stage.append(g);return o};
const thing=(x,y,w,d,html,k=0)=>node(x+w/2+y+d/2+k,html);
const B=(x,y,z,w,d,h,c,k=0)=>thing(x,y,w,d,box(x,y,z,w,d,h,c),k);

function backdrop(){
  let b=poly([[20.6,-1,0],[33,-1,0],[33,20,0],[20.6,20,0]],'#8d93a3')+box(-.4,-.4,-.5,21,18.4,.5,'#cfd3da');
  b+=right(-.4,-.4,0,18.4,3.5,'#dfe6f3')+left(-.4,-.4,0,21,3.5,'#eef2fa')+right(-.4,-.4,0,18.4,.6,'#1b12c4')+left(-.4,-.4,0,21,.6,'#2a20dd');
  for(const y of[.6,14.6])b+=right(-.38,y,1.4,2.2,1.3,'#ffffff')+right(-.38,y+.12,1.52,1.96,1.06,'#8fc7ff');
  for(const x of[9.7,14.5])b+=left(x,-.38,1.2,1.5,1.2,'#ffffff')+left(x+.1,-.38,1.3,1.3,1,'#8fc7ff');
  const[a,c]=P(-.4,12.6,3.15);b+=`<image href="/images/warehouse-logo.png" width="350" height="155" transform="matrix(.75 -.433 0 .866 ${a} ${c})"/>`;
  for(const id in AT){const[x,y,f]=AT[id],s=state.sections.find(q=>q.id===id);b+=box(x,y,0,4.5,4.4,.15,s.status==='planned'?'#d4d5dc':f)}
  b+=box(.5,13.6,0,12.4,3.9,.15,'#c9a67a')+top(2.2,14.2,.16,8.6,2.8,'#7fb7a5');
  for(let i=0;i<14;i++)b+=top(.6+i*1.45,6.72,.01,.8,.1,'#f2c230');
  b+=box(.6,5.4,0,19.8,1.1,.34,'#3d4253')+'<g class="slats">';for(let i=0;i<19;i++)b+=top(.7+i,5.45,.35,.12,1,'#6d748a');
  return b+'</g>';
}
function lights(){
  let s='';const col=['#ff4d4d','#ffd24a','#4ade80','#60a5fa'];
  for(let i=0;i<56;i++){const[a,b]=i<30?P(-.4+i*.7,-.4,3.42-(i%2)*.12):P(-.4,(i-29)*.7-.4,3.42-(i%2)*.12);s+=`<circle class="bulb" cx="${a.toFixed(1)}" cy="${b.toFixed(1)}" r="5" fill="${col[i%4]}" style="animation-delay:-${i%4*.35}s"/>`}
  return s;
}
function props(){
  B(1.5,2.4,.15,3,1,.95,'#9a6638',.3);B(1.9,2.75,1.1,1,.14,.7,'#2f3341',.7);B(3.7,2.8,1.1,.22,.22,.24,'#ffffff',.8);B(.8,.8,.15,1,.6,1.6,'#7b849c');
  let cal=box(6,1.1,.5,2.5,.12,1.75,'#28246f')+left(6.08,1.23,.58,2.34,1.25,'#ffffff')+left(6.08,1.23,1.83,2.34,.34,'#d81f27');
  for(let r=0;r<3;r++)for(let i=0;i<4;i++)cal+=left(6.2+i*.55,1.24,.66+r*.38,.42,.28,(r*4+i)%5===2?'#ffd24a':'#dfe5f2');thing(6,1.1,2.5,.12,cal);
  B(11.7,2.4,.15,2.6,1,.95,'#6d7da3',.3);thing(12.2,2.6,1,.6,box(12.2,2.6,1.1,1,.55,.3,'#d81f27')+left(12.35,2.65,1.4,.7,.65,'#ffffff')+[0,1,2].map(i=>left(12.45,2.66,1.55+i*.15,.5,.05,'#8c92a4')).join(''),.8);
  thing(16.2,1.3,2,.2,left(16.3,1.3,.15,.12,2,'#8a5a30')+left(18,1.3,.15,.12,2,'#8a5a30')+left(16.2,1.4,.75,2.05,1.5,'#8a5a30')+left(16.3,1.42,.85,1.85,1.3,'#ffffff')+left(16.4,1.43,1.4,1.65,.65,'#1b12c4')+left(16.4,1.43,1.08,.9,.2,'#d81f27'));
  {const[a,b]=P(2.3,10,.15);thing(2,9.8,.6,.6,`<path d="M${a} ${b-50}l-20 48M${a} ${b-50}l22 44M${a} ${b-50}v54" stroke="#4a5063" stroke-width="5"/>`+box(1.7,9.75,1.3,1.2,.55,.65,'#4a5063'))}
  B(6.3,9.7,.15,2.4,1,.9,'#8f97a8',.3);B(7,9.85,1.05,.8,.7,.55,'#d9a566',.7);
  B(12.4,8.75,.15,1.1,.3,2,'#d81f27');B(12.4,9.05,.15,1.1,.65,.75,'#b5161d',.1);B(11.4,9.95,.15,3,1,.95,'#6f4423',.3);
  thing(11.9,10.6,1.7,.2,box(11.9,10.62,1.1,1.7,.18,.42,'#ffc93a')+wallText(12.75,10.8,1.18,'middle',14,'#1d2030','BOSS'),.6);
  const r=B(20.55,8.6,0,.25,3.6,.3,'#ffc93a');r.k=30.5;
  // Rin's corner
  B(1,14.6,.15,.7,1.6,.6,'#8a5a30');thing(1.2,14.6,.2,1.6,box(1.2,14.6,.75,.2,1.6,1,'#1d2030')+right(1.41,14.72,.85,1.36,.8,'#57a36a')+right(1.42,15.37,.85,.06,.8,'#ffffff'),.2);
  const a=P(3.4,15.2,.15),e=P(8.2,15.2,.15),h=80,m=[(a[0]+e[0])/2,(a[1]+e[1])/2-28];
  node(21.5,`<path d="M${a}v-${h}M${e}v-${h}" stroke="#6f4423" stroke-width="8" stroke-linecap="round"/><ellipse cx="${m[0]}" cy="${m[1]+32}" rx="62" ry="20" opacity=".2" transform="rotate(30 ${m[0]} ${m[1]+32})"/><g class="nap" style="transform-origin:${m[0]}px ${m[1]-60}px"><path d="M${a[0]} ${a[1]-h+8}Q${m[0]} ${m[1]+22} ${e[0]} ${e[1]-h+8}" fill="none" stroke="#6b4a22" stroke-width="3"/><g transform="translate(${m[0]} ${m[1]-12}) rotate(30)"><rect x="18" y="-15" width="44" height="11" rx="5" fill="#2b3050"/><rect x="58" y="-21" width="8" height="16" rx="3" fill="#fff"/><rect x="-28" y="-21" width="52" height="20" rx="10" fill="#22a05a"/><circle cx="-40" cy="-13" r="13" fill="#e8b48c"/><path d="M-54-16q3-15 16-13t11 16z" fill="#d81f27"/><path d="M-62-14Q0 34 72-12L62 5Q0 42-54 4z" fill="#ffc93a"/></g></g><g font-family="Arial Black" fill="#28246f"><text class="zzz" x="${m[0]-38}" y="${m[1]-60}" font-size="17">Z</text><text class="zzz" x="${m[0]-28}" y="${m[1]-68}" font-size="21" style="animation-delay:-1s">Z</text><text class="zzz" x="${m[0]-16}" y="${m[1]-76}" font-size="26" style="animation-delay:-2s">Z</text></g>`);
  const[cx,cy]=P(9.9,15.5,.15);node(25.6,`<g transform="translate(${cx} ${cy})"><ellipse cy="8" rx="64" ry="20" opacity=".2"/><path d="M-30-14-52-2" stroke="#2f3341" stroke-width="5"/><rect x="-82" y="-27" width="44" height="17" rx="8" fill="#96502f"/><rect x="18" y="-82" width="38" height="82" rx="17" fill="#7a3b22" transform="rotate(14 37 0)"/><rect x="25" y="-76" width="24" height="26" rx="11" fill="#96502f" transform="rotate(14 37 0)"/><rect x="-36" y="-20" width="78" height="30" rx="8" fill="#5f2c18"/><rect x="-44" y="-31" width="76" height="20" rx="10" fill="#a85c38"/><rect x="-34" y="-46" width="68" height="20" rx="10" fill="#7a3b22"/><rect x="-24" y="-62" width="13" height="19" rx="3" fill="#1b12c4"/><rect x="0" y="-51" width="22" height="6" rx="3" fill="#1d2030"/></g>`);
  thing(11.2,16.2,1.5,.15,box(11,16.2,.15,1.7,.15,1.05,'#ffffff')+wallText(11.85,16.36,.85,'middle',10,'#28246f','POSTS')+wallText(11.85,16.36,.3,'middle',20,'#d81f27','0'),1);
  state.sections.filter(s=>s.status==='planned'&&AT[s.id]).forEach(s=>{const[x,y]=AT[s.id];let t='';for(let i=0;i<10;i++)t+=left(x+.1+i*.4,y+4.1,.75,.4,.34,i%2?'#1d2030':'#ffc93a');
    for(const q of[.15,4.15]){const[a,b]=P(x+q,y+4.15,.15);t+=`<path d="M${a-13} ${b}l9-34h8l9 34z" fill="#f97316"/><path d="M${a-8} ${b-16}h16l2 8h-20z" fill="#fff"/>`}node(x+y+8.3,t)});
}
function signs(){
  let h='';const waiting=state.orders.filter(o=>o.status==='waiting').length;
  state.sections.forEach(s=>{
    const at=AT[s.id],rin=s.id==='rin';if(!at&&!rin)return;
    const[a,b]=rin?P(9.8,17.5,1.1):back(s.id)?P(at[0]+2.2,-.4,3.75):P(at[0]+2.2,8.4,2.85);
    const name=s.id==='manager'?'Manager':s.name,note=roomNote(s,state.posts.filter(p=>p.stage===s.id),waiting),w=Math.max(name.length*12.4,note.length*9)+28;
    const c=s.status==='working'?'#8a5a00':rin?'#8a5a30':s.status==='planned'?'#555b6c':s.id==='desk'?'#c0151d':'#1b12c4';
    h+=`<g class="isign" role="button" tabindex="0" data-room="${s.id}" aria-label="Ask ${name.replace(/[<&"]/g,'')} what is going on"><rect x="${a-w/2}" y="${b}" width="${w}" height="54" rx="9" fill="${c}" stroke="#fff" stroke-width="2"/><text x="${a}" y="${b+23}" text-anchor="middle" font-weight="700" font-size="21" fill="#fff"></text><text x="${a}" y="${b+44}" text-anchor="middle" font-size="17" fill="#fff"></text></g>`});
  tops.innerHTML=h;
  tops.querySelectorAll('.isign').forEach(g=>{const s=state.sections.find(x=>x.id===g.dataset.room),t=g.querySelectorAll('text');t[0].textContent=s.id==='manager'?'Manager':s.name;t[1].textContent=roomNote(s,state.posts.filter(p=>p.stage===s.id),waiting)});
}
function build(){
  const host=$('iso');
  host.innerHTML='<svg viewBox="30 8 1440 1000" role="group" aria-label="Warehouse floor"><g id="ibase"></g><g id="istage"></g><g id="itops"></g><foreignObject id="ibub" width="250" height="150"><div><span></span></div></foreignObject></svg>';
  svg=host.firstChild;stage=$('istage');tops=$('itops');things=[];els=[];
  $('ibase').innerHTML=backdrop()+(document.body.classList.contains('december')?lights():'');
  props();
  const old=men;men={};
  state.sections.filter(s=>HOME[s.id]&&s.status!=='planned').forEach(s=>{
    const o=node(0,`<ellipse rx="19" ry="9" opacity=".22"/><g class="flip">${person(0,0,who(s.id))}<g class="carry"><path d="M-17-50h34v28h-34z" fill="#d9a566" stroke="#8a5a24" stroke-width="2"/><path d="M-5-50H5v28H-5z" fill="#f1dcb9"/></g></g>`,'man');
    o.g.dataset.room=s.id;const[x,y]=HOME[s.id],prev=old[s.id];
    men[s.id]=Object.assign(o,{id:s.id,home:[x,y],x:prev?prev.x:x,y:prev?prev.y:y,path:[],job:null,rest:3+Math.random()*12});place(men[s.id])});
  Object.keys(view).forEach(id=>{if(view[id]==='carried')delete view[id]});jobs=[];
  lift=node(0,`<g class="fork">${box(0,0,.2,1.7,.9,.55,'#ffc93a')}${box(1.5,-.02,.1,.12,.94,1.9,'#2f3341')}${box(1.62,0,.3,.9,.9,.08,'#2f3341')}<g class="load">${box(1.66,.05,.38,.8,.8,.75,'#d9a566')}</g><g transform="translate(${P(.75,.4,.6)}) scale(.85)">${person(0,10,{shirt:'#28246f',skin:'#e8b48c'})}</g>${box(0,.62,.2,1.45,.3,.62,'#ffc93a')}${[.35,1.25].map(x=>{const[a,b]=P(x,.93,.2);return `<ellipse cx="${a}" cy="${b}" rx="8" ry="10" fill="#15182a"/><circle cx="${a}" cy="${b}" r="3" fill="#cfd3dc"/>`}).join('')}</g>`);
  Object.assign(lift,{x:1,dir:1});
  truck=node(60,`${box(21.6,8.9,.5,4.2,2.5,2.4,'#ffffff')}${left(21.6,11.41,1.1,4.2,.38,'#d81f27')}${left(21.6,11.41,1.52,4.2,.38,'#1b12c4')}${box(25.85,9,.5,1.5,2.3,1.7,'#1b12c4')}${right(27.36,9.2,1.3,1.9,.7,'#cfeaff')}${left(26.2,11.31,1.3,.9,.7,'#cfeaff')}${[22.4,26.5].map(x=>{const[a,b]=P(x,11.45,.45);return `<ellipse cx="${a}" cy="${b}" rx="15" ry="19" fill="#15182a"/><ellipse cx="${a}" cy="${b}" rx="6" ry="8" fill="#cfd3dc"/>`}).join('')}`,'lorry');
  svg.onclick=e=>{const c=e.target.closest('[data-id],[data-room]');if(!c)return;if(c.dataset.id){picked=picked===c.dataset.id?null:c.dataset.id;redraw()}else talkTo(c.dataset.room,true)};
  svg.onkeydown=e=>{if((e.key==='Enter'||e.key===' ')&&e.target.closest('[data-id],[data-room]')){e.preventDefault();e.target.closest('[data-id],[data-room]').dispatchEvent(new MouseEvent('click',{bubbles:true}))}};
}
const redraw=()=>window.dispatchEvent(new Event('redraw'));
function crates(){
  const focus=document.activeElement&&svg.contains(document.activeElement)&&document.activeElement.dataset.id;
  els.forEach(o=>o.g.remove());things=things.filter(o=>!els.includes(o));els=[];
  Object.keys(AT).forEach(id=>state.posts.filter(p=>view[p.id]===id).sort((a,b)=>a.date.localeCompare(b.date)).forEach((p,i)=>{
    const[x,y,z]=slot(id,i),n=day(p.date).getDate(),[bx,by]=P(x+.95,y,z+.95),mark=p.question?'?':p.change?'!':p.wordsOk?'✓':'';
    const o=node(x+y+.95+z*.6,box(x,y,z,.95,.95,.78,picked===p.id?'#ffd24a':'#d9a566')+top(x+.35,y,z+.781,.25,.95,'#f1dcb9')+wallText(x+.48,y+.95,z+.46,'middle',11,'#2b1a05',fmt(day(p.date),{weekday:'short'}))+wallText(x+.48,y+.95,z+.08,'middle',17,'#2b1a05',n)+(mark?`<circle cx="${bx}" cy="${by}" r="12" fill="${mark==='✓'?'#15803d':'#c0151d'}" stroke="#fff" stroke-width="2"/><text x="${bx}" y="${by+6}" text-anchor="middle" font-weight="700" font-size="17" fill="#fff">${mark}</text>`:''),'icrate');
    const g=o.g;g.dataset.id=p.id;g.setAttribute('role','button');g.setAttribute('tabindex','0');g.setAttribute('aria-pressed',picked===p.id);
    g.setAttribute('aria-label',fmt(day(p.date),{weekday:'long',month:'long',day:'numeric'})+': '+p.title+(mark==='?'?', has a question for you':mark==='!'?', change waiting':mark?', approved':''));
    const t=document.createElementNS('http://www.w3.org/2000/svg','title');t.textContent=p.title;g.prepend(t);els.push(o)}));
  sort();if(focus){const o=els.find(q=>q.g.dataset.id===focus);if(o)o.g.focus()}
}
function sort(){things.sort((a,b)=>a.k-b.k);let next=null;for(let i=things.length-1;i>=0;i--){const g=things[i].g;if(g.nextSibling!==next)stage.insertBefore(g,next);next=g}}

function draw(){
  const key=state.sections.map(s=>s.id+s.name+(s.status==='planned')).join();
  const fresh=!svg;if(key!==plan){build();plan=key}
  const jump=fresh||calm()||document.hidden||innerWidth<861;
  if(jump&&!fresh){jobs=[];Object.values(men).forEach(m=>{m.job=null;hold(m,false);if(m.x!==m.home[0]||m.y!==m.home[1])go(m,m.id,m.home)})}
  state.posts.forEach(p=>{
    const was=view[p.id];if(jump&&was==='dock'&&p.stage==='posted'||!jump&&was&&was!=='posted'&&p.stage==='posted')depart();
    if(jump||!was||p.stage==='posted'||!AT[p.stage])view[p.id]=p.stage;
    else if(was!==p.stage&&was!=='carried'&&!jobs.some(j=>j.id===p.id))jobs.push({id:p.id,from:was})});
  Object.keys(view).forEach(id=>{if(!state.posts.some(p=>p.id===id))delete view[id]});
  Object.values(men).forEach(m=>m.g.classList.toggle('working',state.sections.find(s=>s.id===m.id).status==='working'));
  signs();crates();
}
function depart(){if(!calm()&&truck)truck.t=0}
function hold(m,on){m.g.classList.toggle('holding',on)}
const inside=m=>Object.keys(AT).find(id=>back(id)===(m.y<AISLE)&&m.x>=AT[id][0]&&m.x<=AT[id][0]+4.7);
function go(m,id,end){
  const L=lane(id),now=Math.abs(m.y-AISLE)<.05?null:inside(m);
  m.path=now===id?[[L,m.y]]:now?[[lane(now),m.y],[lane(now),AISLE],[L,AISLE]]:[[m.x,AISLE],[L,AISLE]];
  m.path.push([L,end[1]],end);
}
function place(m){
  const z=m.y>5.35&&m.y<6.55?.36:.1,[a,b]=P(m.x,m.y,z);m.g.setAttribute('transform',`translate(${a.toFixed(1)} ${b.toFixed(1)})`);m.k=m.x+m.y+.1;
}
const drop=id=>[lane(id),back(id)?4.3:12];
function arrive(m){
  const j=m.job;
  if(!j){if(m.x!==m.home[0]||m.y!==m.home[1])go(m,m.id,m.home);else m.rest=8+Math.random()*16;return}
  const p=state.posts.find(q=>q.id===j.id);
  if(!j.up){
    if(!p||view[j.id]!==j.from||p.stage===j.from||!AT[p.stage]){m.job=null;go(m,m.id,m.home);return}
    j.up=true;j.to=p.stage;view[j.id]='carried';hold(m,true);crates();go(m,j.to,drop(j.to));
  }else{
    hold(m,false);m.job=null;if(p){view[j.id]=AT[p.stage]&&p.stage!==j.to?j.to:p.stage;if(view[j.id]!==p.stage)jobs.push({id:j.id,from:j.to})}
    crates();go(m,m.id,m.home);
  }
}
function step(dt){
  for(let i=0;i<jobs.length;i++){const j=jobs[i],p=state.posts.find(q=>q.id===j.id),m=men[j.from]||men[p&&p.stage]||men.manager||Object.values(men)[0];
    if(m&&!m.job){jobs.splice(i--,1);m.job=j;go(m,j.from,drop(j.from))}}
  for(const m of Object.values(men)){
    if(m.path.length){
      const[x,y]=m.path[0],dx=x-m.x,dy=y-m.y,d=Math.hypot(dx,dy),s=SPEED*dt*(m.job?1.25:1);
      if(d<=s){m.x=x;m.y=y;m.path.shift();if(!m.path.length){m.g.classList.remove('walk');arrive(m)}}
      else{m.x+=dx/d*s;m.y+=dy/d*s;if(Math.abs(dx-dy)>.01)m.g.classList.toggle('turn',dx-dy>0)}
      if(m.path.length)m.g.classList.add('walk');place(m);
    }else if((m.rest-=dt)<0&&!m.g.classList.contains('working')&&!m.g.classList.contains('talking')){
      const x=1+Math.random()*18.5;m.path=[[lane(m.id),m.y],[lane(m.id),AISLE],[x,AISLE]];
    }
  }
  const busy=document.body.classList.contains('busy');lift.x+=lift.dir*dt*(busy?3:1.1);if(lift.x>17.6)lift.dir=-1;if(lift.x<.8)lift.dir=1;
  const[a,b]=D(lift.x,7.2);lift.g.setAttribute('transform',`translate(${a.toFixed(1)} ${b.toFixed(1)})`);lift.k=lift.x+8.5;
  if(truck.t!=null){truck.t+=dt;const t=truck.t,u=t<1?0:t<5?Math.pow((t-1)/4,2)*16:t<7?16:t<11?16*Math.pow(1-(t-7)/4,2):0,[p,q]=D(u,0);truck.g.setAttribute('transform',`translate(${p} ${q})`);if(t>11)truck.t=null}
}
function frame(now){
  const dt=Math.min(.05,(now-last)/1000);last=now;
  if(svg&&!calm()&&innerWidth>860&&$('work').dataset.view==='floor'){step(dt);if(++tick%4===0)sort()}
  if(bubble){const m=men[bubble],at=AT[bubble],[a,b]=m?P(m.x,m.y,2.15):at?P(at[0]+2.2,at[1]+2.2,2.2):P(5.2,15.2,2.6),f=$('ibub');f.setAttribute('x',Math.max(34,a-125));f.setAttribute('y',Math.max(10,b-150))}
  requestAnimationFrame(frame);
}
requestAnimationFrame(t=>{last=t;frame(t)});
function talk(id,text){
  if(!svg)return;stage.querySelectorAll('.talking').forEach(g=>g.classList.remove('talking'));
  bubble=text?id:null;const d=$('ibub').firstChild;d.classList.toggle('on',!!text);if(text){d.firstChild.textContent=text;if(men[id])men[id].g.classList.add('talking')}
}
return{draw,talk,peek:()=>({view:{...view},jobs:jobs.length,men:Object.fromEntries(Object.entries(men).map(([k,m])=>[k,[+m.x.toFixed(1),+m.y.toFixed(1),!!m.job]])),truck:truck&&truck.t})};
})();

const $=id=>document.getElementById(id);
let state=null,version=-1,pin='',picked=null,shown='',timer=0;
const el=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!=null)n.textContent=text;return n};
const day=d=>{const [y,m,x]=d.split('-').map(Number);return new Date(y,m-1,x)};
const fmt=(d,o)=>d.toLocaleDateString('en-US',o);
const when=s=>new Date(s).toLocaleString('en-US',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
const person=(x,y,o)=>`<g transform="translate(${x} ${y})"><g class="p"><path d="M-9-24h7V0h-7zM2-24h7V0H2z" fill="#2b3050"/><path d="M-12-3h11v4h-11zM1-3h12v4H1z" fill="#15182a"/><rect x="-14" y="-52" width="28" height="32" rx="8" fill="${o.shirt}"/><g class="armL"><rect x="-21" y="-50" width="8" height="25" rx="4" fill="${o.shirt}"/><circle cx="-17" cy="-25" r="4.5" fill="${o.skin}"/></g><g class="armR"><rect x="13" y="-50" width="8" height="25" rx="4" fill="${o.shirt}"/><circle cx="17" cy="-25" r="4.5" fill="${o.skin}"/>${o.hold||''}</g><g class="head"><circle cy="-66" r="15" fill="${o.skin}"/>${o.hair||''}<path d="M-16-69Q-14-85 0-85T16-69Z" fill="${o.cap||'#d81f27'}"/><rect x="-20" y="-72" width="22" height="5" rx="2.5" fill="${o.cap||'#d81f27'}"/><g class="eyes"><circle cx="-7" cy="-63" r="2.3"/><circle cx="3" cy="-63" r="2.3"/></g><path d="M-7-57q5 5 10 0" fill="none" stroke="#1d2030" stroke-width="2" stroke-linecap="round"/>${o.face||''}</g></g></g>`;
const bun='<circle cx="15" cy="-62" r="6" fill="#2a1a12"/>',curls='<path d="M-15-66q-5 14 3 17M15-66q6 14-2 18" stroke="#4a2c17" stroke-width="6" fill="none" stroke-linecap="round"/>',glasses='<path d="M-11-67h8v7h-8zM-1-67h8v7h-8zM-3-64h2" fill="none" stroke="#1d2030" stroke-width="1.6"/>',beard='<path d="M-13-61q13 22 26 0-5 4-13 4t-13-4z" fill="#5a3418"/>';
const clip='<g><rect x="9" y="-36" width="18" height="23" rx="2" fill="#a8732f"/><path d="M12-32h12v16H12z" fill="#fff"/><path d="M14-28h8M14-24h8M14-20h5" stroke="#5b6072"/></g>';
const desk=(x,w,c)=>`<rect x="${x}" y="92" width="${w}" height="7" rx="2" fill="${c}"/><path d="M${x+5} 99h${w-10}v31h-${w-10}z" fill="${c}"/><path d="M${x+5} 99h${w-10}v31h-${w-10}z" opacity=".18"/>`;
const SETS={
manager:()=>`<rect x="20" y="22" width="62" height="42" rx="3" fill="#b98548"/><path d="M27 29h18v13H27z" fill="#fff"/><path d="M51 31h24v10H51z" fill="#ffe27a"/><path d="M30 47h22v11H30z" fill="#9fd0ff"/><path d="M58 46h16v13H58z" fill="#fff"/>${person(176,128,{shirt:'#28246f',skin:'#e8b48c',face:beard})}${desk(52,150,'#8a5a30')}<rect x="76" y="62" width="44" height="28" rx="3" fill="#2f3341"/><g class="screen"><path d="M81 68h26M81 74h33M81 80h18" stroke="#7ee0a1" stroke-width="3"/></g><path d="M95 90h7v3h-7z" fill="#2f3341"/><rect x="134" y="81" width="11" height="11" rx="2" fill="#fff"/><path d="M145 83q6 3 0 7" fill="none" stroke="#fff" stroke-width="2"/><path class="steam" d="M137 78q-3-4 0-8t0-7" fill="none" stroke="#fff" stroke-width="2.5"/>`,
planning:()=>{let c='';for(let r=0;r<3;r++)for(let i=0;i<5;i++)c+=`<rect x="${31+i*19}" y="${42+r*18}" width="15" height="14" fill="${(r*5+i)%4===1?'#ffe27a':'#eef1f8'}"/>`;return `<rect x="24" y="20" width="106" height="80" rx="4" fill="#fff" stroke="#28246f" stroke-width="3"/><path d="M24 22h106v13H24z" fill="#d81f27"/><path d="M42 14v12M112 14v12" stroke="#28246f" stroke-width="4"/>${c}<path d="m52 46 8 7m0-7-8 7M90 64l8 7m0-7-8 7" stroke="#d81f27" stroke-width="2.5"/>${person(178,130,{shirt:'#1b7f5c',skin:'#8d5a3b',hair:bun,hold:'<path d="M17-25 30-52" stroke="#6b4a22" stroke-width="3"/>'})}`},
writing:()=>`<rect x="24" y="18" width="58" height="40" fill="#8fc7ff" stroke="#fff" stroke-width="5"/><path d="M53 18v40M24 38h58" stroke="#fff" stroke-width="3"/>${person(172,128,{shirt:'#c9480f',skin:'#f0c39d',hair:curls,face:glasses})}${desk(56,142,'#5d6b8c')}<g class="sheet"><path d="M88 46h32v34H88z" fill="#fff"/><path d="M93 53h22M93 59h22M93 65h14" stroke="#8c92a4" stroke-width="2"/></g><path d="M80 74h48l6 18H74z" fill="#d81f27"/><path d="M82 82h44M80 87h48" stroke="#fff" stroke-width="3" stroke-dasharray="4 3"/>`,
design:()=>`<path d="M70 34 48 130M70 34l26 96" stroke="#8a5a30" stroke-width="5"/><rect x="36" y="36" width="72" height="56" fill="#fff" stroke="#8a5a30" stroke-width="3"/><path d="M42 42h60v22H42z" fill="#1b12c4"/><path d="M46 70h36v7H46z" fill="#d81f27"/><circle cx="92" cy="78" r="7" fill="#ffc93a"/>${LIVE('design',person(174,130,{shirt:'#7c3aed',skin:'#c98d63',cap:'#1d2030',hold:'<path d="M17-25 26-46" stroke="#8a5a30" stroke-width="3"/><circle cx="27" cy="-49" r="4" fill="#d81f27"/>'}))}`,
video:()=>`<path d="M76 80 54 130M76 80l22 50M76 80v50" stroke="#2f3341" stroke-width="5"/><rect x="48" y="50" width="54" height="32" rx="4" fill="#2f3341"/><path d="m102 60 18-9v30l-18-9z" fill="#4a5063"/><circle cx="62" cy="44" r="10" fill="#4a5063"/><circle cx="86" cy="43" r="12" fill="#4a5063"/><circle cx="56" cy="58" r="3" fill="#ff4d4d"/>${LIVE('video',person(174,130,{shirt:'#0e7490',skin:'#e8b48c'}))}`,
quality:()=>`${desk(34,104,'#5d6b8c')}<rect x="54" y="62" width="40" height="30" fill="#d9a566" stroke="#8a5a24" stroke-width="2"/><g class="lens"><circle cx="92" cy="62" r="19" fill="#cfeaff" fill-opacity=".7" stroke="#28246f" stroke-width="6"/><path d="m106 77 14 15" stroke="#28246f" stroke-width="8" stroke-linecap="round"/></g>${LIVE('quality',person(176,130,{shirt:'#f8fafc',skin:'#8d5a3b',face:glasses,hold:clip}))}`,
desk:()=>`<rect x="30" y="20" width="76" height="48" fill="#8fc7ff" stroke="#fff" stroke-width="5"/><path d="M30 60q20-16 38-4t38-8v20H30z" fill="#57a36a"/><path d="M134 58q0-18 22-18t22 18v54h-44z" fill="#d81f27"/><path d="M128 84h56v10h-56z" fill="#a5141b"/>${desk(46,160,'#6f4423')}<path d="M70 84h56v15H70z" fill="#ffc93a"/><text x="98" y="96" text-anchor="middle" font-family="Arial Black,sans-serif" font-size="12" fill="#1d2030">BOSS</text><g class="bell"><path d="M176 91q0-16 12-16t12 16z" fill="#ffc93a" stroke="#8a6400" stroke-width="2"/><circle cx="188" cy="73" r="3" fill="#8a6400"/></g>`,
dock:()=>`<rect x="20" y="20" width="124" height="108" fill="#9bd1ff"/><path d="M20 112h124v18H20z" fill="#6b7284"/><path d="M20 20h124v12H20z" fill="#b5bac6"/><path d="M20 24h124M20 29h124" stroke="#8d93a3"/><circle cx="122" cy="48" r="9" fill="#ffe27a"/><g class="truck"><rect x="46" y="58" width="62" height="50" rx="3" fill="#fff"/><path d="M46 80h62v9H46z" fill="#d81f27"/><path d="M46 70h62v8H46z" fill="#1b12c4"/><path d="M108 72h16l10 16v20h-26z" fill="#1b12c4"/><path d="M113 77h9l6 11h-15z" fill="#cfeaff"/></g><circle cx="64" cy="110" r="9" fill="#1d2030"/><circle cx="118" cy="110" r="9" fill="#1d2030"/><circle cx="64" cy="110" r="3.5" fill="#cfd3dc"/><circle cx="118" cy="110" r="3.5" fill="#cfd3dc"/><circle class="puff" cx="38" cy="104" r="6" fill="#fff"/>${person(184,130,{shirt:'#1b12c4',skin:'#c98d63',hold:clip})}`};
SETS.rin=()=>`<path d="M96 24v104M334 24v104" stroke="#6f4423" stroke-width="8" stroke-linecap="round"/><g class="hammock"><path d="M96 40Q215 150 334 40" fill="none" stroke="#6b4a22" stroke-width="2"/><g transform="rotate(4 215 88)"><rect x="240" y="76" width="62" height="13" rx="6" fill="#2b3050"/><rect x="296" y="68" width="10" height="20" rx="4" fill="#fff"/><rect x="178" y="68" width="70" height="25" rx="12" fill="#22a05a"/><rect x="196" y="66" width="40" height="8" rx="4" fill="#e8b48c"/><circle cx="163" cy="74" r="16" fill="#e8b48c"/><path d="M146 70q4-18 20-16t13 20z" fill="#d81f27"/><path d="M162 82q4 3 8 0" fill="none" stroke="#1d2030" stroke-width="2"/></g><path d="M130 66Q215 124 310 60L304 76Q215 132 138 82z" fill="#ffc93a"/><path d="M152 80Q215 120 292 76" fill="none" stroke="#d81f27" stroke-width="4"/></g><g font-family="Arial Black,sans-serif" fill="#28246f"><text class="zzz" x="168" y="46" font-size="16">Z</text><text class="zzz" x="178" y="40" font-size="20" style="animation-delay:-1s">Z</text><text class="zzz" x="190" y="34" font-size="24" style="animation-delay:-2s">Z</text></g><path d="M22 128V96h50v32" fill="#8a5a30"/><rect x="18" y="58" width="58" height="38" rx="4" fill="#1d2030"/><g class="screen"><rect x="23" y="63" width="48" height="28" fill="#57a36a"/><path d="M47 63v28" stroke="#fff" stroke-width="2"/><circle cx="47" cy="77" r="6" fill="none" stroke="#fff" stroke-width="2"/></g><path d="M196 128h52v-6h-52z" fill="#fff"/><path d="m206 122 28 0-14-14z" fill="#ffc93a"/><circle cx="218" cy="117" r="2.5" fill="#d81f27"/><circle cx="225" cy="119" r="2" fill="#d81f27"/><rect x="262" y="110" width="11" height="18" rx="2" fill="#d81f27"/><path d="M374 101 394 116" stroke="#2f3341" stroke-width="4"/><rect x="424" y="46" width="25" height="64" rx="11" fill="#7a3b22" transform="rotate(17 436 108)"/><rect x="430" y="50" width="16" height="17" rx="7" fill="#96502f" transform="rotate(17 436 108)"/><rect x="384" y="100" width="54" height="23" rx="5" fill="#5f2c18"/><path d="M390 123h7v5h-7zM426 123h7v5h-7z" fill="#2b1a05"/><rect x="378" y="90" width="56" height="15" rx="7" fill="#96502f"/><rect x="352" y="90" width="30" height="12" rx="6" fill="#96502f"/><rect x="386" y="78" width="50" height="14" rx="7" fill="#7a3b22"/><path d="M398 112h12" stroke="#d9a566" stroke-width="4" stroke-linecap="round"/><rect x="394" y="64" width="10" height="15" rx="2" fill="#1b12c4"/><rect x="412" y="74" width="16" height="5" rx="2" fill="#1d2030"/><rect x="474" y="92" width="92" height="36" rx="3" fill="#fff" stroke="#28246f" stroke-width="3"/><text x="520" y="106" text-anchor="middle" font-family="Segoe UI,sans-serif" font-weight="700" font-size="9" fill="#28246f">POSTS BY RIN</text><text x="520" y="123" text-anchor="middle" font-family="Arial Black,sans-serif" font-size="16" fill="#d81f27">0</text>`;
const EXCUSES=['Five more minutes...','The recliner is for my second nap.','I was just about to start.','My break started in 2019.','Have you tried asking Writing?','I\'m supervising. With my eyes closed.','Is it Friday yet?','I\'ll circle back on that. I won\'t.','Nobody told me we had jobs.'];
let excuse=0;
const LIVE=(id,who)=>state.sections.find(s=>s.id===id).status==='planned'?'':who;
const TAPE='<g><path d="M0 96h240v15H0z" fill="#ffc93a"/><path d="M4 111l15-15h16l-15 15zM44 111l15-15h16l-15 15zM84 111l15-15h16l-15 15zM124 111l15-15h16l-15 15zM164 111l15-15h16l-15 15zM204 111l15-15h16l-15 15z" fill="#1d2030"/><path d="m176 130 12-38h8l12 38z" fill="#f97316"/><path d="M184 106h16l3 9h-22z" fill="#fff"/><path d="M170 128h44v6h-44z" fill="#c2560a"/><circle class="lamp" cx="40" cy="88" r="8" fill="#ff8a1f"/></g>';
const WALL={manager:'#f6e3c5',planning:'#d7f0e3',writing:'#ffe3d1',design:'#e9e0ff',video:'#d3eef3',quality:'#e3e8f2',desk:'#ffe0e1',dock:'#dbe3f4',rin:'linear-gradient(#cfe9f5 81%,#b29b7c 81%)'};
const LIFT='<svg class="lift" viewBox="0 0 96 60" aria-hidden="true"><path d="M70 2v50h22" fill="none" stroke="#2f3341" stroke-width="5"/><g class="load"><rect x="73" y="24" width="23" height="24" fill="#d9a566" stroke="#8a5a24" stroke-width="2"/></g><path d="M26 30V6h30l8 26" fill="none" stroke="#2f3341" stroke-width="4"/><circle cx="43" cy="18" r="8" fill="#e8b48c"/><path d="M34 16q1-10 9-10t10 10z" fill="#d81f27"/><path d="M36 26h15v12H36z" fill="#28246f"/><path d="M8 30h22l6 8h32v14H8z" fill="#ffc93a"/><circle cx="22" cy="52" r="8" fill="#1d2030"/><circle cx="58" cy="52" r="8" fill="#1d2030"/></svg>';

function chat(id){
  const s=state.sections.find(x=>x.id===id),ps=state.posts.filter(p=>p.stage===id).sort((a,b)=>a.date.localeCompare(b.date)),n=ps.length;
  if(s.status==='planned')return "This section isn't built yet.";
  if(id==='manager'){const w=state.orders.filter(o=>o.status==='waiting').length;return w?w+(w===1?' order':' orders')+' waiting. I check about once an hour.':'No orders waiting. What should we make?'}
  if(id==='rin')return EXCUSES[excuse++%EXCUSES.length];
  if(id==='planning'){const last=state.posts.map(p=>p.date).sort().pop();return last?'Posts are planned through '+fmt(day(last),{month:'long',day:'numeric'})+'.':'Nothing planned yet.'}
  if(id==='desk')return n?n+(n===1?' post needs':' posts need')+' your final yes!':'Nothing needs your final yes yet.';
  if(id==='dock')return n?'Next one out: '+fmt(day(ps[0].date),{weekday:'long'})+' at '+ps[0].time+'.':'Nothing scheduled.';
  const q=ps.find(p=>p.question);if(q)return 'I have a question about "'+q.title+'"';
  return n?n+(n===1?' post':' posts')+' waiting here.':'All caught up!';
}
let bubbleTimer;
function talkTo(id,loud){
  document.querySelectorAll('.talking').forEach(r=>r.classList.remove('talking'));document.querySelectorAll('.bubble.on').forEach(b=>b.classList.remove('on'));
  const r=$('r-'+id);if(!r)return;const b=r.querySelector('.bubble');b.textContent=chat(id);b.classList.add('on');r.classList.add('talking');ISO.talk(id,b.textContent);
  if(loud)$('live').textContent=b.textContent;
  clearTimeout(bubbleTimer);bubbleTimer=setTimeout(()=>{b.classList.remove('on');r.classList.remove('talking');ISO.talk(id,'')},4500);
}
const calm=()=>document.body.classList.contains('calm');
function setCalm(on){document.body.classList.toggle('calm',on);$('still').textContent=on?'Play animation':'Pause animation'}
function party(from){
  if(calm()||!from)return;const b=from.getBoundingClientRect();document.body.classList.add('cheer');setTimeout(()=>document.body.classList.remove('cheer'),1600);
  for(let i=0;i<36;i++){const c=el('span','bit');c.style.cssText=`left:${b.x+b.width/2}px;top:${b.y}px;background:${['#d81f27','#1b12c4','#ffc93a','#fff','#22a05a'][i%5]}`;document.body.append(c);
    const x=(Math.random()-.5)*460,y=-120-Math.random()*200;c.animate([{transform:'none'},{transform:`translate(${x*.7}px,${y}px) rotate(300deg)`,offset:.4,easing:'ease-in'},{transform:`translate(${x}px,${y+520}px) rotate(900deg)`,opacity:.2}],{duration:1500+Math.random()*700,easing:'ease-out'}).onfinish=()=>c.remove()}
}
function roomNote(s,posts,orders){
  if(s.id==='rin')return 'On break';
  if(s.status==='planned')return 'Not built yet';
  if(s.status==='working')return 'Working';
  if(s.id==='manager')return orders?orders+(orders===1?' order waiting':' orders waiting'):'Ready';
  if(!posts.length)return s.id==='desk'?'Nothing waiting':'Ready';
  return posts.length+(s.id==='dock'?' scheduled':' waiting');
}
let built='';
function buildFloor(){
  const f=$('floor');f.textContent='';
  state.sections.forEach((s,i)=>{
    if(i===4){const a=el('div','aisle');a.innerHTML='<div class="belt"></div>'+LIFT;f.append(a)}
    const r=el('article','room');r.id='r-'+s.id;
    const sign=el('div','sign');sign.append(el('h2','',s.name),el('span','note'));
    const sc=el('button','scene');sc.style.background=WALL[s.id];sc.setAttribute('aria-label','Ask '+s.name+' what is going on');
    const h=day(state.posts[0]?state.posts[0].date:'2026-01-01').getDate()*-0.1-i*0.37;
    sc.innerHTML=s.id==='rin'?'<svg viewBox="0 0 580 150" preserveAspectRatio="xMidYMax meet" aria-hidden="true">'+SETS.rin()+'</svg>':'<svg viewBox="0 0 240 150" aria-hidden="true"><path d="M0 122h240v28H0z" fill="#8b7355" opacity=".45"/><path d="M0 120h240v4H0z" fill="#3a3f50" opacity=".35"/><g class="set">'+SETS[s.id]()+'</g>'+(s.status==='planned'?TAPE:'')+'</svg>';
    sc.querySelectorAll('.p,.eyes,.head,.armL,.armR').forEach(n=>n.style.animationDelay=h+'s');
    sc.append(el('span','bubble'));sc.onclick=()=>talkTo(s.id,true);
    r.append(sign,sc,el('p','job',s.job),el('div','crates'));f.append(r)});
}
function drawFloor(){
  const f=$('floor'),focus=document.activeElement&&document.activeElement.dataset.id;
  const key=state.sections.map(s=>s.id+s.name+s.job+(s.status==='planned')).join();
  const old={};f.querySelectorAll('.crate').forEach(b=>old[b.dataset.id]={box:b.getBoundingClientRect(),stage:b.dataset.stage});
  if(key!==built){buildFloor();built=key}
  const waiting=state.orders.filter(o=>o.status==='waiting').length;let n=0;
  document.body.classList.toggle('busy',state.sections.some(s=>s.status==='working'));
  state.sections.forEach(s=>{
    const posts=state.posts.filter(p=>p.stage===s.id).sort((a,b)=>a.date.localeCompare(b.date)),r=$('r-'+s.id);
    ['planned','working'].forEach(k=>r.classList.toggle(k,s.status===k));r.classList.toggle('has',posts.length>0);
    r.querySelector('.note').textContent=roomNote(s,posts,waiting);
    const c=r.querySelector('.crates');c.textContent='';
    posts.forEach(p=>{
      const b=el('button','crate',fmt(day(p.date),{weekday:'short'}));b.dataset.id=p.id;b.dataset.stage=s.id;
      b.append(el('b','',day(p.date).getDate()));
      let tip='';
      if(p.question){b.append(el('i','','?'));tip=', has a question for you'}
      else if(p.change){b.append(el('i','','!'));tip=', change waiting'}
      else if(p.wordsOk){b.append(el('i','ok','✓'));tip=', words approved'}
      b.title=p.title;b.setAttribute('aria-label',fmt(day(p.date),{weekday:'long',month:'long',day:'numeric'})+': '+p.title+tip);
      b.setAttribute('aria-pressed',picked===p.id);
      b.onclick=()=>{picked=picked===p.id?null:p.id;draw();if(picked&&innerWidth<861)$('detail').scrollIntoView()};
      c.append(b);n++;
      if(calm())return;const was=old[p.id];
      if(!was)b.animate([{transform:'translateY(-60px)',opacity:0},{transform:'translateY(6px)',opacity:1,offset:.75},{transform:'none'}],{duration:480,delay:n*60,fill:'backwards',easing:'ease-in'});
      else if(was.stage!==s.id){const now=b.getBoundingClientRect(),x=was.box.x-now.x,y=was.box.y-now.y;b.style.zIndex=9;
        b.animate([{transform:`translate(${x}px,${y}px)`},{transform:`translate(${x/2}px,${y/2-70}px) rotate(-8deg) scale(1.2)`,offset:.5},{transform:'none'}],{duration:1000,easing:'ease-in-out'}).onfinish=()=>b.style.zIndex=''}
    })});
  if(focus){const b=f.querySelector('[data-id="'+focus+'"]');if(b)b.focus()}
}function drawDetail(){
  const d=$('detail'),p=state.posts.find(x=>x.id===picked),key=JSON.stringify(p?[p,state.images[p.image]]:null);
  if(key===shown)return;shown=key;d.textContent='';d.hidden=!p;if(!p)return;
  d.append(el('h2','',p.title),el('p','meta',fmt(day(p.date),{weekday:'long',month:'long',day:'numeric'})+' at '+p.time+' on '+p.channels.join(', ')));
  if(p.image&&state.images[p.image]){const im=el('img');im.alt='Graphic for '+p.title;picture(p.image).then(u=>im.src=u,()=>im.replaceWith(el('p','meta','The graphic could not load. Click the box again.')));d.append(im)}
  else d.append(el('p','meta','No graphic yet.'));
  if(p.check)d.append(el('p','meta','Quality check: '+p.check));
  if(p.question){const q=el('div','ask');q.append(el('strong','','Question for you: '),p.question);d.append(q)}
  if(p.change){const q=el('div','ask');q.append(el('strong','','Waiting for the manager: '),p.change);d.append(q)}
  d.append(el('h3','','Facebook and Google caption'),el('p','cap',p.caption),el('h3','','TikTok caption'),el('p','cap',p.tiktok));
  if(p.stage==='dock'||p.stage==='posted'){d.append(el('p','meta','Scheduled in Buffer. Last checked '+when(state.bufferChecked)+'.'));return}
  const t=el('textarea');t.placeholder=p.question?'Type your answer':'What should change?';t.setAttribute('aria-label',t.placeholder);
  const row=el('div','row'),b1=el('button','btn main',p.question?'Send answer':p.stage==='desk'?'I like this one':'Words look good'),b2=el('button','btn','Ask for this change');
  b1.onclick=()=>p.question?act({type:'answer',id:p.id,text:t.value}):act({type:'words',id:p.id});
  b2.onclick=()=>act({type:'change',id:p.id,text:t.value});
  if(p.question||!(p.wordsOk||p.change))row.append(b1);if(!p.question)row.append(b2);
  const s=el('p','say');s.setAttribute('role','status');d.append(t,row,s,el('p','meta',p.stage==='desk'?'To post it, tell Claude "schedule the posts I liked". Nothing posts from this page.':'Nothing posts from this page. You give the final yes to Claude in chat.'));
}
function drawLists(){
  const q=state.posts.filter(p=>p.question).length,w=state.posts.filter(p=>!p.wordsOk&&!p.question&&!p.change&&['writing','design'].includes(p.stage)).length;
  const parts=[],k=state.posts.filter(p=>p.stage==='desk'&&!p.wordsOk&&!p.change).length;if(k)parts.push(k+' on your desk');if(q)parts.push(q+(q===1?' question':' questions')+' for you');if(w)parts.push(w+(w===1?' post':' posts')+' to read');
  $('todo').textContent=parts.join(', ')||'Nothing needs you right now';
  $('orders').replaceChildren(...state.orders.slice(-5).reverse().map(o=>{const l=el('li','',o.text+' ');l.append(el('time','',(o.status==='waiting'?'Waiting since ':'Done, left ')+when(o.at)));return l}));
  $('log').replaceChildren(...state.log.slice(-8).reverse().map(g=>{const l=el('li');l.append(el('strong','',g.who+': '),g.text+' ',el('time','',when(g.at)));return l}));
}
addEventListener('redraw',()=>draw());
function draw(){ISO.draw();drawFloor();CAL.draw();drawDetail();drawLists()}
const CAL=makeCalendar({host:$('cal'),data:()=>state,picked:()=>picked,picture:n=>picture(n),
  pick:id=>{picked=picked===id?null:id;draw();if(picked&&innerWidth<861)$('detail').scrollIntoView({behavior:calm()?'auto':'smooth'})},
  move:async(id,date)=>{try{take(await (await api({action:'move',id,date})).json())}catch(e){return e.status?e.message:'Could not save the move. Check your internet and try again.'}}});
function show(v){$('work').dataset.view=v;for(const b of document.querySelectorAll('#views button'))b.setAttribute('aria-pressed',b.dataset.v===v);$('hint').textContent=v==='cal'?'Tap a post to read it.':"Click a box to read the post. Click a worker to ask what's going on."}
for(const b of document.querySelectorAll('#views button'))b.onclick=()=>{show(b.dataset.v);localStorage.setItem('warehouse-view',b.dataset.v);if(state)draw()};
show(localStorage.getItem('warehouse-view')==='floor'?'floor':'cal');
// Everything goes through /api/marketing with the owner's PIN; the server checks it every time.
async function api(body){
  const r=await fetch('/api/marketing',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({pin,...body})});
  if(r.ok)return r;
  const e=new Error((await r.json().catch(()=>({}))).error||'The website had a problem. Try again.');e.status=r.status;throw e;
}
const pics={};
const picture=name=>{const k=name+state.images[name];return pics[k]||=api({action:'image',name}).then(r=>r.blob()).then(b=>URL.createObjectURL(b)).catch(e=>{delete pics[k];throw e})};
function take(j){
  $('keyNow').textContent=j.key?'A computer was connected by '+j.key.by+', '+when(j.key.at)+'.':'No computer is connected yet.';$('keyOff').hidden=!j.key;
  if(j.same||j.version<version)return;
  version=j.version;state=j.state;$('work').hidden=!state;$('empty').hidden=!!state;if(state)draw();
}
const say=m=>document.querySelectorAll('.say').forEach((n,i,all)=>n.textContent=all.length===1||(i===0)===talk?m:'');
let talk=false;
async function act(body){
  talk=body.type!=='order';
  try{
    take(await (await api({action:body.type,id:body.id,text:body.text})).json());
    if(body.type==='words')party([...document.querySelectorAll('[data-id="'+body.id+'"]')].find(n=>n.getBoundingClientRect().width));if(body.type==='order')talkTo('manager');say(body.type==='words'?'Saved.':'Saved. Claude picks it up at the next hourly check.');return true
  }catch(e){say(e.status?e.message:'Could not save. Check your internet and try again.');return false}
}
$('send').onclick=async()=>{if(await act({type:'order',text:$('order').value}))$('order').value=''};
async function poll(){
  clearTimeout(timer);
  if(!document.hidden)try{take(await (await api({action:'get',have:version})).json());$('offline').style.display='none'}
  catch(e){$('offline').textContent=e.status?e.message:'No connection to the website, so this page is not updating.';$('offline').style.display='block'}
  timer=setTimeout(poll,10000)
}
document.addEventListener('visibilitychange',()=>{if(version>=0&&!document.hidden)poll()});
// The PIN box. StaffSession fills it in and presses Open while a 10-minute sign-in is running.
async function open(){
  const msg=$('msg');pin=$('pin').value.trim();if(!pin)return;msg.textContent='Opening...';
  try{const j=await (await api({action:'get'})).json();msg.textContent='';$('gate').hidden=true;$('top').hidden=false;$('connect').hidden=false;take(j);clearTimeout(timer);timer=setTimeout(poll,10000)}
  catch(e){pin='';msg.textContent=e.status?e.message:'No connection. Try again.'}
}
$('load').onclick=open;$('pin').addEventListener('keydown',e=>{if(e.key==='Enter')open()});
$('keyNew').onclick=async()=>{
  if(!$('keyOff').hidden&&!confirm('Make a new key? The computer connected now stops working until it gets the new one.'))return;
  try{const j=await (await api({action:'new_key'})).json();$('key').value=j.new_key;$('keyBox').hidden=false;$('key').select();take(j);$('keySay').textContent=''}catch(e){$('keySay').textContent=e.message}
};
$('keyCopy').onclick=()=>navigator.clipboard.writeText($('key').value).then(()=>$('keySay').textContent='Copied.',()=>$('key').select());
$('keyOff').onclick=async()=>{if(!confirm('Disconnect the store computer?'))return;try{take(await (await api({action:'drop_key'})).json());$('keyBox').hidden=true;$('key').value='';$('keySay').textContent='Disconnected.'}catch(e){$('keySay').textContent=e.message}};
document.body.classList.toggle('december',new Date().getMonth()===11);
let turn=0;
setInterval(()=>{if(!state||calm()||document.hidden||document.querySelector('.bubble.on'))return;const live=state.sections.filter(s=>s.status!=='planned');talkTo(live[turn++%live.length].id)},7000);
$('lights').append(...Array.from({length:32},()=>el('b')));
setCalm(localStorage.getItem('calm')?localStorage.getItem('calm')==='1':matchMedia('(prefers-reduced-motion:reduce)').matches);
$('still').onclick=()=>{setCalm(!calm());localStorage.setItem('calm',calm()?'1':'0')};
