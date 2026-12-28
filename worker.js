const HOUR=36e5,FINAL=['CLOSED','FILLED','WITHDRAWN','SUSPICIOUS'];
export function decide(j,now=Date.now()){
 if(FINAL.includes(j.override))return j.override;
 if(j.closing_date&&now>Date.parse(j.closing_date.slice(0,10)+'T23:59:59+02:00'))return'EXPIRED';
 if(j.link_ok===0)return'NEEDS_REVIEW';
 if(j.confirmed_at)return now-j.confirmed_at<48*HOUR&&j.link_ok===1?'VERIFIED_OPEN':'NEEDS_REVIEW';
 return now-j.seen_at<48*HOUR?'SOURCE_LISTED':'NEEDS_REVIEW';
}
export const govAllowed=env=>env.ENVIRONMENT!=='production'||env.GOVPOSTS_COMMERCIAL_PERMISSION==='true';
const pick=(o,...k)=>{for(const n of k){const v=o?.[n];if(typeof v==='string'||typeof v==='number')return String(v);if(v?.name)return v.name}return null};
const SOURCES={
 opencall:{key:'OPENCALL_API_KEY',url:e=>'https://opencall.co.za/api/v1'+e.OPENCALL_JOBS_PATH,credit:'Listing via OpenCall'},
 govposts:{key:'GOVPOSTS_API_KEY',url:()=>'https://govposts.co.za/api/v1/jobs?limit=50',credit:'Data: govposts.co.za, from DPSA Public Service Vacancy Circulars'}};
async function sync(env){
 for(const[name,s]of Object.entries(SOURCES)){
  if(!env[s.key]||(name==='govposts'&&!govAllowed(env)))continue;
  try{
   const r=await fetch(s.url(env),{headers:{authorization:'Bearer '+env[s.key]}});
   if(!r.ok)throw Error('HTTP '+r.status);
   const b=await r.json(),list=b.data||b.jobs||b.results||(Array.isArray(b)?b:[]);
   for(const x of list.slice(0,12)){
    const sid=pick(x,'id','slug','reference'),title=pick(x,'title','job_title');if(!sid||!title)continue;
    const emp=pick(x,'organisation','employer','company','employer_name','department'),city=pick(x,'city','centre','location'),link=pick(x,'url','source_url','listing_url','link');
    const dup=[emp,title,city].map(v=>(v||'').toLowerCase().replace(/\W/g,'')).join('|');
    await env.DB.prepare(`INSERT INTO vacancies(id,source,title,employer,province,city,description,salary,closing_date,source_url,apply_url,attribution,dup_key,seen_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)
ON CONFLICT(id) DO UPDATE SET title=excluded.title,employer=excluded.employer,province=excluded.province,city=excluded.city,description=excluded.description,salary=excluded.salary,closing_date=excluded.closing_date,source_url=excluded.source_url,apply_url=excluded.apply_url,seen_at=excluded.seen_at`)
     .bind(`${name}:${sid}`,name,title,emp,x.provinces?.[0]||pick(x,'province','region'),city,pick(x,'description','summary'),pick(x,'salary','salary_text'),pick(x,'closing_date','closes_at','deadline'),pick(x,'opencall_url')||link,pick(x,'apply_url','application_url')||link,b.attribution?.text||s.credit,dup,Date.now()).run();
   }
   await log(env,'sync',name,`ok, ${list.length} records`);
  }catch(e){await log(env,'sync',name,'failed: '+e.message)}
 }
 const{results}=await env.DB.prepare('SELECT id,apply_url FROM vacancies WHERE apply_url IS NOT NULL AND (checked_at IS NULL OR checked_at<?) ORDER BY checked_at LIMIT 8').bind(Date.now()-12*HOUR).all();
 for(const j of results){
  let ok=null;
  if(j.apply_url.startsWith('https://'))try{const r=await fetch(j.apply_url,{signal:AbortSignal.timeout(8000)});ok=r.ok?1:0}catch{ok=0}
  await env.DB.prepare('UPDATE vacancies SET link_ok=?,checked_at=? WHERE id=?').bind(ok,Date.now(),j.id).run();
  await log(env,'linkcheck',j.id,String(ok));
 }
}
const log=(env,type,ref,note)=>env.DB.prepare('INSERT INTO history(at,type,ref,note) VALUES(?,?,?,?)').bind(Date.now(),type,ref,note).run();
const view=j=>{const status=decide(j);return{...j,status,last_checked:j.checked_at?new Date(j.checked_at).toISOString().slice(0,16)+' UTC':null,
 checks:[1,j.closing_date&&status!=='EXPIRED'?1:0,j.link_ok===1?1:0,j.confirmed_at&&status==='VERIFIED_OPEN'?1:0]}};
