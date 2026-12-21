'use strict';
const $=id=>document.getElementById(id);
const canvas=$('map'),ctx=canvas.getContext('2d'),aspect=Math.cos(40.72*Math.PI/180);
const project=(lon,lat)=>[(lon+74.26)*100000*aspect,-(lat-40.49)*100000];
const grid=(x,y)=>[x*aspect,-y];
const [west,south]=project(-74.27,40.49),[east,north]=project(-73.69,40.925);
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
let center=[(west+east)/2,(north+south)/2],scale=0,minScale=0,angle=0,w=0,h=0,dpr=1;
let atlas=null,hotspots=[],current=null,follow=true,selected=-1,group=[],groupIndex=0,paintPending=false,drawn=[];
let mapReady=false,locationMessage='',cacheReady=false;
const rotate=(x,y,a)=>[x*Math.cos(a)-y*Math.sin(a),x*Math.sin(a)+y*Math.cos(a)];
// Open on the dominant local street grid. No network, location tracking, or added controls.
function openingStreetGrid(projectPoint, apply) {
  let roads, anchor, settled = false;
  const halfPi = Math.PI / 2;
  const fold = (angle) => angle - Math.round(angle / halfPi) * halfPi;
  function solve(lines, [cx, cy], radius) {
    const radius2 = radius * radius, samples = [];
    let re = 0, im = 0, weight = 0, roadCount = 0;
    for (const [, line] of lines) {
      let used = false;
      let [ax, ay] = projectPoint(line[0], line[1]);
      for (let i = 2; i < line.length; i += 2) {
        const [bx, by] = projectPoint(line[i], line[i+1]);
        const dx = bx-ax, dy = by-ay, len2 = dx*dx+dy*dy;
        if (len2 >= 12*12) {
          const t = Math.max(0, Math.min(1, ((cx-ax)*dx+(cy-ay)*dy)/len2));
          const dist2 = (ax+t*dx-cx)**2+(ay+t*dy-cy)**2;
          if (dist2 < radius2) {
            const angle = Math.atan2(dy,dx);
            const w = Math.min(90, Math.sqrt(len2)) * (1-dist2/radius2)**2;
            re += w*Math.cos(4*angle); im += w*Math.sin(4*angle); weight += w;
            samples.push([angle, w]); used = true;
          }
        }
        ax=bx; ay=by;
      }
      if (used) roadCount++;
    }
    if (roadCount < 6 || weight < 160 || Math.hypot(re,im) < .62*weight) return null;
    const base = fold(Math.atan2(im,re)/4);
    let along = 0, across = 0;
    for (const [angle,w] of samples) {
      const axis = Math.round((angle-base)/halfPi);
      if (Math.abs(angle-base-axis*halfPi) > Math.PI/12) continue;
      if (axis%2===0) along+=w; else across+=w;
    }
    // Don't infer a grid from one avenue, a ramp, or a group of parallel lines.
    return Math.min(along,across) >= .13*weight ? -base : null;
  }
  function finish() {
    if (settled || !roads || !anchor) return;
    const bearing = solve(roads,anchor,180) ?? solve(roads,anchor,280) ?? solve(roads,anchor,360);
    settled=true; roads=anchor=undefined;
    if (bearing) apply(bearing);
  }
  return {
    load(lines) { if (!settled) { roads=lines; finish(); } },
    select(point) { if (!settled && !anchor) { anchor=[...point]; finish(); } },
    lock() { settled=true; roads=anchor=undefined; },
  };
}

