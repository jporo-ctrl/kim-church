// KIM fundraising: public campaign pages, giving, receipts and admin, in one function.
// Uses KIM's own Stripe account and the kim_campaigns / kim_givers tables.
const { createClient } = require('@supabase/supabase-js');
const Stripe = require('stripe');
const { Resend } = require('resend');
const fs = require('fs');
const path = require('path');

const SITE = 'https://kim.church';
const BUCKET = 'kim-campaign-images';
const MAX_ITEMS = 13;
const DEFAULT_SLUG = 'a-home-for-kim-church';
const FEE_PCT = 0.029, FEE_FIXED = 30;

const hits = new Map();
function limited(req, key, max) {
  const ip = String((req.headers['x-forwarded-for'] || '').split(',')[0] || 'x').trim();
  const k = key + ':' + ip, now = Date.now();
  const arr = (hits.get(k) || []).filter(t => now - t < 60000);
  arr.push(now); hits.set(k, arr);
  if (hits.size > 5000) hits.clear();
  return arr.length > max;
}
const sb = () => createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const isAdmin = req => { const p = process.env.ADMIN_PASSWORD; return !!p && req.headers['x-admin-password'] === p; };
const todayCentral = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });

async function fetchAll(build) {
  const out = [];
  for (let from = 0; from < 20000; from += 1000) {
    const { data, error } = await build().range(from, from + 999);
    if (error) throw error;
    out.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  return out;
}
async function totalsFor(db, id) {
  const rows = await fetchAll(() => db.from('kim_givers').select('amount,campaign_item,email').eq('campaign_id', id).eq('status', 'completed'));
  let raised = 0; const who = new Set(), byItem = {};
  for (const r of rows) {
    const c = Math.round(Number(r.amount) * 100) || 0;
    raised += c;
    if (r.email) who.add(String(r.email).trim().toLowerCase());
    if (r.campaign_item) byItem[r.campaign_item] = (byItem[r.campaign_item] || 0) + c;
  }
  return { raised, supporters: who.size, byItem };
}
function shape(c, t) {
  const ended = c.status === 'closed' || !!(c.ends_on && todayCentral() > c.ends_on);
  return {
    id: c.id, slug: c.slug, title: c.title, story: c.story, goalCents: c.goal_cents, raisedCents: t.raised, supporters: t.supporters,
    imageUrl: c.image_url || '', endsOn: c.ends_on || '', ended, status: c.status, enabled: c.status === 'active' && !ended,
    items: (c.items || []).map(i => ({ id: i.id, name: i.name, goalCents: i.goal_cents || 0, raisedCents: t.byItem[i.id] || 0 }))
  };
}
async function bySlug(db, slug) {
  const s = String(slug || '').toLowerCase();
  if (!/^[a-z0-9-]{2,60}$/.test(s)) return null;
  const { data, error } = await db.from('kim_campaigns').select('*').eq('slug', s).maybeSingle();
  if (error) throw error;
  return data || null;
}

function cleanCampaign(b, db) {
  const title = String(b.title || '').trim();
  if (title.length < 3 || title.length > 120) return { error: 'Give the campaign a title (3 to 120 characters).' };
  const story = String(b.story || '').trim().slice(0, 6000);
  const goal = Math.round(Number(b.goal) * 100);
  if (!Number.isFinite(goal) || goal < 100 || goal > 100000000) return { error: 'Enter a goal between $1 and $1,000,000.' };
  const ends = String(b.endsOn || '').trim();
  if (ends && !/^\d{4}-\d{2}-\d{2}$/.test(ends)) return { error: 'End date is not valid.' };
  const img = String(b.imageUrl || '').trim();
  const okPrefix = (process.env.SUPABASE_URL || '') + '/storage/v1/object/public/' + BUCKET + '/';
  if (img && !img.startsWith(okPrefix)) return { error: 'Photo must be uploaded through this page.' };
  const raw = Array.isArray(b.items) ? b.items : [];
  if (raw.length > MAX_ITEMS) return { error: 'Use up to ' + MAX_ITEMS + ' items.' };
  const items = [], seen = new Set();
  for (const it of raw) {
    const name = String((it && it.name) || '').trim().slice(0, 60);
    const g = Math.round(Number(it && it.goal) * 100);
    if (!name && !(g > 0)) continue;
    if (name.length < 2) return { error: 'Give each item a name.' };
    let id = String((it && it.id) || '').replace(/[^a-z0-9]/gi, '').slice(0, 12);
    if (!id || seen.has(id)) id = Math.random().toString(36).slice(2, 10);
    seen.add(id);
    items.push({ id, name, goal_cents: g > 0 ? g : 0 });
  }
  return { fields: { title, story, goal_cents: goal, ends_on: ends || null, image_url: img || null, items } };
}
async function uniqueSlug(db, title) {
  const base = (String(title).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) || 'campaign');
  for (let n = 0; n < 30; n++) {
    const s = n ? base + '-' + (n + 1) : base;
    if (!(await bySlug(db, s))) return s;
  }
  return base + '-' + Math.random().toString(36).slice(2, 6);
}

