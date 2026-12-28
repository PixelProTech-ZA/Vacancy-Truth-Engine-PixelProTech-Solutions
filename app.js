const $=s=>document.querySelector(s),main=$('#main');
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>`&#${c.charCodeAt(0)};`);
const url=u=>/^https?:\/\//.test(u||'')?esc(u):'';
const PROV=['Eastern Cape','Free State','Gauteng','KwaZulu-Natal','Limpopo','Mpumalanga','Northern Cape','North West','Western Cape'];
let token='',view='listed';
const api=async(p,o={})=>{
 const r=await fetch((location.hostname.endsWith('github.io')?SERVER:'')+'/api/'+p,{...o,headers:{'content-type':'application/json',...(token&&{authorization:'Bearer '+token})}});
 const data=await r.json();
 if(!r.ok){const error=Error(r.status);error.data=data;throw error}
 return data;
};
const isCircular=j=>/dpsa\.gov\.za\/.*\.pdf/i.test(j.source_url||'');
const statusText=j=>j.status==='VERIFIED_OPEN'?'Verified · employer evidence and link checked':(isCircular(j)?'Listed in DPSA circular':'Source listed')+' · not employer-confirmed';
const closes=d=>{if(!d)return'Closing date not stated';const n=Math.floor((Date.parse(d.slice(0,10)+'T23:59:59+02:00')-Date.now())/864e5);
 return n===0?'Closes today':n===1?'Closes tomorrow':n>1&&n<=7?`Closes in ${n} days`:`Closing date: ${d.slice(0,10)}`};
const place=j=>{const c=j.city||'';if(j.province)return[c,c.includes(j.province)?'':j.province].filter(Boolean).join(', ');
 return PROV.some(x=>c.includes(x))?c:[c,'Province not stated'].filter(Boolean).join(', ')};
const confirmButton=id=>`<button data-confirm="${esc(id)}">Confirm open</button>`;
const card=j=>{const checks=j.checks.map((c,i)=>i===2&&isCircular(j)&&j.status!=='VERIFIED_OPEN'?0:c);return`<article><div class="q" role="img" aria-label="${checks.filter(Boolean).length} of 4 checks passed">${checks.map(c=>`<i class="${c?'on':''}"></i>`).join('')}</div><div>
<h2>${esc(j.title)}</h2><p class="m">${statusText(j)}</p><p>${esc(j.employer||'Employer not stated')}<br><span class="m">${esc(place(j))}. ${esc(closes(j.closing_date))}</span></p>
<details><summary>Evidence and apply</summary>
${['Listed by a source','Closing date not passed','Application link responded','Employer evidence recorded'].map((n,i)=>`<p class="m">${n}: ${checks[i]?'yes':'not proven'}</p>`).join('')}
<p class="m">Link last checked: ${j.last_checked?esc(new Date(j.last_checked.replace(' UTC','Z').replace(' ','T')).toLocaleString('en-ZA',{dateStyle:'medium',timeStyle:'short'})):'not yet'}</p><p>${esc(j.description||'')}</p>
<p>Salary: ${esc(j.salary||'not disclosed')}</p><p class="m">${esc(j.id.startsWith('opencall:')?'Listing via OpenCall (opencall.co.za)':j.attribution||'')}</p>
${url(j.apply_url)?`<a class="btn go" href="${url(j.apply_url)}" target="_blank" rel="noopener">Apply at source</a>`:''}
${url(j.source_url)?`<a class="btn" href="${url(j.source_url)}" target="_blank" rel="noopener">Original listing</a>`:''}
<button data-report="${esc(j.id)}">Report a problem</button>${token?confirmButton(j.id):''}</details></div></article>`};
async function feed(){
 main.innerHTML=`<input id="s" type="search" placeholder="Job title or employer" aria-label="Search"><select id="p" aria-label="Province"><option value="">All provinces</option>${PROV.map(p=>`<option>${p}</option>`).join('')}</select><div id="list"></div>`;
 const load=async()=>{const st=view=='verified'?'VERIFIED_OPEN':'SOURCE_LISTED',q=$('#s').value,p=$('#p').value;let jobs;
  try{jobs=(await api(`jobs?status=${st}&q=${encodeURIComponent(q)}&province=${encodeURIComponent(p)}`)).jobs}
  catch{if($('#list'))$('#list').innerHTML='<p class="test">We cannot load vacancies right now. Check your connection and try again shortly.</p>';return}
  if(!$('#list'))return;
  $('#list').innerHTML=(jobs.map(card).join('')||`<p>No ${st=='VERIFIED_OPEN'?'verified':'source-listed'} vacancies match. We only show what is in the database.</p>`)};
 let t;$('#s').oninput=()=>{clearTimeout(t);t=setTimeout(load,300)};$('#p').onchange=load;load()}
