import assert from 'node:assert/strict';
import worker from './worker.js';

function setup({etag=null, existing=[], failInsert=false}={}) {
  const state = {
    history: etag ? [{type:'etag',ref:'opencall',note:etag,at:1}] : [],
    vacancies: new Map(existing.map(v=>[v.id,{...v}])),
    inserts: 0,
    failInsert
  };

  const DB = {
    prepare(sql) {
      return {
        bind(...values) {
          return {
            async first() {
              if (sql.includes("type='etag'")) {
                const rows=state.history
                  .filter(x=>x.type==='etag'&&x.ref===values[0])
                  .sort((a,b)=>b.at-a.at);
                return rows[0] ? {note:rows[0].note} : null;
              }
              return null;
            },

            async run() {
              if (sql.includes('INSERT INTO history')) {
                state.history.push({
                  at:values[0],type:values[1],
                  ref:values[2],note:values[3]
                });
                return {meta:{changes:1}};
              }

              if (sql.includes('INSERT INTO vacancies')) {
                if(state.failInsert)throw Error('Simulated vacancy database failure');

                const [id,source,title,employer,province,city,
                  description,salary,closing_date,source_url,apply_url,
                  attribution,dup_key,seen_at]=values;

                const old=state.vacancies.get(id);

                const changed=old &&
                  (old.apply_url||'') !== (apply_url||'');

                state.vacancies.set(id,{
                  ...old,id,source,title,employer,province,city,
                  description,salary,closing_date,source_url,apply_url,
                  attribution,dup_key,seen_at,
                  link_ok:changed?null:(old?.link_ok??null),
                  checked_at:changed?null:(old?.checked_at??null),
                  confirmed_at:changed?null:(old?.confirmed_at??null)
                });

                state.inserts++;
                return {meta:{changes:1}};
              }

              if(sql.startsWith('UPDATE vacancies SET seen_at')){state.touched=values;return {meta:{changes:0}};}
              throw Error('Unexpected run SQL: '+sql);
            },

            async all() {
              if (sql.includes('SELECT id,apply_url FROM vacancies')) {
                return {results:[]};
              }
              throw Error('Unexpected all SQL: '+sql);
            }
          };
        }
      };
    }
  };

  return {
    state,
    env:{
      DB,
      ADMIN_TOKEN:'test-admin',
      OPENCALL_API_KEY:'mock-api-key',
      OPENCALL_JOBS_PATH:'/vacancies?per_page=100',
      ENVIRONMENT:'production',
      GOVPOSTS_COMMERCIAL_PERMISSION:'false'
    }
  };
}

async function runSync(env) {
  return worker.fetch(new Request('https://vte.test/api/admin/sync',{
    method:'POST',
    headers:{authorization:'Bearer test-admin'}
  }),env);
}

const originalFetch=globalThis.fetch;
let checks=0;
function check(value,message) {
  assert.ok(value,message);
  checks++;
}

try {
  // 1. A 100-vacancy OpenCall response imports all 100.
  {
    const {env,state}=setup();
    let requestedUrl='';

    globalThis.fetch=async(url,options)=>{
      requestedUrl=String(url);
      check(options.headers.authorization==='Bearer mock-api-key',
        'OpenCall bearer key sent');

      const data=Array.from({length:100},(_,i)=>({
        id:String(i+1),
        title:'Vacancy '+(i+1),
        organisation:'Employer '+(i+1),
        location:'Pretoria',
        provinces:['Gauteng'],
        url:'https://employer.example.org/apply/'+(i+1),
        opencall_url:'https://opencall.co.za/jobs/'+(i+1)
      }));

      return new Response(JSON.stringify({
        data,
        meta:{attribution:'OpenCall attribution'}
      }),{
        status:200,
        headers:{etag:'"batch-100"'}
      });
    };

    const response=await runSync(env);
    const body=await response.json();

    check(response.status===200,'100-record sync returns HTTP 200');
    check(requestedUrl.includes('per_page=100'),'requests 100 records');
    check(state.inserts===100,'all 100 vacancies inserted');
    check(body.sources[0].status==='ok','OpenCall reported successful');
    check(body.sources[0].message.includes('100 imported'),'reports 100 imports');
    check(state.vacancies.get('opencall:1').attribution==='OpenCall attribution',
      'meta attribution saved');
    check(state.history.some(x=>x.type==='etag'&&x.note==='"batch-100"'),
      'ETag saved');
    check(body.sources[1].status==='disabled',
      'GovPosts remains permission-disabled');
  }

  // 2. A 304 response skips importing and sends the saved ETag.
  {
    const {env,state}=setup({etag:'"unchanged-v1"'});
    let conditionalHeader=null;

    globalThis.fetch=async(url,options)=>{
      conditionalHeader=options.headers['if-none-match'];
      return new Response(null,{status:304});
    };

    const response=await runSync(env);
    const body=await response.json();

    check(response.status===200,'304 sync returns HTTP 200');
    check(conditionalHeader==='"unchanged-v1"','saved ETag sent');
    check(state.inserts===0,'304 imports no records');
    check(state.touched?.[1]==='opencall','304 refreshes seen_at');
    check(body.sources[0].status==='not_modified',
      '304 reported as unchanged');
  }

  // 3. A failed vacancy write must not commit the response ETag.
  {
    const {env,state}=setup({failInsert:true});

    globalThis.fetch=async()=>new Response(JSON.stringify({
      data:[{
        id:'failed-1',
        title:'Vacancy whose insert fails',
        organisation:'Employer',
        url:'https://employer.example.org/apply'
      }],
      meta:{attribution:'OpenCall attribution'}
    }),{
      status:200,
      headers:{etag:'"must-not-be-committed"'}
    });

    const response=await runSync(env);
    const body=await response.json();

    check(response.status===502,'failed import returns HTTP 502');
    check(body.sources[0].status==='failed','failed import is reported');
    check(!state.history.some(x=>x.type==='etag'),
      'ETag is not saved after failed vacancy insert');
    check(state.inserts===0,'failed insert is not counted as saved');
  }

  // 4. Authentication failure is visible to the admin.
  {
    const {env}=setup();

    globalThis.fetch=async()=>new Response('Unauthorized',{status:401});

    const response=await runSync(env);
    const body=await response.json();

    check(response.status===502,'source failure returns HTTP 502');
    check(body.ok===false,'failed sync is not reported as successful');
    check(body.sources[0].status==='failed','401 reported as failure');
    check(body.sources[0].message.includes('401'),'HTTP status included');
  }

  // 5. Changed employer application URL clears old evidence.
  {
    const {env,state}=setup({
      existing:[{
        id:'opencall:1',
        apply_url:'https://old.example.org/apply',
        link_ok:1,
        checked_at:12345,
        confirmed_at:67890
      }]
    });

    globalThis.fetch=async()=>new Response(JSON.stringify({
      data:[{
        id:'1',
        title:'Updated Vacancy',
        organisation:'Employer',
        url:'https://new.example.org/apply',
        opencall_url:'https://opencall.co.za/jobs/1'
      }]
    }),{status:200});

    const response=await runSync(env);
    await response.json();

    const vacancy=state.vacancies.get('opencall:1');

    check(vacancy.apply_url==='https://new.example.org/apply',
      'new employer URL saved');
    check(vacancy.link_ok===null,'old link result cleared');
    check(vacancy.checked_at===null,'old link-check timestamp cleared');
    check(vacancy.confirmed_at===null,'old employer confirmation cleared');
  }

} finally {
  globalThis.fetch=originalFetch;
}

console.log(`${checks} sync checks passed`);
