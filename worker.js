const HOUR=36e5,FINAL=['CLOSED','FILLED','WITHDRAWN','SUSPICIOUS'];
export function decide(j,now=Date.now()){
 if(FINAL.includes(j.override))return j.override;
 if(j.closing_date&&now>Date.parse(j.closing_date.slice(0,10)+'T23:59:59+02:00'))return'EXPIRED';
 if(j.link_ok===0)return'NEEDS_REVIEW';
 if(j.confirmed_at)return now-j.confirmed_at<48*HOUR&&j.link_ok===1?'VERIFIED_OPEN':'NEEDS_REVIEW';
 return now-j.seen_at<48*HOUR?'SOURCE_LISTED':'NEEDS_REVIEW';
}
export const govAllowed=env=>env.ENVIRONMENT!=='production'||env.GOVPOSTS_COMMERCIAL_PERMISSION==='true';

export function validEmployerUrl(value){
 if(typeof value!=='string'||value.length>2048)return false;
 try{
  const u=new URL(value);
  if(u.protocol!=='https:'||!u.hostname||u.username||u.password)return false;

  const host=u.hostname.toLowerCase().replace(/\.$/,'');
  if(!host||host==='localhost'||!host.includes('.'))return false;

  // Reject IP literals. The URL parser normalizes many unusual IPv4 forms.
  if(host.startsWith('[')||/^\d+(\.\d+){3}$/.test(host))return false;

  // Require ordinary DNS hostname syntax.
  if(host.length>253||!host.split('.').every(label=>
    label.length>0&&label.length<=63&&
   /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label)
  ))return false;

  if(/\.(?:localhost|local|internal|home|lan|test|invalid|example|arpa)$/.test(host))return false;

  return true;
 }catch{return false}
}
const pick=(o,...k)=>{for(const n of k){const v=o?.[n];if(typeof v==='string'||typeof v==='number')return String(v);if(v?.name)return v.name}return null};

const SOURCES={
 opencall:{key:'OPENCALL_API_KEY',url:e=>'https://opencall.co.za/api/v1'+e.OPENCALL_JOBS_PATH,credit:'Listing via OpenCall'},
 govposts:{key:'GOVPOSTS_API_KEY',url:()=>'https://govposts.co.za/api/v1/jobs?limit=50',credit:'Data: govposts.co.za, from DPSA Public Service Vacancy Circulars'}
};

async function readSource(name,s,env){
 const headers={authorization:'Bearer '+env[s.key],accept:'application/json'};

 if(name!=='govposts'){
  const previous=await env.DB.prepare(
   "SELECT note FROM history WHERE type='etag' AND ref=? ORDER BY at DESC LIMIT 1"
  ).bind(name).first();

  if(previous?.note)headers['if-none-match']=previous.note;

  const r=await fetch(s.url(env),{headers});

  if(r.status===304)return {list:[],attribution:null,etag:previous.note,notModified:true};
  if(!r.ok)throw Error('HTTP '+r.status);

  const b=await r.json();
  const meta=b.meta||{};
  const rawAttribution=meta.attribution||b.attribution;

  return {
   list:b.data||b.jobs||b.results||(Array.isArray(b)?b:[]),
   attribution:typeof rawAttribution==='string'
    ?rawAttribution
    :rawAttribution?.text,
   etag:r.headers.get('etag')
  };
 }

 const list=[];
 const seen=new Set();
 let cursor=null;
 let attribution=null;

 for(let page=0;page<4;page++){
  const u=new URL(s.url(env));
  if(cursor)u.searchParams.set('cursor',cursor);

  const r=await fetch(u.toString(),{headers});
  if(!r.ok)throw Error('HTTP '+r.status);

  const b=await r.json();
  const rows=Array.isArray(b.data)?b.data:[];
  list.push(...rows);
  attribution=b.attribution?.text||attribution;

  const next=b.next_cursor?String(b.next_cursor):null;
  if(!next||seen.has(next)||rows.length===0)break;

  seen.add(next);
  cursor=next;
 }

 return {list,attribution};
}

