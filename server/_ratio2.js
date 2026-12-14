const fs=require('fs');
const http=require('http');
const DASH=180*60*1000;
function lowerIdxT(h,t){let lo=0,hi=h.length-1,r=0;while(lo<=hi){const m=(lo+hi)>>1;if(h[m].t<=t){r=m;lo=m+1}else hi=m-1}return r}
function compute(H, ids){
  const people={};
  H.forEach(e=>{const seen={};for(let k=0;k<e.p.length&&k<e.i.length;k++){const id=e.i[k];if(seen[id])continue;seen[id]=1;if(e.p[k]==null)continue;(people[id]=people[id]||[]).push({t:e.t,v:e.p[k]})}});
  const gPre=new Array(H.length).fill(-1);let lastG=-1;
  for(let q=0;q<H.length;q++){if(H[q].g&&typeof H[q].g.t==='number')lastG=q;gPre[q]=lastG}
  const out={}; ids.forEach(id=>out[id]=new Array(H.length).fill(null));
  for(let i=0;i<H.length;i++){
    const loIdx=lowerIdxT(H,H[i].t-3600e3);
    if(i-loIdx<1) continue;
    if(H[i].nr) continue;
    if(i>0 && H[i].t-H[i-1].t>DASH) continue;
    let gd=0; const gN=gPre[i],gB=gPre[loIdx];
    if(gN!==-1&&gB!==-1&&gN>gB) gd=H[gN].g.t-H[gB].g.t;
    if(gd>0){const wm=(H[gN].t-H[gB].t)/60000; if(wm>0&&(gd/wm)<1000) continue;}
    if(gd<=0) continue;
    const d={}; ids.forEach(id=>d[id]=0);
    for(let j=loIdx+1;j<=i;j++){
      const prev=H[j-1],next=H[j];
      ids.forEach(id=>{
        const p=people[id]; if(!p) return;
        let vP=null,vN=null;
        for(const it of p){ if(it.t===prev.t)vP=it.v; if(it.t===next.t)vN=it.v; }
        if(vP!=null&&vN!=null){const dd=vN-vP,dt=(next.t-prev.t)/60000; if(dd>0&&dt>0&&(dd/dt)<=2000) d[id]+=dd;}
      });
    }
    ids.forEach(id=>out[id][i]=Math.min(100,d[id]/gd*100));
  }
  return out;
}
(async()=>{
  const h=await new Promise(res=>{http.get({host:'127.0.0.1',port:40111,path:'/api/history'},r=>{let b='';r.on('data',c=>b+=c);r.on('end',()=>res(JSON.parse(b)))})});
  const E=h.entries;
  const cut=E[E.length-1].t-3*86400e3;
  const H=E.filter(e=>e.t>=cut);
  const last=H[H.length-1];
  // 按最后快照 p 值排序取前 6（等价于脚本 rankByCurrentScope）
  const pairs=last.i.map((id,k)=>({id,v:last.p[k]}));
  const uniq=[]; const seen=new Set();
  pairs.sort((a,b)=>b.v-a.v);
  pairs.forEach(p=>{if(!seen.has(p.id)){seen.add(p.id);uniq.push(p)}});
  const top6=uniq.slice(0,6);
  console.log('top6 by points:', top6.map(p=>p.id+':'+p.v).join(' '));
  const r=compute(H, top6.map(p=>p.id));
  top6.forEach((p,idx)=>{
    const s=r[p.id];
    const vals=s.filter(v=>v!=null);
    const zeros=vals.filter(v=>v===0).length;
    console.log(` id ${p.id}: n=${vals.length} zeros=${zeros} max=${Math.max(...vals).toFixed(1)} min=${Math.min(...vals).toFixed(1)} last30=${JSON.stringify(s.slice(-30).map(v=>v==null?null:+v.toFixed(1)))}`);
  });
})();
