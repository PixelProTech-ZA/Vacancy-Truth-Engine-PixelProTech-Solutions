import assert from 'node:assert';import{decide,govAllowed}from'./worker.js';
const n=Date.parse('2026-12-28T10:00:00Z'),b={seen_at:n,link_ok:1};
assert.equal(decide({...b,closing_date:'2026-12-01',confirmed_at:n},n),'EXPIRED');
assert.equal(decide({...b,override:'FILLED',confirmed_at:n},n),'FILLED');
assert.equal(decide({...b,link_ok:0},n),'NEEDS_REVIEW');
assert.equal(decide(b,n),'SOURCE_LISTED');
assert.equal(decide({...b,confirmed_at:n},n),'VERIFIED_OPEN');
assert.equal(govAllowed({ENVIRONMENT:'production'}),false);
console.log('6 checks passed');
