// Testy modeli BPMN w działającym silniku Camunda 8 (REST API v2). Wymaga Node >= 20, bez dodatkowych paczek.
// Użycie: node test_camunda.mjs <folder z modelami> [UX,DS,HO,...]
// Skrypt wykonuje zadania, wysyła komunikaty i sprawdza, które przepływy zostały przebyte.
// Nie łączy się z Jirą; typy zadań w modelach nie pokrywają się z typami workera Jiry.
import fs from 'node:fs';import path from 'node:path';
const BASE=process.env.ZEEBE_REST_ADDRESS??'http://localhost:8080';
const AUTH='Basic '+Buffer.from(`${process.env.CAMUNDA_BASIC_AUTH_USERNAME??'demo'}:${process.env.CAMUNDA_BASIC_AUTH_PASSWORD??'demo'}`).toString('base64');
const dir=process.argv[2],only=(process.argv[3]??'').split(',').filter(Boolean);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function api(m,p,b){const form=b instanceof FormData;const r=await fetch(BASE+'/v2'+p,{method:m,headers:{Authorization:AUTH,Accept:'application/json',...(form||!b?{}:{'Content-Type':'application/json'})},body:b?(form?b:JSON.stringify(b)):undefined});const t=await r.text();if(!r.ok){const e=new Error(`${m} ${p} ${r.status} ${t.slice(0,300)}`);e.status=r.status;throw e}return t?JSON.parse(t):null}
const M=JSON.parse(fs.readFileSync(new URL('./scenariusze.json',import.meta.url)));
async function deploy(file,test){
  let x=fs.readFileSync(path.join(dir,file),'utf8');
  const pid=x.match(/<bpmn:process id="([^"]+)"/)[1];
  if(test){ // wersja testowa: osobny identyfikator i skrócone limity czasu
    x=x.replaceAll(`"${pid}"`,`"${pid}_TestCzasu"`).replace(/(<bpmn:process [^>]*name=")/,'$1[TEST LIMITÓW CZASU] ').replace(/(<bpmn:timeDuration[^>]*>)[^<]*/g,'$1PT4S')
     .replace(/(<bpmn:message id="Message_[^"]*" name=")([^"]*)/g,'$1$2_TestCzasu');
  }
  const f=new FormData();f.append('resources',new Blob([Buffer.from(x,'utf8')]),(test?'test_':'')+path.basename(file));
  for(const id of [...new Set([...x.matchAll(/formId="([^"]+)"/g)].map(m=>m[1]))])if(process.env.ATRAPY_FORMULARZY)f.append('resources',new Blob([JSON.stringify({id,type:'default',schemaVersion:16,components:[]})]),`f${id}.form`);
  await api('POST','/deployments',f);return{pid:pid+(test?'_TestCzasu':''),xml:x};
}
async function run(sc,d){
  const id=`${sc.id}-${Date.now()}`,visits={},test=sc.test;let key;
  const vars={wydanieId:id,...sc.vars};
  if(sc.start){
    await api('POST','/messages/publication',{name:sc.start+(test?'_TestCzasu':''),correlationKey:'',timeToLive:0,variables:vars});
    for(let i=0;i<60&&!key;i++){await sleep(500);const r=await api('POST','/variables/search',{filter:{name:'wydanieId',value:JSON.stringify(id)}});key=r.items[0]?.processInstanceKey}
    if(!key)throw new Error(`Nie znaleziono instancji uruchomionej komunikatem ${sc.start} (wydanieId ${id})`); // bez tego puste filtry dotyczą wszystkich instancji
  }else key=(await api('POST','/process-instances',{processDefinitionId:d.pid,variables:vars})).processInstanceKey;
  const types=[...new Set([...d.xml.matchAll(/taskDefinition type="([^"]+)"/g)].map(m=>m[1]))];
  if(!d.xml.includes('<zeebe:userTask'))types.push('io.camunda.zeebe:userTask');
  const pick=e=>{const a=sc.dec?.[e]??[];const k=visits[e]=(visits[e]??0)+1;return a[Math.min(k,a.length)-1]};
  const done=new Set(),sent=new Map();const t0=Date.now();let state;
  while(Date.now()-t0<240000){
    let acted=false;
    for(const type of types){
      const r=await api('POST','/jobs/activation',{type,worker:'test-modeli',timeout:20000,maxJobsToActivate:10,requestTimeout:-1});
      for(const j of r.jobs??[]){if(j.processInstanceKey!==key){continue}
        await api('POST',`/jobs/${j.jobKey}/completion`,{variables:pick(j.elementId)??{}});acted=true}
    }
    for(const u of (await api('POST','/user-tasks/search',{filter:{processInstanceKey:key,state:'CREATED'}})).items){
      const k=u.userTaskKey;if(done.has(k))continue;
      if(!sent.has(k))sent.set(k,pick(u.elementId)??{}); // ponowienie wysyła te same zmienne, nie następną decyzję scenariusza
      try{await api('POST',`/user-tasks/${k}/completion`,{variables:sent.get(k)});done.add(k);acted=true}
      catch(e){if(e.status===404)done.add(k);else if(e.status!==409)throw e} // 409: zadanie w trakcie zmiany stanu, próba w następnym obiegu
    }
    for(const g of (await api('POST','/element-instances/search',{filter:{processInstanceKey:key,state:'ACTIVE',type:'EVENT_BASED_GATEWAY'}})).items){
      if(done.has(g.elementInstanceKey))continue;done.add(g.elementInstanceKey);
      const c=pick(g.elementId);if(c==='timer')continue;
      await api('POST','/messages/publication',{name:c.msg+(test?'_TestCzasu':''),correlationKey:id,timeToLive:60000,variables:c.vars??{}});acted=true;
    }
    const pi=(await api('POST','/process-instances/search',{filter:{processInstanceKey:key}})).items[0];state=pi?.state;
    if(pi?.hasIncident){const i=(await api('POST','/incidents/search',{filter:{processInstanceKey:key}})).items;throw new Error('INCYDENT '+JSON.stringify(i.map(x=>[x.elementId,x.errorMessage])).slice(0,500))}
    if(state&&state!=='ACTIVE')break;
    if(!acted)await sleep(400);
  }
  await sleep(1500);
  const fl0=(await api('GET',`/process-instances/${key}/sequence-flows`)).items.map(x=>x.elementId??x.sequenceFlowId);
  const el=(await api('POST','/element-instances/search',{filter:{processInstanceKey:key},page:{limit:500},sort:[{field:'startDate',order:'ASC'}]})).items;
  // silnik nie zapisuje przepływów wychodzących z bramki zdarzeniowej; uznajemy je za przebyte, gdy ukończono zdarzenie docelowe
  const been=new Set(el.filter(e=>e.state==='COMPLETED').map(e=>e.elementId));
  const evg=new Set([...d.xml.matchAll(/<bpmn:eventBasedGateway id="([^"]+)"/g)].map(m=>m[1]));
  const fl=[...fl0,...[...d.xml.matchAll(/<bpmn:sequenceFlow id="([^"]+)"[^>]*sourceRef="([^"]+)" targetRef="([^"]+)"/g)].filter(m=>evg.has(m[2])&&been.has(m[3])).map(m=>m[1])];
  const end=el.filter(e=>e.type==='END_EVENT').map(e=>e.elementName||e.elementId);
  return{id:sc.id,opis:sc.opis,instancja:key,stan:state,koniec:end,oczekiwany:sc.koniec,zgodny:state==='COMPLETED'&&JSON.stringify(end)===JSON.stringify(sc.koniec),elementy:el.length,przeplywy:[...new Set(fl)],kroki:visits};
}
const out={silnik:(await api('GET','/topology')).gatewayVersion,data:new Date().toISOString(),modele:{}};let bad=0;
for(const [k,m] of Object.entries(M)){
  if(only.length&&!only.includes(k))continue;
  const main=m.scenariusze.some(s=>!s.test)?await deploy(m.plik,false):null,tst=m.scenariusze.some(s=>s.test)?await deploy(m.plik,true):null;await sleep(1000);
  const R=[];for(const s of m.scenariusze){try{const r=await run(s,s.test?tst:main);R.push(r);if(!r.zgodny)bad++;console.log(`${r.zgodny?'OK ':'ZLE'} ${s.id} ${s.opis}: ${r.stan}, koniec: ${r.koniec.join(' + ')}, instancja ${r.instancja}`)}catch(e){bad++;R.push({id:s.id,opis:s.opis,zgodny:false,blad:e.message,przeplywy:[]});console.log('ZLE',s.id,e.message)}}
  const xml=(main??tst).xml,all=[...xml.matchAll(/<bpmn:sequenceFlow id="([^"]+)"/g)].map(x=>x[1]),cov=new Set(R.flatMap(r=>r.przeplywy));
  out.modele[k]={plik:m.plik,scenariusze:R,przeplywy:all.length,pokryte:all.filter(f=>cov.has(f)).length,niepokryte:all.filter(f=>!cov.has(f))};
  console.log(`   ${k}: przebyte przepływy ${out.modele[k].pokryte}/${all.length}`,out.modele[k].niepokryte.join(' '));
}
fs.writeFileSync('wyniki_camunda.json',JSON.stringify(out,null,1));
console.log(bad?`BŁĘDY: ${bad}`:'WSZYSTKIE SCENARIUSZE ZGODNE. Wyniki: wyniki_camunda.json');process.exitCode=bad?1:0;