async function sendReceipt(row, title) {
  if (!process.env.RESEND_API_KEY || !row.email) return;
  const resend = new Resend(process.env.RESEND_API_KEY);
  const first = esc(String(row.full_name || '').trim().split(' ')[0] || 'friend');
  const amt = Number(row.amount).toFixed(2);
  const freq = row.frequency === 'monthly' ? 'monthly' : 'one-time';
  await resend.emails.send({
    from: 'Kingdom Insights Ministries <give@kim.church>', to: row.email, subject: 'Thank you for your gift to ' + title,
    html: '<div style="font-family:Georgia,serif;max-width:560px;margin:0 auto;color:#1A1613;background:#fff;">' +
      '<div style="padding:24px;text-align:center;border-bottom:3px solid #C8922A;margin-bottom:32px;"><img src="' + SITE + '/kim-logo-email.png" alt="Kingdom Insights Ministries" style="height:60px;"></div>' +
      '<div style="padding:0 24px 24px;"><h1 style="font-size:30px;font-weight:600;margin-bottom:16px;">Thank you, ' + first + '.</h1>' +
      '<p style="font-size:16px;line-height:1.8;color:#6B6560;">Your ' + freq + ' gift of <strong style="color:#1A1613;">$' + amt + '</strong> to <strong style="color:#1A1613;">' + esc(title) + '</strong> has been received.' +
      (freq === 'monthly' ? ' It will be given automatically each month until you cancel.' : '') + '</p>' +
      '<div style="margin:28px 0;padding:22px;background:#FBF4E8;border-left:3px solid #C8922A;"><p style="font-size:14px;font-style:italic;color:#6B6560;line-height:1.7;margin:0;">"Each of you should give what you have decided in your heart to give, not reluctantly or under compulsion, for God loves a cheerful giver." (2 Corinthians 9:7)</p></div>' +
      '<p style="font-size:14px;line-height:1.8;color:#6B6560;">View your giving history, download your statement, or manage a monthly gift anytime at <a href="' + SITE + '/my-giving" style="color:#C8922A;">kim.church/my-giving</a>.</p>' +
      '<p style="font-size:13px;color:#6B6560;margin-top:28px;">Kingdom Insights Ministries<br>kim.church</p></div></div>'
  });
}