const openGrid=openingStreetGrid((x,y)=>[x*aspect,-y],value=>{angle=value;constrain();refresh()});
function screen(p){const v=rotate((p[0]-center[0])*scale,(p[1]-center[1])*scale,angle);return [w/2+v[0],h/2+v[1]]}
function world(p){const [x,y]=rotate(p[0]-w/2,p[1]-h/2,-angle);return [center[0]+x/scale,center[1]+y/scale]}
function constrain(){center[0]=clamp(center[0],west,east);center[1]=clamp(center[1],north,south)}
function resize(){w=canvas.clientWidth;h=canvas.clientHeight;dpr=Math.min(devicePixelRatio||1,3);canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);minScale=.93*Math.min(w/(east-west),h/(south-north));scale=Math.max(scale||minScale,minScale);refresh()}
function refresh(){if(!paintPending){paintPending=true;requestAnimationFrame(paint)}}
function shape(rings,major=0,name=''){
  let xmin=Infinity,ymin=Infinity,xmax=-Infinity,ymax=-Infinity;
  const path=new Path2D();let label=null,bestLength=0;
  for(const ring of rings){
    let prev;
    for(let i=0;i<ring.length;i+=2){
      const p=grid(ring[i],ring[i+1]),[x,y]=p;
      if(i)path.lineTo(x,y);else path.moveTo(x,y);
      xmin=Math.min(xmin,x);xmax=Math.max(xmax,x);ymin=Math.min(ymin,y);ymax=Math.max(ymax,y);
      if(prev&&name){const len=Math.hypot(x-prev[0],y-prev[1]);if(len>bestLength){bestLength=len;label=[(x+prev[0])/2,(y+prev[1])/2,Math.atan2(y-prev[1],x-prev[0]),len]}}
      prev=p;
    }
  }
  return {path,xmin,xmax,ymin,ymax,major,name,label};
}
async function staticJson(path,compressed=false){
  const r=await fetch('./'+path);if(!r.ok)throw new Error(path+' HTTP '+r.status);
  if(!compressed)return r.json();
  const bytes=new Uint8Array(await r.arrayBuffer());
  if(bytes[0]===31&&bytes[1]===139)return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).json();
  return JSON.parse(new TextDecoder().decode(bytes));
}
async function load(){
  try{
    const [a,s]=await Promise.all([staticJson('atlas.json.gz',true),staticJson('hotspots.json')]);
    if(!a.land.length||!a.roads.length||!s.hotspots.length)throw new Error('Incomplete snapshot');
    atlas={land:a.land.map(p=>shape(p)),parks:a.parks.map(p=>shape(p)),roads:a.roads.map(([major,line,name])=>shape([line],major,name))};
    hotspots=s.hotspots.map(item=>({...item,p:project(item.lon,item.lat)}));
    $('count').textContent=hotspots.length.toLocaleString()+' hotspot records';
    $('checkdate').textContent='Last successful data check: '+s.checked+'. Source data dates differ:';
    for(const source of Object.values(s.sources)){const item=document.createElement('li');item.textContent=source.name+' · '+source.rows.toLocaleString()+' records · updated '+source.data_updated;$('sources').append(item)}
    openGrid.load(a.roads);
    mapReady=true;status();refresh();
  }catch(error){console.error(error);$('status').textContent='Map download incomplete. Reconnect and reload.'}
}
function status(){if(mapReady)$('status').textContent=selected<0?locationMessage:''}
function pix(x,y,isSelected=false){
  x=Math.round(x);y=Math.round(y);
  if(isSelected){
    ctx.beginPath();ctx.arc(x,y,11,0,Math.PI*2);
    ctx.fillStyle='#ffffffdc';ctx.fill();
    ctx.strokeStyle='#2969bb';ctx.lineWidth=1;ctx.stroke();
  }
  // The same five rows of stepped two-pixel blocks as Sit Fish.
  ctx.fillStyle=isSelected?'#12498c':'#2468bd';
  ctx.fillRect(x-3,y-5,6,2);
  ctx.fillRect(x-5,y-3,10,6);
  ctx.fillRect(x-3,y+3,6,2);
}
function paint(){
  paintPending=false;if(!w||!h)return;
  ctx.setTransform(dpr,0,0,dpr,0,0);ctx.fillStyle='#ccdedf';ctx.fillRect(0,0,w,h);
  if(!atlas)return;
  const corners=[[0,0],[w,0],[0,h],[w,h]].map(world),xs=corners.map(p=>p[0]),ys=corners.map(p=>p[1]);
  const [left,right,top,bottom]=[Math.min(...xs),Math.max(...xs),Math.min(...ys),Math.max(...ys)];
  const visible=s=>s.xmax>=left&&s.xmin<=right&&s.ymax>=top&&s.ymin<=bottom;
  ctx.save();ctx.translate(w/2,h/2);ctx.rotate(angle);ctx.scale(scale,scale);ctx.translate(-center[0],-center[1]);
  ctx.fillStyle='#f2f0e7';for(const s of atlas.land)if(visible(s))ctx.fill(s.path,'evenodd');
  ctx.fillStyle='#b7d3a8';for(const s of atlas.parks)if(visible(s))ctx.fill(s.path,'evenodd');
  const roads=atlas.roads.filter(visible);
  for(const major of [0,1]){
    if(!major&&scale<.047)continue;
    ctx.strokeStyle=major?'#b8b4a8':scale>.25?'#c6c5b9':'#d3d1c6';ctx.lineWidth=(major?1.35:.8)/scale;
    for(const road of roads)if(road.major===major)ctx.stroke(road.path);
  }
  ctx.restore();
  if(scale>=.22){
    ctx.font='500 11px Helvetica,Arial,sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';
    ctx.fillStyle='#615f58';ctx.strokeStyle='#f2f0e7';ctx.lineWidth=2.5;
    const used=[],names=new Set();
    for(const r of roads){
      if(!r.label||!r.name||names.has(r.name)||r.label[3]*scale<24)continue;
      const [x,y]=screen(r.label);if(x<0||x>w||y<0||y>h)continue;
      const text=r.name.replace(/\bStreet\b/gi,'St').replace(/\bAvenue\b/gi,'Ave').replace(/\bBoulevard\b/gi,'Blvd');
      const width=ctx.measureText(text).width+10;
      if(used.some(p=>Math.abs(p[0]-x)<(p[2]+width)/2&&Math.abs(p[1]-y)<18))continue;
      used.push([x,y,width]);names.add(r.name);
      let a=(r.label[2]+angle)%(Math.PI*2);if(Math.cos(a)<0)a+=Math.PI;
      ctx.save();ctx.translate(x,y);ctx.rotate(a);ctx.strokeText(text,0,0);ctx.fillText(text,0,0);ctx.restore();
    }
  }
  drawn=[];const cells=new Map(),size=scale<.10?20:scale<.28?14:10;
  for(let i=0;i<hotspots.length;i++){
    if(i===selected)continue;
    const hspot=hotspots[i],[x,y]=screen(hspot.p);
    if(x<-12||x>w+12||y<-12||y>h+12)continue;
    const key=Math.round(x/size)+':'+Math.round(y/size);
    const c=cells.get(key)||{x:0,y:0,items:[]};c.x+=x;c.y+=y;c.items.push(i);cells.set(key,c);
  }
  for(const c of cells.values()){
    c.x/=c.items.length;c.y/=c.items.length;
    pix(c.x,c.y);
    drawn.push(c);
  }
  if(current&&selected>=0){
    const [x,y]=screen(current),[u,v]=screen(hotspots[selected].p);
    ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(u,v);ctx.setLineDash([3,5]);ctx.strokeStyle='#4a7198';ctx.lineWidth=1.5;ctx.stroke();ctx.setLineDash([]);
  }
  if(selected>=0)pix(...screen(hotspots[selected].p),true);
  if(current){const [x,y]=screen(current);$('ping').hidden=x<0||x>w||y<0||y>h;$('ping').style.left=x+'px';$('ping').style.top=y+'px'}else $('ping').hidden=true;
}
function choose(i){
  selected=i;$('target').hidden=i<0;
  if(i>=0){
    const s=hotspots[i];$('name').textContent=s.name;$('address').textContent=s.address&&s.address!==s.name?s.address:'';
    $('provider').textContent=[s.provider,s.access].filter(Boolean).join(' · ');
    $('ssid').textContent=s.ssid?'Network: '+s.ssid:'';
    $('date').textContent=(s.legacy?'Older city record; service unverified':'City-reported live kiosk; signal unverified')+' · '+s.date;
    $('more').hidden=group.length<=1;$('more').textContent='Next hotspot ('+(groupIndex+1)+'/'+group.length+')';
  }else group=[];
  updateDistance();status();refresh();
}
function updateDistance(){
  if(selected<0||!current){$('distance').textContent=selected>=0?'Distance available with GPS':'';return}
  const p=hotspots[selected].p,dx=p[0]-current[0],dy=p[1]-current[1],m=Math.hypot(dx,dy)*1.112;
  const cardinal=['N','NE','E','SE','S','SW','W','NW'][Math.round((Math.atan2(dx,-dy)*180/Math.PI+360)/45)%8];
  $('distance').textContent=(m<304.8?Math.round(m*3.28084)+' ft':(m/1609.344).toFixed(1)+' mi')+' '+cardinal+' · straight-line';
}
function selectAt(p){
  let best=null,d=19;
  for(const c of drawn){const dist=Math.hypot(c.x-p[0],c.y-p[1]);if(dist<d){best=c;d=dist}}
  if(selected>=0&&Math.hypot(...screen(hotspots[selected].p).map((v,i)=>v-p[i]))<13){choose(-1);return}
  if(!best){choose(-1);return}
  // At dense zoom levels, a dot can contain nearby locations; show the nearest one first.
  group=best.items.slice().sort((a,b)=>{
    const pa=screen(hotspots[a].p),pb=screen(hotspots[b].p);
    return Math.hypot(pa[0]-p[0],pa[1]-p[1])-Math.hypot(pb[0]-p[0],pb[1]-p[1]);
  });groupIndex=0;choose(group[0]);
}
function zoom(factor,anchor,newAngle=angle,oldAnchor=anchor){
  const before=world(oldAnchor);scale=clamp(scale*factor,minScale,4);angle=newAngle;
  const after=world(anchor);center[0]+=before[0]-after[0];center[1]+=before[1]-after[1];constrain();refresh();
}
const pointers=new Map();let origin,moved=false;
function gesture(){const [a,b]=pointers.values();return b?{at:[(a[0]+b[0])/2,(a[1]+b[1])/2],gap:Math.hypot(b[0]-a[0],b[1]-a[1]),a:Math.atan2(b[1]-a[1],b[0]-a[0])}:{at:a,gap:0,a:0}}
const point=e=>[e.clientX,e.clientY];
canvas.addEventListener('pointerdown',e=>{if(e.button!==0)return;openGrid.lock();if(!pointers.size){origin=point(e);moved=false}else moved=true;pointers.set(e.pointerId,point(e));canvas.setPointerCapture(e.pointerId)});
canvas.addEventListener('pointermove',e=>{if(!pointers.has(e.pointerId))return;const old=gesture();pointers.set(e.pointerId,point(e));const next=gesture();moved||=Math.hypot(e.clientX-origin[0],e.clientY-origin[1])>4;if(!moved)return;openGrid.lock();follow=false;zoom(old.gap&&next.gap?next.gap/old.gap:1,next.at,angle+(old.gap&&next.gap?next.a-old.a:0),old.at)});
canvas.addEventListener('pointerup',e=>{if(!pointers.delete(e.pointerId))return;if(!moved&&!pointers.size)selectAt(point(e))});
canvas.addEventListener('pointercancel',e=>{moved=true;pointers.delete(e.pointerId)});
canvas.addEventListener('wheel',e=>{e.preventDefault();openGrid.lock();follow=false;zoom(Math.exp(-clamp(e.deltaY,-300,300)*.003),point(e))},{passive:false});
canvas.addEventListener('keydown',e=>{if(e.key==='Escape'){choose(-1);return}if(e.key==='Home'){e.preventDefault();followGps();return}if(['+','=','-'].includes(e.key)){zoom(e.key==='-'?.7:1.4,[w/2,h/2])}else if(e.key.startsWith('Arrow')){const dx=e.key==='ArrowLeft'?-w/4:e.key==='ArrowRight'?w/4:0,dy=e.key==='ArrowUp'?-h/4:e.key==='ArrowDown'?h/4:0;center=world([w/2+dx,h/2+dy]);constrain();refresh()}else return;openGrid.lock();follow=false;e.preventDefault()});
function gps(){
  if(!navigator.geolocation||!window.isSecureContext){locationMessage='Location requires HTTPS.';status();return}
  navigator.geolocation.watchPosition(pos=>{
    const p=project(pos.coords.longitude,pos.coords.latitude);
    if(p[0]<west||p[0]>east||p[1]<north||p[1]>south){current=null;locationMessage='Your GPS location is outside the NYC map.';status();updateDistance();refresh();return}
    if(!current&&follow)scale=Math.max(.42,minScale);current=p;locationMessage='';
    if(follow){center=[...current];openGrid.select(p);constrain()}
    status();updateDistance();refresh();
  },error=>{current=null;locationMessage=error.code===1?'Enable location to find nearby Wi-Fi.':'Waiting for GPS…';status();updateDistance();refresh()},{enableHighAccuracy:true,maximumAge:5000,timeout:25000});
}
$('opening').onclick=()=>$('opening').hidden=true;
function followGps(){if(current){follow=true;center=[...current];constrain();refresh()}}
$('ping').onclick=followGps;
$('close').onclick=()=>choose(-1);
$('more').onclick=()=>{groupIndex=(groupIndex+1)%group.length;choose(group[groupIndex])};
$('info').onclick=()=>$('about').showModal();
$('dismiss').onclick=()=>$('about').close();
window.addEventListener('resize',resize);resize();load();gps();
if('serviceWorker' in navigator){
  const existing=!!navigator.serviceWorker.controller;let reloaded=false;
  navigator.serviceWorker.addEventListener('controllerchange',()=>{if(existing&&!reloaded){reloaded=true;location.reload()}});
  navigator.serviceWorker.register('./sw.js').then(()=>navigator.serviceWorker.ready).then(()=>{$('offline').textContent='Offline ready';cacheReady=true}).catch(()=>{$('offline').textContent='Offline cache unavailable'});
  setTimeout(()=>{if(!cacheReady)$('offline').textContent='Offline cache not ready'},45000);
}else $('offline').textContent='Offline cache unsupported';