async function sync(env){
 const outcomes=[];
 for(const[name,s]of Object.entries(SOURCES)){
  if(name==='govposts'&&!govAllowed(env)){
   outcomes.push({source:name,status:'disabled',message:'Commercial permission required'});
   continue;
  }
  if(!env[s.key]){
   outcomes.push({source:name,status:'missing_key',message:'API key is not configured'});
   continue;
  }

  try{
   const {list,attribution,etag,notModified}=await readSource(name,s,env);

   if(notModified){
    await env.DB.prepare('UPDATE vacancies SET seen_at=? WHERE source=? AND seen_at=(SELECT MAX(seen_at) FROM vacancies WHERE source=?)').bind(Date.now(),name,name).run();
    await log(env,'sync',name,'not modified (ETag); 0 imported');
    outcomes.push({source:name,status:'not_modified',message:'Unchanged; no import needed'});
    continue;
   }

   let imported=0,skipped=0;const batchAt=Date.now();

   for(const x of list.slice(0,name==='govposts'?200:100)){
    const sid=pick(x,'id','slug','reference');
    const title=pick(x,'title','job_title');
    if(!sid||!title){
     skipped++;
     continue;
    }

    const gov=name==='govposts';
    const emp=gov
      ?pick(x,'department')
      :pick(x,'organisation','employer','company','employer_name');

    const city=gov
      ?pick(x,'centre')
      :pick(x,'city','centre','location');

    const link=gov
      ?pick(x,'url')
      :pick(x,'url','source_url','listing_url','link');

    const province=gov
      ?pick(x,'province')
      :x.provinces?.[0]||pick(x,'province','region')||['Eastern Cape','Free State','Gauteng','KwaZulu-Natal','Limpopo','Mpumalanga','Northern Cape','North West','Western Cape'].find(p=>(city||'').includes(p))||null;

    const description=gov
      ?pick(x,'requirements_summary')
      :pick(x,'description','summary');

    const salary=pick(x,'salary','salary_text');
    const closing=pick(x,'closing_date','closes_at','deadline');

    // GovPosts links to its listing, not directly to the employer's application portal.
    const sourceUrl=gov?link:pick(x,'opencall_url')||link;
    const applyUrl=gov?null:pick(x,'apply_url','application_url')||link;

    const dup=[emp,title,city]
      .map(v=>(v||'').toLowerCase().replace(/\W/g,''))
      .join('|');

    await env.DB.prepare(`INSERT INTO vacancies
(id,source,title,employer,province,city,description,salary,closing_date,source_url,apply_url,attribution,dup_key,seen_at)
VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)
ON CONFLICT(id) DO UPDATE SET
title=excluded.title,
employer=excluded.employer,
province=excluded.province,
city=excluded.city,
description=excluded.description,
salary=excluded.salary,
closing_date=excluded.closing_date,
source_url=excluded.source_url,
apply_url=excluded.apply_url,
link_ok=CASE
 WHEN IFNULL(vacancies.apply_url,'')!=IFNULL(excluded.apply_url,'') THEN NULL
 ELSE vacancies.link_ok END,
checked_at=CASE
 WHEN IFNULL(vacancies.apply_url,'')!=IFNULL(excluded.apply_url,'') THEN NULL
 ELSE vacancies.checked_at END,
confirmed_at=CASE
 WHEN IFNULL(vacancies.apply_url,'')!=IFNULL(excluded.apply_url,'') THEN NULL
 ELSE vacancies.confirmed_at END,
attribution=excluded.attribution,
dup_key=excluded.dup_key,
seen_at=excluded.seen_at`)
     .bind(
      `${name}:${sid}`,name,title,emp,province,city,description,
      salary,closing,sourceUrl,applyUrl,
      attribution||s.credit,dup,batchAt
     ).run();
    imported++;
   }

   // Commit the ETag only after every vacancy write succeeds.
   if(name==='opencall'&&etag){
    await log(env,'etag',name,etag);
   }

   const message=`${imported} imported; ${skipped} skipped; ${list.length} received`;
   await log(env,'sync',name,'ok, '+message);
   outcomes.push({source:name,status:'ok',message});
  }catch(e){
   const message='Source request failed: '+e.message;
   await log(env,'sync',name,'failed: '+e.message);
   outcomes.push({source:name,status:'failed',message});
  }
 }

 const{results}=await env.DB.prepare(
  'SELECT id,apply_url FROM vacancies WHERE apply_url IS NOT NULL AND (checked_at IS NULL OR checked_at<?) ORDER BY checked_at LIMIT 8'
 ).bind(Date.now()-12*HOUR).all();

 for(const j of results){
  let ok=null;
  if(j.apply_url.startsWith('https://')){
   try{
    const r=await fetch(j.apply_url,{
     redirect:'manual',
     signal:AbortSignal.timeout(8000)
    });
    ok=r.ok?1:[404,410].includes(r.status)?0:null;
   }catch{ok=null}
  }
  await env.DB.prepare(
   'UPDATE vacancies SET link_ok=?,checked_at=? WHERE id=?'
  ).bind(ok,Date.now(),j.id).run();
  await log(env,'linkcheck',j.id,String(ok));
 }
 return outcomes;
}
const log=(env,type,ref,note)=>env.DB.prepare('INSERT INTO history(at,type,ref,note) VALUES(?,?,?,?)').bind(Date.now(),type,ref,note).run();
const view=j=>{const status=decide(j);return{...j,status,last_checked:j.checked_at?new Date(j.checked_at).toISOString().slice(0,16)+' UTC':null,
 checks:[1,j.closing_date&&status!=='EXPIRED'?1:0,j.link_ok===1?1:0,j.confirmed_at&&status==='VERIFIED_OPEN'?1:0]}};