module.exports = async function handler(req, res) {
  const q = req.query || {}, b = (req.method === 'POST' && req.body && typeof req.body === 'object') ? req.body : {};
  const action = String(q.action || b.action || '');
  try {
    // ---------- public ----------
    if (action === 'page' && req.method === 'GET') {
      const db = sb();
      let c = null; try { c = await bySlug(db, q.slug); } catch (e) {}
      const slug = c ? c.slug : String(q.slug || '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 60);
      let html = fs.readFileSync(path.join(process.cwd(), 'campaign.html'), 'utf8');
      const title = c ? c.title : 'Give | Kingdom Insights Ministries';
      const desc = c ? (String(c.story).split(/\n/)[0] || '').slice(0, 200) : 'Support Kingdom Insights Ministries. Every gift goes directly to KIM.';
      const img = (c && c.image_url) || SITE + '/kim-logo.png';
      const url = SITE + '/campaign/' + slug;
      const tags = '<title>' + esc(title) + '</title><meta name="description" content="' + esc(desc) + '">' +
        '<meta property="og:type" content="website"><meta property="og:url" content="' + esc(url) + '"><meta property="og:title" content="' + esc(title) + '">' +
        '<meta property="og:description" content="' + esc(desc) + '"><meta property="og:image" content="' + esc(img) + '">' +
        '<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="' + esc(title) + '"><meta name="twitter:description" content="' + esc(desc) + '"><meta name="twitter:image" content="' + esc(img) + '">' +
        '<script>window.__KIM_SLUG__=' + JSON.stringify(slug).replace(/</g, '\\u003c') + ';</script>';
      html = html.replace('<!--OG-->', tags);
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'public, s-maxage=30, stale-while-revalidate=120');
      return res.status(200).send(html);
    }
    if (action === 'public' && req.method === 'GET') {
      if (limited(req, 'pub', 120)) return res.status(429).json({ error: 'Too many requests. Please wait a moment.' });
      const db = sb(), c = await bySlug(db, q.slug);
      if (!c) return res.status(404).json({ error: 'This campaign was not found.' });
      res.setHeader('Cache-Control', 'public, s-maxage=15, stale-while-revalidate=60');
      return res.status(200).json(shape(c, await totalsFor(db, c.id)));
    }
    if (action === 'list' && req.method === 'GET') {
      if (limited(req, 'list', 120)) return res.status(429).json({ error: 'Too many requests. Please wait a moment.' });
      const db = sb();
      const { data, error } = await db.from('kim_campaigns').select('*').eq('status', 'active').order('created_at', { ascending: false }).limit(12);
      if (error) throw error;
      const out = [];
      for (const c of (data || [])) { const s = shape(c, await totalsFor(db, c.id)); if (!s.ended) out.push(s); }
      res.setHeader('Cache-Control', 'public, s-maxage=15, stale-while-revalidate=60');
      return res.status(200).json({ campaigns: out });
    }

    // ---------- giving ----------
    if (action === 'give' && req.method === 'POST') {
      if (limited(req, 'give', 12)) return res.status(429).json({ error: 'Too many attempts. Please wait a minute.' });
      const db = sb(), c = await bySlug(db, b.slug);
      if (!c) return res.status(404).json({ error: 'This campaign was not found.' });
      const s = shape(c, { raised: 0, supporters: 0, byItem: {} });
      if (!s.enabled) return res.status(400).json({ error: 'This campaign is not accepting gifts right now.' });
      const gift = Math.round(Number(b.amount) * 100);
      if (!Number.isInteger(gift) || gift < 100 || gift > 1000000) return res.status(400).json({ error: 'Enter an amount between $1 and $10,000.' });
      const name = String(b.name || '').trim(), email = String(b.email || '').trim().toLowerCase(), phone = String(b.phone || '').trim().slice(0, 30);
      if (name.length < 2 || name.length > 100) return res.status(400).json({ error: 'Please enter your name.' });
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) return res.status(400).json({ error: 'Enter your email so we can send your receipt.' });
      const item = String(b.item || '');
      if (item && !(c.items || []).some(i => i.id === item)) return res.status(400).json({ error: 'That giving option is not available.' });
      const monthly = b.monthly === true || b.frequency === 'monthly';
      const charge = b.coverFee === true ? Math.ceil((gift + FEE_FIXED) / (1 - FEE_PCT)) : gift;
      const freq = monthly ? 'monthly' : 'one-time';
      const meta = { full_name: name, email, phone, frequency: freq, tier: '', campaign_id: c.id, campaign_slug: c.slug, campaign_item: item, gift_cents: String(gift) };
      const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
      let clientSecret, piId;
      if (!monthly) {
        const pi = await stripe.paymentIntents.create({ amount: charge, currency: 'usd', automatic_payment_methods: { enabled: true }, metadata: meta, description: 'Gift to ' + c.title });
        clientSecret = pi.client_secret; piId = pi.id;
      } else {
        const found = await stripe.customers.list({ email, limit: 1 });
        const customer = found.data[0] || await stripe.customers.create({ email, name, phone: phone || undefined });
        try { await stripe.products.retrieve('kim_recurring_gift'); }
        catch (e) { await stripe.products.create({ id: 'kim_recurring_gift', name: 'Recurring gift to Kingdom Insights Ministries' }); }
        const sub = await stripe.subscriptions.create({
          customer: customer.id,
          items: [{ price_data: { currency: 'usd', product: 'kim_recurring_gift', unit_amount: charge, recurring: { interval: 'month' } } }],
          payment_behavior: 'default_incomplete',
          payment_settings: { save_default_payment_method: 'on_subscription' },
          metadata: meta, expand: ['latest_invoice.confirmation_secret']
        });
        clientSecret = sub.latest_invoice.confirmation_secret.client_secret; piId = clientSecret.split('_secret_')[0];
      }
      const ins = await db.from('kim_givers').insert({
        full_name: name, email, phone: phone || null, amount: gift / 100, frequency: freq, tier: null,
        campaign_id: c.id, campaign_item: item || null, stripe_payment_intent: piId, status: 'pending', created_at: new Date().toISOString()
      });
      if (ins && ins.error) throw ins.error;
      return res.status(200).json({ clientSecret });
    }
    if (action === 'confirm' && req.method === 'POST') {
      if (limited(req, 'confirm', 30)) return res.status(429).json({ error: 'Too many requests.' });
      const id = String(b.paymentIntentId || '');
      if (!/^pi_[A-Za-z0-9]+$/.test(id)) return res.status(400).json({ error: 'Payment not found.' });
      const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
      const pi = await stripe.paymentIntents.retrieve(id);
      if (!['succeeded', 'processing'].includes(pi.status)) return res.status(400).json({ error: 'Payment not completed' });
      const m = pi.metadata || {};
      if (!m.campaign_id) return res.status(400).json({ error: 'Not a campaign gift.' });
      const db = sb();
      await db.from('kim_givers').update({ status: 'completed' }).eq('stripe_payment_intent', id);
      const { data: sent } = await db.from('kim_givers').update({ receipt_sent: true }).eq('stripe_payment_intent', id).eq('receipt_sent', false).select('full_name,email,amount,frequency');
      const c = await bySlug(db, m.campaign_slug);
      if (sent && sent.length) { try { await sendReceipt(sent[0], c ? c.title : 'Kingdom Insights Ministries'); } catch (e) { console.error('receipt failed', e && e.message); } }
      return res.status(200).json({ ok: true });
    }

    // ---------- admin ----------
    if (action.startsWith('admin_')) {
      if (!isAdmin(req)) { await new Promise(r => setTimeout(r, 800)); return res.status(401).json({ error: 'Unauthorized' }); }
      const db = sb();
      if (action === 'admin_list') {
        const { data, error } = await db.from('kim_campaigns').select('*').order('created_at', { ascending: false });
        if (error) throw error;
        const out = [];
        for (const c of (data || [])) out.push(shape(c, await totalsFor(db, c.id)));
        return res.status(200).json({ campaigns: out });
      }
      if (action === 'admin_save' && req.method === 'POST') {
        const v = cleanCampaign(b, db);
        if (v.error) return res.status(400).json({ error: v.error });
        if (b.id) {
          const { data, error } = await db.from('kim_campaigns').update({ ...v.fields, updated_at: new Date().toISOString() }).eq('id', String(b.id)).select('*');
          if (error) throw error;
          if (!data || !data.length) return res.status(404).json({ error: 'Campaign not found.' });
          return res.status(200).json({ ok: true, slug: data[0].slug });
        }
        const slug = await uniqueSlug(db, v.fields.title);
        const { error } = await db.from('kim_campaigns').insert({ slug, status: 'active', ...v.fields });
        if (error) throw error;
        return res.status(200).json({ ok: true, slug });
      }
      if (action === 'admin_status' && req.method === 'POST') {
        if (!['active', 'paused', 'closed'].includes(b.status)) return res.status(400).json({ error: 'Bad status.' });
        const { error } = await db.from('kim_campaigns').update({ status: b.status, updated_at: new Date().toISOString() }).eq('id', String(b.id));
        if (error) throw error;
        return res.status(200).json({ ok: true });
      }
      if (action === 'admin_gifts' && req.method === 'GET') {
        const rows = await fetchAll(() => db.from('kim_givers').select('created_at,full_name,email,amount,frequency,campaign_item,status').eq('campaign_id', String(q.id)).order('created_at', { ascending: false }));
        return res.status(200).json({ gifts: rows });
      }
      if (action === 'admin_upload' && req.method === 'POST') {
        const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(b.dataUrl || ''));
        if (!m) return res.status(400).json({ error: 'Choose a JPG, PNG or WebP photo.' });
        const buf = Buffer.from(m[2], 'base64');
        if (buf.length > 3500000) return res.status(400).json({ error: 'That photo is too large. Try a smaller one.' });
        const ext = m[1] === 'jpeg' ? 'jpg' : m[1];
        const file = Date.now() + '-' + Math.random().toString(36).slice(2, 8) + '.' + ext;
        const up = await db.storage.from(BUCKET).upload(file, buf, { contentType: 'image/' + m[1], upsert: false });
        if (up.error) throw up.error;
        const pub = db.storage.from(BUCKET).getPublicUrl(file);
        return res.status(200).json({ url: pub.data.publicUrl });
      }
    }
    return res.status(404).json({ error: 'Not found' });
  } catch (err) {
    console.error('fund error:', err && (err.message || err));
    return res.status(500).json({ error: 'Something went wrong. Please try again.' });
  }
};
