const fs=require('fs');
const http=require('http');
const CONFIG={DASH_GAP_MS:180*60*1000};
function lowerIdxT(h,t){let lo=0,hi=h.length-1,r=0;while(lo<=hi){const m=(lo+hi)>>1;if(h[m].t<=t){r=m;lo=m+1}else hi=m-1}return r}
(async()=>{
  const h=await new Promise(res=>{http.get({host:'127.0.0.1',port:40111,path:'/api/history'},r=>{let b='';r.on('data',c=>b+=c);r.on('end',()=>res(JSON.parse(b)))})});
  const E=h.entries;
  const cut=E[E.length-1].t-3*86400e3;
  const H=E.filter(e=>e.t>=cut);
  const idsLast=H[H.length-1].i.slice(0,6);
  // 序列
  const people={};
  H.forEach(e=>{const seen={};for(let k=0;k<e.p.length&&k<e.i.length;k++){const id=e.i[k];if(seen[id])continue;seen[id]=1;if(e.p[k]==null)continue;(people[id]=people[id]||[]).push({t:e.t,v:e.p[k]})}});
  const gPre=new Array(H.length).fill(-1);let lastG=-1;
  for(let q=0;q<H.length;q++){if(H[q].g&&typeof H[q].g.t==='number')lastG=q;gPre[q]=lastG}
  let zeroRows=[];
  for(let i=0;i<H.length;i++){
    const currT=H[i].t, loIdx=lowerIdxT(H,currT-3600e3);
    if(i-loIdx<1) continue;
    if(i>0 && H[i].t-H[i-1].t>CONFIG.DASH_GAP_MS) continue;
    let gd=0; const gN=gPre[i],gB=gPre[loIdx];
    if(gN!==-1&&gB!==-1&&gN>gB) gd=H[gN].g.t-H[gB].g.t;
    if(gd>0){const wm=(H[gN].t-H[gB].t)/60000; if(wm>0&&(gd/wm)<1000) continue;}
    if(gd<=0){ zeroRows.push({i,g:'nog'}); continue; }
    const d={}; idsLast.forEach(id=>d[id]=0);
    for(let j=loIdx+1;j<=i;j++){
      const prev=H[j-1],next=H[j];
      idsLast.forEach(id=>{
        const p=people[id]||[]; let vP=null,vN=null;
        for(const it of p){ if(it.t===prev.t)vP=it.v; if(it.t===next.t)vN=it.v; }
        if(vP!=null&&vN!=null){const dd=vN-vP,dt=(next.t-prev.t)/60000; if(dd>0&&dt>0&&(dd/dt)<=2000) d[id]+=dd;}
      });
    }
    // 记录当前 id 的窗口细节
    const detail = idsLast.map(id=>({id, delta:d[id]}));
    if(detail.some(x=>x.delta===0)) zeroRows.push({i, t:new Date(H[i].t).toISOString(), win:[H[loIdx].t,H[i].t], gd, zeroIds:detail.filter(x=>x.delta===0).map(x=>x.id)});
  }
  console.log('rows with any zero delta:', zeroRows.length, '/', H.length);
  console.log('first 12:', JSON.stringify(zeroRows.slice(0,12),null,1));
  // 检查一个 id 的具体情况
  const id0=idsLast[1];
  const bad=zeroRows.find(r=>r.zeroIds&&r.zeroIds.includes(id0));
  if(bad){
    console.log('\n--- window of', new Date(H[bad.i].t).toISOString(), 'for id', id0);
    const loIdx=lowerIdxT(H,H[bad.i].t-3600e3);
    for(let j=loIdx;j<=bad.i;j++){
      const e=H[j]; const k=e.i.indexOf(id0);
      console.log(j, new Date(e.t).toISOString(), 'p=', k>=0?e.p[k]:'(missing)', 'dt_min=', j>0?((e.t-H[j-1].t)/60000).toFixed(0):'-', 'g?', e.g?'y':'n');
    }
  }
})();
