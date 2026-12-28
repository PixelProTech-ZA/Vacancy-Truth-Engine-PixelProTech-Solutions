import w from './worker.js';
import assert from 'node:assert';
const P='https://pixelprotech-za.github.io';
const call=(origin,method='GET')=>w.fetch(new Request('https://x.workers.dev/api/admin',{method,headers:{origin}}),{});
let r=await call(P,'OPTIONS');assert.equal(r.status,204);assert.equal(r.headers.get('access-control-allow-origin'),P);
r=await call(P);assert.equal(r.status,401);assert.equal(r.headers.get('access-control-allow-origin'),P);
r=await call('https://evil.example');assert.equal(r.headers.get('access-control-allow-origin'),null);
console.log('3 CORS checks passed');
