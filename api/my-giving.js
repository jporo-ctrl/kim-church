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
        let known = !!(found && found.length);
        if (!known) {
          const { data: pf } = await supabase.from('kim_pledges').select('id').ilike('email', likeSafe(e)).neq('status', 'pending').limit(1);
          known = !!(pf && pf.length);
        }
        if (known) {
          const raw = crypto.randomBytes(32).toString('hex');
          await supabase.from('kim_giving_tokens').insert({ token_hash: sha(raw), email: e, expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString() });
          const base = process.env.VERCEL_ENV === 'production' ? 'https://kim.church' : 'https://' + req.headers.host;
          const link = `${base}/my-giving?t=${raw}`;
          await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
              from: 'KIM Church <give@kim.church>', to: [e], subject: 'Your KIM giving history',
              html: `<div style="font-family:Georgia,serif;max-width:560px;margin:0 auto;color:#1A1613;background:#fff;"><div style="padding:24px;text-align:center;background:#1A1613;border-bottom:3px solid #C8922A;margin-bottom:32px;"><img src="https://kim.church/kim-logo.png" alt="KIM Church" style="height:60px;"></div><div style="padding:0 24px 24px;"><p style="font-size:16px;line-height:1.8;color:#6B6560;">Click below to view your giving history, upcoming pledges and statement. This link works for 1 hour.</p><p style="margin:26px 0;text-align:center;"><a href="${link}" style="background:#C8922A;color:#fff;text-decoration:none;font-size:17px;font-weight:600;padding:14px 30px;border-radius:12px;display:inline-block;">View my giving</a></p><p style="font-size:14px;color:#6B6560;">If you didn't request this, you can ignore this email.</p><p style="font-size:13px;color:#6B6560;margin-top:28px;">KIM Church<br>kim.church</p></div></div>`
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
      const { data: pl } = await supabase.from('kim_pledges').select('amount_cents, due_on, status, campaign_id, campaign_item, stripe_payment_method_id').ilike('email', likeSafe(t.email)).in('status', ['open', 'reminded', 'failed']).order('due_on', { ascending: true });
      let pledges = [];
      if (pl && pl.length) {
        const ids = [...new Set(pl.map(p => p.campaign_id))];
        const { data: camps } = await supabase.from('kim_campaigns').select('id, title, items').in('id', ids);
        const byId = {}; (camps || []).forEach(c => { byId[c.id] = c; });
        pledges = pl.map(p => {
          const c = byId[p.campaign_id] || {}, it = (c.items || []).find(i => i.id === p.campaign_item);
          return { amount: p.amount_cents / 100, due_on: p.due_on, status: p.status, auto: !!p.stripe_payment_method_id, campaign: c.title || '', option: it ? it.name : '' };
        });
      }
      return res.status(200).json({ email: t.email, gifts, pledges });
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