const json=(d,s=200)=>Response.json(d,{status:s,headers:{'cache-control':'no-store'}});
async function handle(req,env){
 const u=new URL(req.url),p=u.pathname;
 if(!p.startsWith('/api/'))return env.ASSETS.fetch(req);
 if(p==='/api/jobs'){
  const like=`%${(u.searchParams.get('q')||'').slice(0,80)}%`,prov=u.searchParams.get('province')||'',want=u.searchParams.get('status')==='SOURCE_LISTED'?'SOURCE_LISTED':'VERIFIED_OPEN';
  const{results}=await env.DB.prepare(`SELECT * FROM vacancies WHERE (title LIKE ? OR IFNULL(employer,'') LIKE ?) AND (?='' OR province=?) ORDER BY seen_at DESC LIMIT 1000`).bind(like,like,prov,prov).all();
  return json({jobs:results.filter(j=>j.source!=='govposts'||govAllowed(env)).map(view).filter(j=>j.status===want).slice(0,100)});
 }
 if(p==='/api/report'&&req.method==='POST'){
  const{id,reason}=await req.json();
  const n=await env.DB.prepare("SELECT COUNT(*) n FROM history WHERE type='report' AND at>?").bind(Date.now()-24*HOUR).first();
  if(n.n>=200)return json({},429);
  if(!await env.DB.prepare('SELECT 1 FROM vacancies WHERE id=?').bind(String(id)).first())return json({},404);
  await log(env,'report',String(id),String(reason).slice(0,100));return json({ok:1});
 }
 if(!env.ADMIN_TOKEN||req.headers.get('authorization')!=='Bearer '+env.ADMIN_TOKEN)return json({},401);
 if(p==='/api/admin'){
  const all=(await env.DB.prepare('SELECT * FROM vacancies').all()).results,c={};
  all.forEach(j=>{const s=decide(j);c[s]=(c[s]||0)+1});
  const reports=(await env.DB.prepare("SELECT ref job_id,note reason FROM history WHERE type='report' ORDER BY at DESC LIMIT 20").all()).results;
  const sources={};
  for(const[n,s]of Object.entries(SOURCES)){const last=await env.DB.prepare("SELECT note FROM history WHERE type='sync' AND ref=? ORDER BY at DESC LIMIT 1").bind(n).first();
   sources[n]=!env[s.key]?'API key missing':n==='govposts'&&!govAllowed(env)?'disabled, commercial permission needed':last?.note||'key set, not synced yet'}
  return json({counts:Object.entries(c).map(([status,n])=>({status,n})),reports,sources});
 }
 if(p==='/api/admin/sync'&&req.method==='POST'){await sync(env);return json({ok:1})}
 if(p==='/api/admin/evidence'&&req.method==='POST'){
  const{id,action,note}=await req.json();
  if(!note?.trim()||![...FINAL,'confirm'].includes(action))return json({},400);
  const ok=action==='confirm';
  const r=await env.DB.prepare('UPDATE vacancies SET confirmed_at=?,override=? WHERE id=?').bind(ok?Date.now():null,ok?null:action,id).run();
  if(!r.meta.changes)return json({},404);
  await log(env,'admin',id,`${action}: ${note.slice(0,500)}`);return json({ok:1});
 }
 return json({},404);
}
export default{fetch:(r,e)=>handle(r,e).catch(()=>json({error:'server'},500)),scheduled:(_,e,c)=>c.waitUntil(sync(e))};
