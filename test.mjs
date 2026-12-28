import assert from 'node:assert/strict';
import { decide, govAllowed, validEmployerUrl } from './worker.js';

const now = Date.parse('2026-12-28T10:00:00Z');
const hour = 60 * 60 * 1000;
const base = { seen_at: now, link_ok: 1 };

let checks = 0;
const test = (description, actual, expected) => {
  assert.equal(actual, expected, description);
  checks++;
};

// Vacancy status
test('expired closing date', decide({...base, closing_date:'2026-12-01', confirmed_at:now}, now), 'EXPIRED');
test('manual FILLED override', decide({...base, override:'FILLED', confirmed_at:now}, now), 'FILLED');
test('manual CLOSED override', decide({...base, override:'CLOSED'}, now), 'CLOSED');
test('manual WITHDRAWN override', decide({...base, override:'WITHDRAWN'}, now), 'WITHDRAWN');
test('manual SUSPICIOUS override', decide({...base, override:'SUSPICIOUS'}, now), 'SUSPICIOUS');
test('failed application link', decide({...base, link_ok:0}, now), 'NEEDS_REVIEW');
test('unconfirmed recent listing', decide(base, now), 'SOURCE_LISTED');
test('recently confirmed and responding link', decide({...base, confirmed_at:now}, now), 'VERIFIED_OPEN');
test('confirmation just inside 48 hours', decide({...base, confirmed_at:now-48*hour+1}, now), 'VERIFIED_OPEN');
test('confirmation exactly 48 hours old', decide({...base, confirmed_at:now-48*hour}, now), 'NEEDS_REVIEW');
test('confirmation older than 48 hours', decide({...base, confirmed_at:now-49*hour}, now), 'NEEDS_REVIEW');
test('listing exactly 48 hours old', decide({...base, seen_at:now-48*hour}, now), 'NEEDS_REVIEW');
test('listing just inside 48 hours', decide({...base, seen_at:now-48*hour+1}, now), 'SOURCE_LISTED');
test('confirmation without successful link check', decide({...base, link_ok:null, confirmed_at:now}, now), 'NEEDS_REVIEW');

// GovPosts permission gate
test('production blocked by default', govAllowed({ENVIRONMENT:'production'}), false);
test('production blocked when permission is false', govAllowed({ENVIRONMENT:'production', GOVPOSTS_COMMERCIAL_PERMISSION:'false'}), false);
test('production allowed only with explicit permission', govAllowed({ENVIRONMENT:'production', GOVPOSTS_COMMERCIAL_PERMISSION:'true'}), true);
test('non-production remains available for testing', govAllowed({ENVIRONMENT:'development'}), true);

// Employer application URL validation
test('accepts official HTTPS URL', validEmployerUrl('https://www.gov.za/apply'), true);
test('accepts HTTPS URL with port', validEmployerUrl('https://example.gov.za:8443/apply'), true);
test('rejects HTTP', validEmployerUrl('http://example.gov.za/apply'), false);
test('rejects javascript URL', validEmployerUrl('javascript:alert(1)'), false);
test('rejects embedded credentials', validEmployerUrl('https://user:pass@example.gov.za/apply'), false);
test('rejects malformed URL', validEmployerUrl('not-a-url'), false);
test('rejects empty URL', validEmployerUrl(''), false);
test('rejects non-string URL', validEmployerUrl(null), false);
test('rejects URL over 2048 characters', validEmployerUrl('https://example.gov.za/' + 'a'.repeat(2048)), false);
test('accepts hyphenated employer domain', validEmployerUrl('https://my-employer.co.za/apply'), true);
test('rejects hostname with leading hyphen', validEmployerUrl('https://-bad.gov.za'), false);
test('rejects hostname with trailing hyphen', validEmployerUrl('https://bad-.gov.za'), false);
test('rejects IPv4 loopback', validEmployerUrl('https://127.0.0.1'), false);
test('rejects private IPv4 address', validEmployerUrl('https://192.168.1.10'), false);
test('rejects IPv6 loopback', validEmployerUrl('https://[::1]'), false);
test('rejects localhost', validEmployerUrl('https://localhost'), false);
test('rejects internal hostname suffix', validEmployerUrl('https://service.internal'), false);


console.log(`${checks} checks passed`);
