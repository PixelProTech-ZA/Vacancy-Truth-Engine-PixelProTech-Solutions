// Temporary, standalone GovPosts check. Deploy separately from the live app.
// Secrets: GOVPOSTS_API_KEY (your gpk_ key), DIAG_TOKEN (any long random string)
const ENDPOINT = 'https://govposts.co.za/api/v1/jobs?limit=1';

export default {
  async fetch(request, env) {
    if (!env.DIAG_TOKEN || request.headers.get('x-diag-token') !== env.DIAG_TOKEN) {
      return new Response('Not found', { status: 404 });
    }
    const raw = env.GOVPOSTS_API_KEY || '';
    const key = raw.trim();
    const redact = (s) => String(s)
      .replaceAll(key || 'gpk_', '[redacted]')
      .replace(/gpk_[A-Za-z0-9_-]+/g, '[redacted]');

    const report = {
      endpoint: ENDPOINT,
      secret: {
        present: key.length > 0,
        starts_with_gpk: key.startsWith('gpk_'),
        had_surrounding_whitespace: raw !== key,
      },
    };
    if (!key) return Response.json(report);

    try {
      // Manual redirects: the key is never forwarded to another URL.
      const res = await fetch(ENDPOINT, {
        headers: { authorization: `Bearer ${key}`, accept: 'application/json' },
        redirect: 'manual',
      });
      const text = await res.text();
      let body = null;
      try { body = JSON.parse(text); } catch {}

      report.http_status = res.status;
      report.content_type = res.headers.get('content-type');
      report.retry_after = res.headers.get('retry-after');
      report.location = res.headers.get('location');
      if (res.ok && Array.isArray(body?.data)) {
        report.jobs_returned = body.data.length;
        report.attribution = body.attribution ?? null;
      } else {
        report.api_error = JSON.parse(redact(JSON.stringify(body?.error ?? null)));
        report.body_excerpt = redact(text).slice(0, 500);
      }
    } catch (err) {
      report.network_error = redact(err.message);
    }
    return Response.json(report, { headers: { 'cache-control': 'no-store' } });
  },
};
