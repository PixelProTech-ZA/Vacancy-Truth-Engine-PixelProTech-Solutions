#!/usr/bin/env python3
"""Run inside ~/vte. Saves up to 100 jobs per source and rotates OpenCall pages.
Does not touch GOVPOSTS_COMMERCIAL_PERMISSION or any secret. Writes .bak copies."""
import re, shutil, sys

w = open('worker.js').read()
t = open('wrangler.toml').read()

start = w.find('   for(const x of list.slice(0,12)){')
end = w.find("   await log(env,'sync',name,`ok,")
old_url = "url:e=>'https://opencall.co.za/api/v1'+e.OPENCALL_JOBS_PATH,"
if start < 0 or end < start or old_url not in w or 'per_page=12&' not in t:
    sys.exit('Code differs from what was expected. Nothing changed.')

new_loop = """   const rows=[];
   for(const x of list.slice(0,100)){
    const sid=pick(x,'id','slug','reference'),title=pick(x,'title','job_title');if(!sid||!title)continue;
    const emp=pick(x,'organisation','employer','company','employer_name','department'),city=pick(x,'city','centre','location'),link=pick(x,'url','source_url','listing_url','link');
    const dup=[emp,title,city].map(v=>(v||'').toLowerCase().replace(/\\W/g,'')).join('|');
    rows.push([`${name}:${sid}`,name,title,emp,x.provinces?.[0]||pick(x,'province','region'),city,pick(x,'description','summary'),pick(x,'salary','salary_text'),pick(x,'closing_date','closes_at','deadline'),pick(x,'opencall_url')||link,pick(x,'apply_url','application_url')||link,b.attribution?.text||s.credit,dup,Date.now()]);
   }
   // One statement for all rows, to stay within the D1 per-run query limit.
   const cols=Array.from({length:14},(_,i)=>`json_extract(value,'$[${i}]')`).join(',');
   await env.DB.prepare(`INSERT INTO vacancies(id,source,title,employer,province,city,description,salary,closing_date,source_url,apply_url,attribution,dup_key,seen_at) SELECT ${cols} FROM json_each(?) WHERE true
ON CONFLICT(id) DO UPDATE SET title=excluded.title,employer=excluded.employer,province=excluded.province,city=excluded.city,description=excluded.description,salary=excluded.salary,closing_date=excluded.closing_date,source_url=excluded.source_url,apply_url=excluded.apply_url,seen_at=excluded.seen_at`).bind(JSON.stringify(rows)).run();
"""
w = w[:start] + new_loop + w[end:]
# Cron runs every 4 hours, so this walks pages 1 to 6 each day (6 of the 10 free requests).
w = w.replace(old_url, "url:e=>'https://opencall.co.za/api/v1'+e.OPENCALL_JOBS_PATH+'&page='+(Math.floor(new Date().getUTCHours()/4)+1),")
t = t.replace('per_page=12&', 'per_page=100&')

for f, s in (('worker.js', w), ('wrangler.toml', t)):
    shutil.copy(f, f + '.bak')
    open(f, 'w').write(s)
print('Updated worker.js and wrangler.toml')
