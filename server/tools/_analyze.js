const http = require('http');
function get(p){return new Promise((res,rej)=>{http.get({host:'127.0.0.1',port:40111,path:p},r=>{let b='';r.on('data',c=>b+=c);r.on('end',()=>res(JSON.parse(b)))}).on('error',rej)})}
(async()=>{
  const h = await get('/api/history');
  const E = h.entries;
  console.log('entries', E.length);
  const last = E[E.length-1];
  console.log('p len', last.p.length, 'i len', last.i.length, 'keys', Object.keys(last).join(','));

  // 1) consecutive identical p?
  let sameP=0, samePrefix20=0;
  for(let q=1;q<E.length;q++){
    const a=E[q-1], b=E[q];
    if(a.p && b.p && a.p.length===b.p.length && a.p.every((v,k)=>v===b.p[k])) sameP++;
    const n=Math.min(20, a.p.length, b.p.length);
    if(a.p && b.p && a.p.slice(0,20).every((v,k)=>v===b.p[k])) samePrefix20++;
  }
  console.log('identical full p pairs:', sameP, ' identical top20 prefix pairs:', samePrefix20, ' total pairs:', E.length-1);

  // 2) per-id decreases and gaps
  const people = {};
  E.forEach(e=>{
    if(!e.i||!e.p) return;
    for(let k=0;k<e.p.length && k<e.i.length;k++){
      const id=e.i[k]; if(!people[id]) people[id]=[];
      people[id].push({t:e.t, v:e.p[k], pos:k+1});
    }
  });
  const ids=Object.keys(people).map(Number).sort((a,b)=>a-b);
  console.log('ids:', ids.length, 'range', ids[0], ids[ids.length-1]);
  let decTot=0, decPeople=0, examples=[];
  ids.forEach(id=>{
    const s=people[id]; let d=0;
    for(let q=1;q<s.length;q++){ if(s[q].v < s[q-1].v-1e-9){ d++; } }
    if(d>0){decPeople++; decTot+=d; if(examples.length<6) examples.push({id, dec:d, n:s.length, big: s.slice(-3).map(x=>x.v)});}
  });
  console.log('people with decreases:', decPeople, '/', ids.length, 'total decrease events:', decTot);
  console.log('examples', JSON.stringify(examples));

  // 3) coverage: for each entry, is id of the top-1 (last snapshot) present?
  const idsLast = E[E.length-1].i;
  let missCount = {};
  E.forEach(e=>{
    const set = new Set(e.i||[]);
    idsLast.forEach(id=>{ if(!set.has(id)) missCount[id]=(missCount[id]||0)+1; });
  });
  console.log('top ids missing count (last snap ids):', JSON.stringify(Object.entries(missCount).slice(0,12)));

  // 4) g presence
  const withG = E.filter(e=>e.g && typeof e.g.t==='number').length;
  console.log('entries with g:', withG, '/', E.length, ' first with g idx', E.findIndex(e=>e.g&&e.g.t));
  const spanH = (E[E.length-1].t - E[0].t)/3600e3;
  console.log('span hours', spanH.toFixed(1));
})();
