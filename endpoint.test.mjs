import assert from 'node:assert/strict';
import worker from './worker.js';

function setup(vacancy = {
  id: 'opencall:123',
  apply_url: 'https://old.example.org/apply',
  link_ok: 1,
  checked_at: 1000,
  confirmed_at: null,
  override: null
}) {
  const state = {
    vacancy: vacancy ? {...vacancy} : null,
    history: []
  };

  const DB = {
    prepare(sql) {
      return {
        bind(...values) {
          return {
            async first() {
              if (sql.includes('SELECT apply_url FROM vacancies')) {
                return state.vacancy?.id === values[0]
                  ? {apply_url: state.vacancy.apply_url}
                  : null;
              }
              return null;
            },
            async run() {
              if (sql.includes('UPDATE vacancies SET apply_url=')) {
                if (state.vacancy?.id !== values[3]) {
                  return {meta:{changes:0}};
                }
                Object.assign(state.vacancy, {
                  apply_url: values[0],
                  link_ok: null,
                  checked_at: null,
                  confirmed_at: values[1],
                  override: values[2]
                });
                return {meta:{changes:1}};
              }

              if (sql.includes('UPDATE vacancies SET confirmed_at=')) {
                if (state.vacancy?.id !== values[2]) {
                  return {meta:{changes:0}};
                }
                state.vacancy.confirmed_at = values[0];
                state.vacancy.override = values[1];
                return {meta:{changes:1}};
              }

              if (sql.includes('INSERT INTO history')) {
                state.history.push({
                  at: values[0],
                  type: values[1],
                  ref: values[2],
                  note: values[3]
                });
                return {meta:{changes:1}};
              }

              throw Error('Unexpected SQL: ' + sql);
            }
          };
        }
      };
    }
  };

  return {state, env:{DB, ADMIN_TOKEN:'test-secret'}};
}

async function send(env, body, token='test-secret') {
  return worker.fetch(new Request(
    'https://vte.test/api/admin/evidence',
    {
      method:'POST',
      headers:{
        authorization:'Bearer '+token,
        'content-type':'application/json'
      },
      body:JSON.stringify(body)
    }
  ), env);
}

let checks = 0;
function check(condition, description) {
  assert.ok(condition, description);
  checks++;
}

{
  const {env} = setup();
  const r = await send(env, {id:'opencall:123',action:'confirm',note:'Checked'}, '');
  check(r.status === 401, 'admin token required');
}

{
  const {env,state} = setup();
  const r = await send(env, {
    id:'opencall:123',action:'confirm',note:'Checked',
    apply_url:'http://unsafe.example.org'
  });
  check(r.status === 400, 'HTTP application URL rejected');
  check(state.vacancy.apply_url === 'https://old.example.org/apply',
    'invalid URL does not change vacancy');
}

{
  const {env} = setup();
  const r = await send(env, {
    id:'opencall:123',action:'confirm',note:'Checked',
    apply_url:123
  });
  check(r.status === 400, 'non-string application URL rejected');
}

{
  const {env} = setup();
  const r = await send(env, {
    id:'missing',action:'confirm',note:'Checked'
  });
  check(r.status === 404, 'unknown vacancy rejected');
}

{
  const {env,state} = setup();
  const r = await send(env, {
    id:' opencall:123 ',action:'confirm',note:'Employer page checked',
    apply_url:'https://employer.example.org/apply'
  });
  const body = await r.json();
  check(r.status === 200, 'valid confirmation accepted');
  check(body.link_check_pending === true, 'changed URL requires fresh check');
  check(state.vacancy.apply_url === 'https://employer.example.org/apply',
    'new URL saved');
  check(state.vacancy.link_ok === null, 'old link result cleared');
  check(state.vacancy.checked_at === null, 'old check time cleared');
  check(state.vacancy.confirmed_at !== null, 'review timestamp recorded');
  check(state.history.length === 1, 'audit record created');
  check(state.history[0].ref === 'opencall:123', 'trimmed ID used in audit');
}

{
  const {env,state} = setup();
  const r = await send(env, {
    id:'opencall:123',action:'CLOSED',note:'Employer confirms closure',
    apply_url:'https://another.example.org/apply'
  });
  check(r.status === 400, 'URL change rejected for terminal decision');
  check(state.vacancy.override === null, 'rejected decision does not change vacancy');
}

{
  const {env,state} = setup();
  const r = await send(env, {
    id:'opencall:123',action:'CLOSED',note:'Employer confirms closure'
  });
  check(r.status === 200, 'terminal decision accepted');
  check(state.vacancy.override === 'CLOSED', 'terminal override saved');
  check(state.vacancy.confirmed_at === null, 'old confirmation cleared');
  check(state.history.length === 1, 'terminal decision audited');
}

{
  const {env} = setup({
    id:'opencall:456',apply_url:null,link_ok:null,
    checked_at:null,confirmed_at:null,override:null
  });
  const r = await send(env, {
    id:'opencall:456',action:'confirm',note:'Employer page checked'
  });
  check(r.status === 400, 'confirmation without an application URL rejected');
}

console.log(`${checks} endpoint checks passed`);