const json=(d,s=200)=>Response.json(d,{status:s,headers:{'cache-control':'no-store'}});
// ADMIN_TOKEN is the owner. ADMIN_TEAM is optional: "name:token,name:token", tokens 32+ characters.
function adminName(req,env){
 const sent=req.headers.get('authorization')||'';
 if(env.ADMIN_TOKEN&&sent==='Bearer '+env.ADMIN_TOKEN)return'owner';
 for(const entry of String(env.ADMIN_TEAM||'').split(',')){
  const i=entry.indexOf(':'),name=entry.slice(0,i).trim(),key=entry.slice(i+1).trim();
  if(i>0&&name&&key.length>=32&&sent==='Bearer '+key)return name;
 }
 return null;
}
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
 const who=adminName(req,env);
 if(!who)return json({},401);
 if(p==='/api/admin'){
  const all=(await env.DB.prepare('SELECT * FROM vacancies').all()).results,c={};
  all.forEach(j=>{const s=decide(j);c[s]=(c[s]||0)+1});
  const reports=(await env.DB.prepare("SELECT ref job_id,note reason FROM history WHERE type='report' ORDER BY at DESC LIMIT 20").all()).results;
  const sources={};
  for(const[n,s]of Object.entries(SOURCES)){const last=await env.DB.prepare("SELECT note FROM history WHERE type='sync' AND ref=? ORDER BY at DESC LIMIT 1").bind(n).first();
   sources[n]=!env[s.key]?'API key missing':n==='govposts'&&!govAllowed(env)?'disabled, commercial permission needed':last?.note||'key set, not synced yet'}
  const recheck=all.filter(j=>j.confirmed_at&&decide(j)==='NEEDS_REVIEW').slice(0,50).map(({id,title,employer,apply_url})=>({id,title,employer,apply_url}));
  return json({recheck,counts:Object.entries(c).map(([status,n])=>({status,n})),reports,sources});
 }
 if(p==='/api/admin/sync'&&req.method==='POST'){
  const sources=await sync(env);
  const failed=sources.some(s=>s.status==='failed'||s.status==='missing_key');
  return json({ok:!failed,sources},failed?502:200);
 }
 if(p==='/api/admin/evidence'&&req.method==='POST'){
  const{id,action,note,apply_url}=await req.json();

  if(typeof id!=='string'||!id.trim()||
     typeof note!=='string'||!note.trim()||
     ![...FINAL,'confirm'].includes(action)||
     (apply_url!==undefined&&apply_url!==null&&typeof apply_url!=='string'))
   return json({},400);

  const vacancyId=id.trim();

  const current=await env.DB.prepare(
   'SELECT apply_url FROM vacancies WHERE id=?'
  ).bind(vacancyId).first();

  if(!current)return json({},404);

  const supplied=typeof apply_url==='string'?apply_url.trim():'';

  if(supplied&&(!validEmployerUrl(supplied)||action!=='confirm'))
   return json({},400);

  const nextUrl=supplied||current.apply_url;

  if(action==='confirm'&&!validEmployerUrl(nextUrl))
   return json({error:'valid_https_application_url_required'},400);

  const changed=!!supplied&&supplied!==current.apply_url;
  const ok=action==='confirm';

  if(changed){
   await env.DB.prepare(
    'UPDATE vacancies SET apply_url=?,link_ok=NULL,checked_at=NULL,confirmed_at=?,override=? WHERE id=?'
   ).bind(nextUrl,ok?Date.now():null,ok?null:action,vacancyId).run();
  }else{
   await env.DB.prepare(
    'UPDATE vacancies SET confirmed_at=?,override=? WHERE id=?'
   ).bind(ok?Date.now():null,ok?null:action,vacancyId).run();
  }

  const detail=changed?` application URL updated to ${nextUrl}`:'';
  await log(env,'admin',vacancyId,`${action}:${detail} [by ${who}] ${note.slice(0,500)}`);
  return json({ok:1,link_check_pending:changed});
 }
 return json({},404);
}
const PAGES='https://pixelprotech-za.github.io';
async function serve(req,env){
 const cross=req.headers.get('origin')===PAGES&&new URL(req.url).pathname.startsWith('/api/');
 if(cross&&req.method==='OPTIONS')return new Response(null,{status:204,headers:{'access-control-allow-origin':PAGES,'access-control-allow-methods':'GET,POST','access-control-allow-headers':'authorization,content-type','access-control-max-age':'86400',vary:'origin'}});
 const res=await handle(req,env).catch(()=>json({error:'server'},500));
 if(!cross)return res;
 const out=new Response(res.body,res);
 out.headers.set('access-control-allow-origin',PAGES);
 out.headers.set('vary','origin');
 return out;
}
export default{fetch:serve,scheduled:(_,e,c)=>c.waitUntil(sync(e))};