const how=()=>main.innerHTML=`<h2>Four squares, four checks</h2><p>Each filled square is evidence we hold: a source lists the job, the closing date has not passed, the application link responded, and employer evidence was recorded by a reviewer.</p>
<p><b>Verified</b> needs a responding link and employer evidence under 48 hours old, with no passed closing date. If no closing date is stated, that square stays empty.</p><p><b>Listed</b> means a recognised source shows it, but we have not proved it with the employer.</p>
<p>A working link does not prove a job is open. No check guarantees employment. Never pay to apply.</p>`;
async function admin(){
 if(!token){main.innerHTML='<input id="k" type="password" placeholder="Admin token" aria-label="Admin token"><button class="go" id="in">Sign in</button>';$('#in').onclick=()=>{token=$('#k').value.trim();admin()};return}
 try{const d=await api('admin');main.innerHTML=`<button class="go" id="sync">Sync and check now</button>
 <h2>Connections</h2>${Object.entries(d.sources).map(([k,v])=>`<p>${esc(k)}: ${esc(v)}</p>`).join('')}
 <h2>Vacancies</h2>${d.counts.map(c=>`<p>${esc(c.status)}: ${c.n}</p>`).join('')||'<p>None yet.</p>'}
 <h2>Needs re-check</h2>${(d.recheck||[]).map(j=>`<div><p>${esc(j.title)}<br><span class="m">${esc(j.employer||'')}</span></p>${url(j.apply_url)?`<a class="btn" href="${url(j.apply_url)}" target="_blank" rel="noopener">Open job page</a>`:''}${confirmButton(j.id)}</div>`).join('')||'<p>None.</p>'}
 <h2>Record evidence</h2><input id="id" placeholder="Vacancy ID"><select id="a"><option value="confirm">Employer evidence shows open</option><option value="CLOSED">Closed</option><option value="FILLED">Filled</option><option value="WITHDRAWN">Withdrawn</option><option value="SUSPICIOUS">Suspicious</option></select><input id="u" type="url" placeholder="Employer application URL (HTTPS; optional)"><p class="m">Only provide this URL when confirming an open vacancy. It must be checked again before verification.</p><textarea id="n" placeholder="What you saw, and where"></textarea><button id="save">Save evidence</button><p id="feedback" class="m" role="status"></p>
 <h2>Recent reports</h2>${d.reports.map(r=>`<p>${esc(r.job_id)}: ${esc(r.reason)}</p>`).join('')||'<p>None.</p>'}`;
  $('#sync').onclick=async()=>{
   const button=$('#sync');
   button.disabled=true;
   button.textContent='Syncing…';
   let result;
   try{
    result=await api('admin/sync',{method:'POST'});
   }catch(e){
    result=e.data||{sources:[{source:'sync',message:'Request failed ('+e.message+')'}]};
   }
   await admin();
   const status=document.createElement('p');
   status.className='m';
   status.setAttribute('role','status');
   status.textContent=(result.sources||[]).map(s=>s.source+': '+s.message).join(' | ')||'No source results returned.';
   $('#sync')?.after(status);
  };
  $('#save').onclick=async()=>{
   const button=$('#save'),feedback=$('#feedback');
   const action=$('#a').value,apply_url=$('#u').value.trim();
   if(apply_url&&action!=='confirm'){
    feedback.textContent='Clear the application URL unless you are confirming an open vacancy.';
    return;
   }
   button.disabled=true;
   feedback.textContent='Saving evidence…';
   try{
    const result=await api('admin/evidence',{
     method:'POST',
     body:JSON.stringify({
      id:$('#id').value.trim(),
      action,
      note:$('#n').value,
      apply_url
     })
    });
    await admin();
    const status=$('#feedback');
    if(status)status.textContent=action!=='confirm'
     ?`Decision saved: ${action}.`
     :result.link_check_pending
      ?'URL saved. A fresh link check is pending; this vacancy is not yet verified.'
      :'Evidence saved. Verification still depends on a successful application-link check.';
   }catch(e){
    button.disabled=false;
    feedback.textContent=e.message==='400'
     ?'Not saved. Check the HTTPS URL, action and evidence note.'
     :e.message==='404'
      ?'Vacancy ID not found.'
      :'Not saved. Check the connection and try again.';
   }
  }
 }catch{token='';main.innerHTML='<p>Sign-in failed or server unreachable. Tap Admin to try again.</p>'}}
function go(v){view=v;document.querySelectorAll('nav button').forEach(b=>b.setAttribute('aria-current',b.dataset.v==v?'page':'false'));v=='how'?how():v=='admin'?admin():feed()}
document.onclick=async e=>{const v=e.target.dataset.v,r=e.target.dataset.report;if(v)go(v);
 const c=e.target.dataset.confirm,s=e.target.dataset.save,b=e.target;
 if(c){b.insertAdjacentHTML('afterend',`<div><textarea aria-label="Evidence" placeholder="What you saw on the employer's page, and where"></textarea><button class="go" data-save="${esc(c)}">Save</button><p class="m" role="status"></p></div>`);b.disabled=true}
 if(s){const note=b.previousElementSibling.value.trim(),out=b.nextElementSibling;
  if(!note){out.textContent='Write what you saw and where first.';return}
  b.disabled=true;
  try{await api('admin/evidence',{method:'POST',body:JSON.stringify({id:s,action:'confirm',note})});out.textContent='Saved. It shows under Verified once its link check has passed.'}
  catch{b.disabled=false;out.textContent='Not saved. Try again.'}}
 if(r){const b=e.target;if(!b.nextElementSibling){b.insertAdjacentHTML('afterend','<select aria-label="Reason"><option>Filled</option><option>Closed</option><option>Broken link</option><option>Suspicious</option><option>Incorrect details</option><option>Duplicate</option></select>');b.textContent='Send report';return}
  try{await api('report',{method:'POST',body:JSON.stringify({id:r,reason:b.nextElementSibling.value})});b.textContent='Report sent'}catch{b.textContent='Report not sent'}}};
go('listed');if('serviceWorker' in navigator)navigator.serviceWorker.register('sw.js');
