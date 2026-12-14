const fs=require('fs');
const http=require('http');
const CONFIG={DASH_GAP_MS:180*60*1000, RATE_STEP_CAP_PER_MIN:2000};
function lowerIdxT(h,t){let lo=0,hi=h.length-1,r=0;while(lo<=hi){const m=(lo+hi)>>1;if(h[m].t<=t){r=m;lo=m+1}else hi=m-1}return r}
function ratioSeries(history, ids){
  const people={};
  history.forEach(e=>{
    if(!e.i||!e.p) return;
    const seen={};
    for(let k=0;k<e.p.length&&k<e.i.length;k++){
      const id=e.i[k]; if(seen[id])continue; seen[id]=1;
      const v=e.p[k]; if(v==null) continue;
      (people[id]=people[id]||[]).push({t:e.t,v});
    }
  });
  const gPre=new Array(history.length).fill(-1); let lastG=-1;
  for(let q=0;q<history.length;q++){ if(history[q].g&&typeof history[q].g.t==='number') lastG=q; gPre[q]=lastG; }
  const LOOK=3600e3, out={};
  ids.forEach(id=>out[id]=new Array(history.length).fill(null));
  for(let i=0;i<history.length;i++){
    const currT=history[i].t, loIdx=lowerIdxT(history,currT-LOOK);
    if(i-loIdx<1) continue;
    if(history[i].nr) continue;
    if(i>0 && history[i].t-history[i-1].t>CONFIG.DASH_GAP_MS) continue;
    let totalGlobalDelta=0;
    const gNow=gPre[i], gBase=gPre[loIdx];
    if(gNow!==-1&&gBase!==-1&&gNow>gBase) totalGlobalDelta=history[gNow].g.t-history[gBase].g.t;
    if(totalGlobalDelta>0){
      const winMin=(history[gNow].t-history[gBase].t)/60000;
      if(winMin>0 && (totalGlobalDelta/winMin)<1000) continue;
    }
    const deltas={}; ids.forEach(id=>deltas[id]=0);
    for(let j=loIdx+1;j<=i;j++){
      const prev=history[j-1], next=history[j];
      ids.forEach(id=>{
        const p=people[id]; if(!p) return;
        let vP=null,vN=null;
        for(let m=0;m<p.length;m++){ if(p[m].t===prev.t)vP=p[m].v; if(p[m].t===next.t)vN=p[m].v; }
        if(vP!=null&&vN!=null){
          const d=vN-vP, dt=(next.t-prev.t)/60000;
          if(d>0&&dt>0&&(d/dt)<=CONFIG.RATE_STEP_CAP_PER_MIN) deltas[id]+=d;
        }
      });
    }
    if(totalGlobalDelta>0){ ids.forEach(id=>{ out[id][i]=Math.min(100,(deltas[id]/totalGlobalDelta)*100); }); }
  }
  return out;
}
function report(name, history, topIds){
  const r=ratioSeries(history, topIds);
  let zeros=0, nonNull=0, lastNonNull={};
  topIds.forEach(id=>{ r[id].forEach(v=>{ if(v!=null){nonNull++; lastNonNull[id]=v; if(v===0)zeros++;} }) });
  console.log(`\n=== ${name} === entries=${history.length} top=${topIds.join(',')}`);
  console.log(`non-null values=${nonNull}  exact-zero=${zeros} (${(100*zeros/Math.max(1,nonNull)).toFixed(1)}%)`);
  topIds.slice(0,3).forEach(id=>{
    const s=r[id].map(v=>v==null?null:+v.toFixed(1));
    console.log(` id ${id}: ${JSON.stringify(s.slice(-30))}`);
  });
}
(async()=>{
  const raw=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
  const h=await new Promise((res)=>{http.get({host:'127.0.0.1',port:40111,path:'/api/history'},r=>{let b='';r.on('data',c=>b+=c);r.on('end',()=>res(JSON.parse(b)))});});
  const E=h.entries;
  const lastIds=E[E.length-1].i.slice(0,6);
  // 同一时间窗：取最后 3 天
  const cut=E[E.length-1].t-3*86400e3;
  report('server (last 3 days)', E.filter(e=>e.t>=cut), lastIds);
  const rawCut=raw[raw.length-1].t-3*86400e3;
  report('raw sample export (last 3 days)', raw.filter(e=>e.t>=rawCut), raw[raw.length-1].i.slice(0,6));
  // 全量样本最后 200 条
  report('raw sample export (last 200)', raw.slice(-200), raw[raw.length-1].i.slice(0,6));
})();
