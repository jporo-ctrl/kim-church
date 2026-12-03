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
async function pledgedFor(db, id) {
  try {
    const rows = await fetchAll(() => db.from('kim_pledges').select('amount_cents,status,stripe_payment_intent').eq('campaign_id', id).in('status', ['open', 'reminded', 'failed', 'fulfilled']));
    let pledged = 0, honored = 0, charged = 0, total = 0, n = 0;
    for (const r of rows) {
      const a = r.amount_cents || 0; total += a;
      if (r.status === 'fulfilled') { honored += a; if (r.stripe_payment_intent) charged += a; }
      else if (r.status === 'open' || r.status === 'reminded') { pledged += a; n++; }
    }
    return { pledged, pledgeCount: n, honored, charged, total };
  } catch (e) { return { pledged: 0, pledgeCount: 0, honored: 0, charged: 0, total: 0 }; }
}
const addDays = (ymd, n) => { const d = new Date(ymd + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const fmtDate = ymd => new Date(ymd + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', day: 'numeric', year: 'numeric' });
async function totalsFor(db, id) {
  const rows = await fetchAll(() => db.from('kim_givers').select('amount,campaign_item,email').eq('campaign_id', id).eq('status', 'completed'));
  let raised = 0; const who = new Set(), byItem = {};
  for (const r of rows) {
    const c = Math.round(Number(r.amount) * 100) || 0;
    raised += c;
    if (r.email) who.add(String(r.email).trim().toLowerCase());
    if (r.campaign_item) byItem[r.campaign_item] = (byItem[r.campaign_item] || 0) + c;
  }
  const pl = await pledgedFor(db, id);
  return { raised, supporters: who.size, byItem, pledged: pl.pledged, pledgeCount: pl.pledgeCount, pledgeHonored: pl.honored, pledgeCharged: pl.charged, pledgeTotal: pl.total };
}
function shape(c, t) {
  const ended = c.status === 'closed' || !!(c.ends_on && todayCentral() > c.ends_on);
  return {
    id: c.id, slug: c.slug, title: c.title, story: c.story, goalCents: c.goal_cents, raisedCents: t.raised, supporters: t.supporters, pledgedCents: t.pledged || 0, pledgeCount: t.pledgeCount || 0, honoredCents: t.pledgeHonored || 0, pledgeTotalCents: t.pledgeTotal || 0, directCents: Math.max(0, (t.raised || 0) - (t.pledgeCharged || 0)),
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
    from: 'KIM Church <give@kim.church>', to: row.email, subject: 'Thank you for your gift to ' + title,
    html: '<div style="font-family:Georgia,serif;max-width:560px;margin:0 auto;color:#1A1613;background:#fff;">' +
      '<div style="padding:24px;text-align:center;background:#1A1613;border-bottom:3px solid #C8922A;margin-bottom:32px;"><img src="' + SITE + '/kim-logo.png" alt="KIM Church" style="height:60px;"></div>' +
      '<div style="padding:0 24px 24px;"><h1 style="font-size:30px;font-weight:600;margin-bottom:16px;">Thank you, ' + first + '.</h1>' +
      '<p style="font-size:16px;line-height:1.8;color:#6B6560;">Your ' + freq + ' gift of <strong style="color:#1A1613;">$' + amt + '</strong> to <strong style="color:#1A1613;">' + esc(title) + '</strong> has been received.' +
      (freq === 'monthly' ? ' It will be given automatically each month until you cancel.' : '') + '</p>' +
      '<div style="margin:28px 0;padding:22px;background:#FBF4E8;border-left:3px solid #C8922A;"><p style="font-size:14px;font-style:italic;color:#6B6560;line-height:1.7;margin:0;">"Each of you should give what you have decided in your heart to give, not reluctantly or under compulsion, for God loves a cheerful giver." (2 Corinthians 9:7)</p></div>' +
      '<p style="font-size:14px;line-height:1.8;color:#6B6560;">View your giving history, download your statement, or manage a monthly gift anytime at <a href="' + SITE + '/my-giving" style="color:#C8922A;">kim.church/my-giving</a>.</p>' +
      '<p style="font-size:13px;color:#6B6560;margin-top:28px;">KIM Church<br>kim.church</p></div></div>'
  });
}

async function markLead(db, campaignId, email) {
  try {
    if (!campaignId || !email) return;
    await db.from('kim_leads').update({ converted_at: new Date().toISOString() }).eq('campaign_id', campaignId).eq('email', String(email).trim().toLowerCase()).is('converted_at', null);
  } catch (e) {}
}
function pledgeMail(heading, paras, camp, showBtn) {
  const link = SITE + '/campaign/' + camp.slug;
  return '<div style="font-family:Georgia,serif;max-width:560px;margin:0 auto;color:#1A1613;background:#fff;">' +
    '<div style="padding:24px;text-align:center;background:#1A1613;border-bottom:3px solid #C8922A;margin-bottom:32px;"><img src="' + SITE + '/kim-logo.png" alt="KIM Church" style="height:60px;"></div>' +
    '<div style="padding:0 24px 24px;"><h1 style="font-size:28px;font-weight:600;margin-bottom:16px;">' + heading + '</h1>' +
    paras.map(p => '<p style="font-size:16px;line-height:1.8;color:#6B6560;">' + p + '</p>').join('') +
    (showBtn ? '<p style="margin:26px 0;text-align:center;"><a href="' + link + '" style="background:#C8922A;color:#fff;text-decoration:none;font-size:17px;font-weight:600;padding:14px 30px;border-radius:12px;display:inline-block;">Give now</a></p>' : '') +
    '<p style="font-size:13px;color:#6B6560;margin-top:28px;">Questions, or a change of plans? Write to give@kim.church. See your pledges any time at <a href="' + SITE + '/my-giving" style="color:#C8922A;">kim.church/my-giving</a>.<br>KIM Church<br>kim.church</p></div></div>';
}
function pledgeWhat(p, camp) {
  const it = (camp.items || []).find(i => i.id === p.campaign_item);
  return '<strong style="color:#1A1613;">$' + (p.amount_cents / 100).toLocaleString('en-US', { minimumFractionDigits: (p.amount_cents % 100) ? 2 : 0 }) + '</strong> to <strong style="color:#1A1613;">' + esc(camp.title) + '</strong>' + (it ? ' (' + esc(it.name) + ')' : '');
}
const firstName = p => esc(String(p.full_name || '').trim().split(' ')[0] || 'friend');
async function sendPledgeThanks(p, camp) {
  if (!process.env.RESEND_API_KEY || !p.email) return;
  const auto = !!p.stripe_payment_method_id;
  await new Resend(process.env.RESEND_API_KEY).emails.send({
    from: 'KIM Church <give@kim.church>', to: p.email, subject: 'Your pledge to ' + camp.title,
    html: pledgeMail('Thank you, ' + firstName(p) + '.', [
      'We recorded your pledge of ' + pledgeWhat(p, camp) + ', planned for <strong style="color:#1A1613;">' + fmtDate(p.due_on) + '</strong>.',
      auto ? 'Nothing was charged today. On that morning we will charge the payment method you saved, and email you a receipt. If you need to change or cancel it before then, just write to us.'
           : 'Nothing is charged. On that morning we will email you a friendly reminder with a link to give in whatever way you prefer.'], camp, false)
  });
}
async function sendPledgeReminder(p, camp) {
  if (!process.env.RESEND_API_KEY || !p.email) return;
  await new Resend(process.env.RESEND_API_KEY).emails.send({
    from: 'KIM Church <give@kim.church>', to: p.email, subject: 'A friendly reminder about your pledge to ' + camp.title,
    html: pledgeMail('Hello, ' + firstName(p) + '.', [
      'Today is the day you planned to give ' + pledgeWhat(p, camp) + '. If you are ready, use the button below. Thank you for your heart for this.',
      'If your plans have changed, no problem at all. Just let us know.'], camp, true)
  });
}
async function sendPledgeEarly(p, camp) {
  if (!process.env.RESEND_API_KEY || !p.email) return;
  const auto = !!p.stripe_payment_method_id;
  await new Resend(process.env.RESEND_API_KEY).emails.send({
    from: 'KIM Church <give@kim.church>', to: p.email, subject: 'A gentle reminder about your pledge to ' + camp.title,
    html: pledgeMail('Hello, ' + firstName(p) + '.', [
      'We are so grateful for your pledge of ' + pledgeWhat(p, camp) + '. We wanted to gently remind you that it is planned for <strong style="color:#1A1613;">' + fmtDate(p.due_on) + '</strong>, about two weeks from now.',
      auto ? 'On that morning we will charge the payment method you saved, and we will write to you once more two days before. If you would like to change the amount or the date, or if your plans have changed, please just write to us. We completely understand.'
           : 'On that morning we will send you a link to give in whatever way you prefer. If your plans have changed, please just write to us. We completely understand.'], camp, false)
  });
}
async function sendPledgeHeadsUp(p, camp) {
  if (!process.env.RESEND_API_KEY || !p.email) return;
  await new Resend(process.env.RESEND_API_KEY).emails.send({
    from: 'KIM Church <give@kim.church>', to: p.email, subject: 'Heads up: your pledge to ' + camp.title + ' is coming up',
    html: pledgeMail('Hello, ' + firstName(p) + '.', [
      'A quick heads-up: on <strong style="color:#1A1613;">' + fmtDate(p.due_on) + '</strong> we will charge the payment method you saved for your pledge of ' + pledgeWhat(p, camp) + '.',
      'Nothing for you to do. If you need to change or cancel it, please write to us before then.'], camp, false)
  });
}
async function sendPledgeFailed(p, camp) {
  if (!process.env.RESEND_API_KEY || !p.email) return;
  const resend = new Resend(process.env.RESEND_API_KEY);
  await resend.emails.send({
    from: 'KIM Church <give@kim.church>', to: p.email, subject: 'We could not process your pledge to ' + camp.title,
    html: pledgeMail('Hello, ' + firstName(p) + '.', [
      'On the day you chose, we tried to process your pledge of ' + pledgeWhat(p, camp) + ', but the payment did not go through. Nothing was charged.',
      'You can still give right now with the button below, using any payment method you like.'], camp, true)
  });
  await resend.emails.send({
    from: 'KIM Church <give@kim.church>', to: 'give@kim.church', subject: 'Pledge payment failed: ' + p.full_name,
    html: '<p>The automatic charge for a pledge failed.</p><p>' + esc(p.full_name) + ', ' + esc(p.email) + ', ' + esc(p.phone) + '<br>$' + (p.amount_cents / 100).toFixed(2) + ' to ' + esc(camp.title) + '</p><p>See the Pledges list in campaigns-admin to retry or follow up.</p>'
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
      await markLead(db, m.campaign_id, m.email);
      const { data: sent } = await db.from('kim_givers').update({ receipt_sent: true }).eq('stripe_payment_intent', id).eq('receipt_sent', false).select('full_name,email,amount,frequency');
      const c = await bySlug(db, m.campaign_slug);
      if (sent && sent.length) { try { await sendReceipt(sent[0], c ? c.title : 'Kingdom Insights Ministries'); } catch (e) { console.error('receipt failed', e && e.message); } }
      return res.status(200).json({ ok: true });
    }

    // ---------- follow-up list: who started the form (saved once a full email is typed) ----------
    if (action === 'lead' && req.method === 'POST') {
      if (limited(req, 'lead', 40)) return res.status(429).json({ ok: false });
      const db = sb(), c = await bySlug(db, b.slug);
      if (!c) return res.status(200).json({ ok: false });
      const email = String(b.email || '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) return res.status(200).json({ ok: false });
      const name = String(b.name || '').trim().slice(0, 100), phone = String(b.phone || '').trim().slice(0, 30);
      const cents = Math.round(Number(b.amount) * 100), amount = (Number.isInteger(cents) && cents >= 100 && cents <= 5000000) ? cents : null;
      const itemId = String(b.item || ''), item = (itemId && (c.items || []).some(i => i.id === itemId)) ? itemId : null;
      const kind = b.kind === 'pledge' ? 'pledge' : 'give', now = new Date().toISOString();
      const { data: ex } = await db.from('kim_leads').select('id,full_name,phone,amount_cents,campaign_item').eq('campaign_id', c.id).eq('email', email).maybeSingle();
      if (ex) {
        await db.from('kim_leads').update({ full_name: name || ex.full_name, phone: phone || ex.phone, amount_cents: amount || ex.amount_cents, campaign_item: item || ex.campaign_item, kind, updated_at: now }).eq('id', ex.id);
      } else {
        await db.from('kim_leads').insert({ campaign_id: c.id, email, full_name: name || null, phone: phone || null, amount_cents: amount, campaign_item: item, kind, created_at: now, updated_at: now });
      }
      return res.status(200).json({ ok: true });
    }

    // ---------- pledges: a promise to give on a chosen date ----------
    if (action === 'pledge' && req.method === 'POST') {
      if (limited(req, 'pledge', 6)) return res.status(429).json({ error: 'Too many attempts. Please wait a minute.' });
      const db = sb(), c = await bySlug(db, b.slug);
      if (!c) return res.status(404).json({ error: 'This campaign was not found.' });
      const s = shape(c, { raised: 0, supporters: 0, byItem: {} });
      if (!s.enabled) return res.status(400).json({ error: 'This campaign is not taking pledges right now.' });
      const cents = Math.round(Number(b.amount) * 100);
      if (!Number.isInteger(cents) || cents < 100 || cents > 5000000) return res.status(400).json({ error: 'Enter a pledge between $1 and $50,000.' });
      const name = String(b.name || '').trim(), email = String(b.email || '').trim().toLowerCase(), phone = String(b.phone || '').trim().slice(0, 30);
      if (name.length < 2 || name.length > 100) return res.status(400).json({ error: 'Please enter your name.' });
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) return res.status(400).json({ error: 'Enter your email so we can confirm your pledge.' });
      const digits = phone.replace(/\D/g, '');
      if (digits.length < 10 || digits.length > 15) return res.status(400).json({ error: 'Please enter a phone number we can reach you at.' });
      const due = String(b.dueOn || '').trim(), today = todayCentral();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(due) || due <= today || due > addDays(today, 400)) return res.status(400).json({ error: 'Choose a date from tomorrow up to 13 months away.' });
      const item = String(b.item || '');
      if (item && !(c.items || []).some(i => i.id === item)) return res.status(400).json({ error: 'That giving option is not available.' });
      const note = String(b.note || '').trim().slice(0, 500);
      const row = { campaign_id: c.id, campaign_item: item || null, full_name: name, email, phone, amount_cents: cents, due_on: due, note: note || null };
      if (b.method === 'remind') {
        const ins = await db.from('kim_pledges').insert({ ...row, status: 'open' }).select('*');
        if (ins.error) throw ins.error;
        try { await sendPledgeThanks(ins.data[0], c); } catch (e) { console.error('pledge thanks failed', e && e.message); }
        await markLead(db, c.id, email);
        return res.status(200).json({ ok: true, done: true });
      }
      const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
      const found = await stripe.customers.list({ email, limit: 1 });
      const customer = found.data[0] || await stripe.customers.create({ email, name, phone });
      const si = await stripe.setupIntents.create({ customer: customer.id, usage: 'off_session', payment_method_types: ['card', 'us_bank_account'], metadata: { campaign_id: c.id, kind: 'kim_pledge' } });
      const ins = await db.from('kim_pledges').insert({ ...row, status: 'pending', stripe_customer_id: customer.id, stripe_setup_intent: si.id });
      if (ins.error) throw ins.error;
      return res.status(200).json({ ok: true, clientSecret: si.client_secret });
    }
    if (action === 'pledge_confirm' && req.method === 'POST') {
      if (limited(req, 'pledge_confirm', 20)) return res.status(429).json({ error: 'Too many requests.' });
      const id = String(b.setupIntentId || '');
      if (!/^seti_[A-Za-z0-9]+$/.test(id)) return res.status(400).json({ error: 'Not found.' });
      const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
      const si = await stripe.setupIntents.retrieve(id);
      if (!['succeeded', 'processing'].includes(si.status) || !si.payment_method) return res.status(400).json({ error: 'Your payment method was not saved.' });
      const db = sb();
      const upd = await db.from('kim_pledges').update({ status: 'open', stripe_payment_method_id: String(si.payment_method) }).eq('stripe_setup_intent', id).eq('status', 'pending').select('*');
      if (upd.error) throw upd.error;
      if (upd.data && upd.data.length) {
        await markLead(db, upd.data[0].campaign_id, upd.data[0].email);
        const { data: camp } = await db.from('kim_campaigns').select('*').eq('id', upd.data[0].campaign_id).maybeSingle();
        if (camp) { try { await sendPledgeThanks(upd.data[0], camp); } catch (e) { console.error('pledge thanks failed', e && e.message); } }
      }
      return res.status(200).json({ ok: true });
    }
    if (action === 'pledge_cron' && req.method === 'GET') {
      const secret = process.env.CRON_SECRET;
      if (!secret || req.headers.authorization !== 'Bearer ' + secret) return res.status(401).json({ error: 'Unauthorized' });
      const db = sb(), today = todayCentral(), stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
      const { data, error } = await db.from('kim_pledges').select('*').eq('status', 'open').is('charge_attempted_at', null).lte('due_on', today).limit(100);
      if (error) throw error;
      let charged = 0, failed = 0, reminded = 0, headsUp = 0, early = 0;
      // Gentle early reminder about 15 days before the date (only for pledges made more than 17 days ahead)
      const farOut = await db.from('kim_pledges').select('*').eq('status', 'open').is('early_sent_at', null).is('charge_attempted_at', null).gt('due_on', addDays(today, 2)).lte('due_on', addDays(today, 15)).limit(100);
      for (const p of (farOut.data || [])) {
        if (String(p.created_at || '').slice(0, 10) > addDays(p.due_on, -17)) continue;
        const { data: camp } = await db.from('kim_campaigns').select('*').eq('id', p.campaign_id).maybeSingle();
        if (!camp || camp.status === 'closed') continue;
        const mark = await db.from('kim_pledges').update({ early_sent_at: new Date().toISOString() }).eq('id', p.id).is('early_sent_at', null).select('id');
        if (mark.error || !mark.data || !mark.data.length) continue;
        try { await sendPledgeEarly(p, camp); early++; } catch (e) { console.error('early reminder failed', e && e.message); }
      }
      // Heads-up email for automatic pledges due in the next 2 days (skipped for pledges made in the last day)
      const soon = await db.from('kim_pledges').select('*').eq('status', 'open').not('stripe_payment_method_id', 'is', null).is('heads_up_sent_at', null).is('charge_attempted_at', null).gt('due_on', today).lte('due_on', addDays(today, 2)).lt('created_at', new Date(Date.now() - 86400000).toISOString()).limit(100);
      for (const p of (soon.data || [])) {
        const { data: camp } = await db.from('kim_campaigns').select('*').eq('id', p.campaign_id).maybeSingle();
        if (!camp || camp.status === 'closed') continue;
        const mark = await db.from('kim_pledges').update({ heads_up_sent_at: new Date().toISOString() }).eq('id', p.id).is('heads_up_sent_at', null).select('id');
        if (mark.error || !mark.data || !mark.data.length) continue;
        try { await sendPledgeHeadsUp(p, camp); headsUp++; } catch (e) { console.error('heads-up failed', e && e.message); }
      }
      for (const p of (data || [])) {
        const { data: camp } = await db.from('kim_campaigns').select('*').eq('id', p.campaign_id).maybeSingle();
        if (!camp || camp.status === 'closed') continue;
        const claim = await db.from('kim_pledges').update({ charge_attempted_at: new Date().toISOString() }).eq('id', p.id).eq('status', 'open').is('charge_attempted_at', null).select('id');
        if (claim.error || !claim.data || !claim.data.length) continue;
        if (!p.stripe_payment_method_id) {
          try { await sendPledgeReminder(p, camp); await db.from('kim_pledges').update({ status: 'reminded' }).eq('id', p.id); reminded++; } catch (e) { console.error('reminder failed', e && e.message); }
          continue;
        }
        let pi;
        try {
          const meta = { full_name: p.full_name, email: p.email, phone: p.phone, frequency: 'one-time', tier: '', campaign_id: camp.id, campaign_slug: camp.slug, campaign_item: p.campaign_item || '', gift_cents: String(p.amount_cents), pledge_id: p.id };
          pi = await stripe.paymentIntents.create({ amount: p.amount_cents, currency: 'usd', customer: p.stripe_customer_id, payment_method: p.stripe_payment_method_id, off_session: true, confirm: true, metadata: meta, description: 'Pledge to ' + camp.title }, { idempotencyKey: 'kim_pledge_' + p.id });
          if (!['succeeded', 'processing'].includes(pi.status)) throw new Error('Payment status: ' + pi.status);
        } catch (e) {
          await db.from('kim_pledges').update({ status: 'failed', charge_error: String((e && e.message) || 'Charge failed').slice(0, 300) }).eq('id', p.id);
          try { await sendPledgeFailed(p, camp); } catch (e2) { console.error('failure email failed', e2 && e2.message); }
          failed++; continue;
        }
        charged++;
        try {
          await db.from('kim_pledges').update({ status: 'fulfilled', stripe_payment_intent: pi.id, fulfilled_at: new Date().toISOString() }).eq('id', p.id);
          const ins = await db.from('kim_givers').insert({ full_name: p.full_name, email: p.email, phone: p.phone, amount: p.amount_cents / 100, frequency: 'one-time', tier: null, campaign_id: camp.id, campaign_item: p.campaign_item || null, stripe_payment_intent: pi.id, status: 'completed', receipt_sent: true, created_at: new Date().toISOString() });
          if (ins && ins.error) throw ins.error;
          await sendReceipt({ full_name: p.full_name, email: p.email, amount: p.amount_cents / 100, frequency: 'one-time' }, camp.title);
        } catch (e) { console.error('pledge bookkeeping failed for ' + p.id, e && e.message); }
      }
      return res.status(200).json({ ok: true, charged, failed, reminded, headsUp, early });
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
      if (action === 'admin_leads' && req.method === 'GET') {
        const rows = await fetchAll(() => db.from('kim_leads').select('id,full_name,email,phone,amount_cents,campaign_item,kind,created_at,updated_at,converted_at,contacted_at').eq('campaign_id', String(q.id)).order('updated_at', { ascending: false }));
        return res.status(200).json({ leads: rows });
      }
      if (action === 'admin_lead_contacted' && req.method === 'POST') {
        const { error } = await db.from('kim_leads').update({ contacted_at: b.contacted ? new Date().toISOString() : null }).eq('id', String(b.id));
        if (error) throw error;
        return res.status(200).json({ ok: true });
      }
      if (action === 'admin_pledges' && req.method === 'GET') {
        const rows = await fetchAll(() => db.from('kim_pledges').select('id,created_at,full_name,email,phone,amount_cents,due_on,campaign_item,note,status,stripe_payment_method_id,stripe_payment_intent,charge_error').eq('campaign_id', String(q.id)).neq('status', 'pending').order('due_on', { ascending: true }));
        return res.status(200).json({ pledges: rows.map(r => ({ ...r, auto: !!r.stripe_payment_method_id, charged: !!r.stripe_payment_intent, stripe_payment_method_id: undefined, stripe_payment_intent: undefined })) });
      }
      if (action === 'admin_pledge_status' && req.method === 'POST') {
        if (!['open', 'fulfilled', 'cancelled'].includes(b.status)) return res.status(400).json({ error: 'Bad status.' });
        const { data: cur } = await db.from('kim_pledges').select('status,stripe_payment_intent').eq('id', String(b.id)).maybeSingle();
        if (!cur) return res.status(404).json({ error: 'Pledge not found.' });
        if (cur.stripe_payment_intent) return res.status(400).json({ error: 'This pledge was already charged.' });
        const patch = { status: b.status, fulfilled_at: b.status === 'fulfilled' ? new Date().toISOString() : null };
        if (b.status === 'open') { patch.charge_attempted_at = null; patch.charge_error = null; }
        const { error } = await db.from('kim_pledges').update(patch).eq('id', String(b.id));
        if (error) throw error;
        return res.status(200).json({ ok: true });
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
