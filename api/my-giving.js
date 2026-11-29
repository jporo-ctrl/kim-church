const { createClient } = require('@supabase/supabase-js');
const crypto = require('crypto');
const sha = t => crypto.createHash('sha256').update(t).digest('hex');
const likeSafe = s => s.replace(/[\\%_]/g, m => '\\' + m);

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);
  const { action, email, token } = req.body || {};
  try {
    if (action === 'send') {
      const e = String(email || '').trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) return res.status(400).json({ error: 'Please enter a valid email.' });
      const since = new Date(Date.now() - 15 * 60 * 1000).toISOString();
      const { count } = await supabase.from('kim_giving_tokens').select('*', { count: 'exact', head: true }).eq('email', e).gte('created_at', since);
      if ((count || 0) < 3) {
        const { data: found } = await supabase.from('kim_givers').select('id').ilike('email', likeSafe(e)).limit(1);
        if (found && found.length) {
          const raw = crypto.randomBytes(32).toString('hex');
          await supabase.from('kim_giving_tokens').insert({ token_hash: sha(raw), email: e, expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString() });
          const base = process.env.VERCEL_ENV === 'production' ? 'https://kim.church' : 'https://' + req.headers.host;
          const link = `${base}/my-giving?t=${raw}`;
          await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
              from: 'Kingdom Insights Ministries <give@kim.church>', to: [e], subject: 'Your KIM giving history',
              html: `<p>Click below to view your giving history and statement. This link works for 1 hour.</p><p><a href="${link}">View my giving</a></p><p>If you didn't request this, you can ignore this email.</p><p>Kingdom Insights Ministries</p>`
            })
          });
        }
      }
      return res.status(200).json({ ok: true });
    }
    if (action === 'list') {
      if (!token) return res.status(401).json({ error: 'Link missing.' });
      const { data: t } = await supabase.from('kim_giving_tokens').select('email, expires_at').eq('token_hash', sha(String(token))).maybeSingle();
      if (!t || new Date(t.expires_at) < new Date()) return res.status(401).json({ error: 'This link has expired. Please request a new one.' });
      const { data: gifts, error } = await supabase.from('kim_givers')
        .select('full_name, amount, status, created_at').ilike('email', likeSafe(t.email))
        .not('status', 'in', '(pending,failed,canceled)').order('created_at', { ascending: false });
      if (error) throw error;
      return res.status(200).json({ email: t.email, gifts });
    }
    if (action === 'portal') {
      const { data: t } = await supabase.from('kim_giving_tokens').select('email, expires_at').eq('token_hash', sha(String(token || ''))).maybeSingle();
      if (!t || new Date(t.expires_at) < new Date()) return res.status(401).json({ error: 'This link has expired. Please request a new one.' });
      const stripe = new (require('stripe'))(process.env.STRIPE_SECRET_KEY);
      const found = await stripe.customers.list({ email: t.email, limit: 1 });
      if (!found.data.length) return res.status(404).json({ error: 'No recurring gifts found for this email.' });
      const base = process.env.VERCEL_ENV === 'production' ? 'https://kim.church' : 'https://' + req.headers.host;
      const s = await stripe.billingPortal.sessions.create({ customer: found.data[0].id, return_url: base + '/my-giving' });
      return res.status(200).json({ url: s.url });
    }
    return res.status(400).json({ error: 'Unknown action' });
  } catch (err) {
    console.error('my-giving error:', err);
    return res.status(500).json({ error: 'Something went wrong. Please try again.' });
  }
};