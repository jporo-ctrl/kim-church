// api/visit.js: KIM Church first-time visitor card. The page is kim.church/visit (the QR code opens it).
//   POST ?action=submit       a visitor sends the card: saved, welcome email to them, notice email to the pastor
//   GET  ?action=info         the address and service time the page shows
//   GET  ?action=admin_list   (admin password) the visitors, newest first
//   POST ?action=admin_update (admin password) mark a visitor contacted or not
const crypto = require('crypto');
const { createClient } = require('@supabase/supabase-js');
const { Resend } = require('resend');

// ---- The few things you may want to change. ----
const SERVICE_TIMES = ['Sundays, 10:00 AM to 12:00 PM', 'Thursdays, 9:00 PM to 9:30 PM, on WhatsApp'];   // One line per service. Use [] to hide the times.
const WHATSAPP = 'https://chat.whatsapp.com/GrnuXvWuFhQ9LZ7qBsGtuq';   // Thursday online meeting. Use '' to hide the button.
const ADDRESS = ['1903 Central Dr, #202', 'Bedford, TX 76021'];
const PHONE = '682-445-7272';
const FROM = 'KIM Church (Kingdom Insights Ministries) <people@kim.church>';
const NOTIFY_TO = process.env.VISIT_NOTIFY_TO || 'jporo@kim.church';
// ------------------------------------------------

const TABLE = 'kim_visitors';
const SITE = 'https://kim.church';
const HEARD = [
  'A friend or family member invited me',
  'I live or work nearby',
  'A flyer, sign or card',
  'Facebook, Instagram or TikTok',
  'An online search',
  'Something else',
];

function esc(v) {
  return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}
function clip(v, n) { return String(v == null ? '' : v).trim().slice(0, n); }
function body(req) {
  try { return typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {}); } catch (e) { return {}; }
}
function ip(req) { return String((req.headers && req.headers['x-forwarded-for']) || '').split(',')[0].trim().slice(0, 64); }
function firstName(n) { return String(n || '').trim().split(/\s+/)[0] || 'friend'; }
function cleanSrc(v) { return String(v == null ? '' : v).toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 30) || 'direct'; }
function db() { return createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY); }
function isAdmin(req) {
  const p = process.env.ADMIN_PASSWORD;
  const h = String((req.headers && req.headers['x-admin-password']) || '');
  if (!p || !h) return false;
  const a = Buffer.from(h), b = Buffer.from(p);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function send(to, subject, html) {
  try {
    const resend = new Resend(process.env.RESEND_API_KEY);
    const r = await resend.emails.send({ from: FROM, to: to, subject: subject, html: html });
    if (r && r.error) { console.warn('visit email error:', r.error.message || r.error); return false; }
    return true;
  } catch (e) { console.warn('visit email failed:', e.message); return false; }
}

const P = 'style="font-size:16px;line-height:1.8;color:#4a4540;margin:0 0 14px;"';
function shell(inner) {
  return '<div style="font-family:Georgia,serif;max-width:560px;margin:0 auto;color:#1A1613;background:#ffffff;">' +
    '<div style="background:#0D0D0D;padding:22px 24px;text-align:center;border-bottom:3px solid #C8922A;"><img src="' + SITE + '/kim-logo.png" alt="KIM Church" style="height:56px;"></div>' +
    '<div style="padding:32px 24px;">' + inner +
    '<p style="font-size:14px;color:#6B6560;margin-top:28px;line-height:1.7;">KIM Church (Kingdom Insights Ministries)<br>' + esc(ADDRESS.join(', ')) + '<br>' + esc(PHONE) + '<br>kim.church</p></div></div>';
}

function welcomeEmail(row) {
  return shell(
    '<h1 style="font-size:26px;margin:0 0 16px;">Welcome, ' + esc(firstName(row.full_name)) + '.</h1>' +
    '<p ' + P + '>Thank you for visiting KIM Church. We are so glad you came, and we would love to get to know you.</p>' +
    '<p ' + P + '><strong>Where we meet</strong><br>' + ADDRESS.map(esc).join('<br>') + '</p>' +
    (SERVICE_TIMES.length ? '<p ' + P + '><strong>When we gather</strong><br>' + SERVICE_TIMES.map(esc).join('<br>') + '</p>' : '') +
    (WHATSAPP ? '<p ' + P + '>To join the Thursday meeting on WhatsApp, <a href="' + esc(WHATSAPP) + '">tap here to join the group</a>.</p>' : '') +
    '<p ' + P + '>If you have a question, or something you would like us to pray about with you, just reply to this email or call us at ' + esc(PHONE) + '.</p>' +
    '<p ' + P + '>We hope to see you again soon.</p>' +
    '<p ' + P + '>The KIM Church family</p>'
  );
}

function noticeEmail(row) {
  const cell = 'style="padding:6px 12px 6px 0;color:#666;vertical-align:top;"';
  return '<div style="font-family:Arial,sans-serif;max-width:560px;color:#1A1613;">' +
    '<h2 style="margin:0 0 12px;">New first-time visitor</h2>' +
    '<table style="border-collapse:collapse;font-size:15px;">' +
    '<tr><td ' + cell + '>Name</td><td><strong>' + esc(row.full_name) + '</strong></td></tr>' +
    '<tr><td ' + cell + '>Email</td><td><a href="mailto:' + esc(row.email) + '">' + esc(row.email) + '</a></td></tr>' +
    '<tr><td ' + cell + '>Phone</td><td>' + (row.phone ? esc(row.phone) : '(not given)') + '</td></tr>' +
    '<tr><td ' + cell + '>Heard about us</td><td>' + (row.heard_from ? esc(row.heard_from) : '(not answered)') + '</td></tr>' +
    '<tr><td ' + cell + '>Came from</td><td>' + esc(row.src) + '</td></tr>' +
    '</table>' +
    (row.prayer_request ? '<p style="margin:18px 0 4px;color:#666;">Prayer request</p><blockquote style="margin:0;padding:10px 14px;border-left:3px solid #C8922A;background:#FBF4E8;white-space:pre-wrap;">' + esc(row.prayer_request) + '</blockquote>' : '') +
    '<p style="margin-top:20px;"><a href="' + SITE + '/visit-admin">See all visitors</a></p></div>';
}

function validate(b) {
  if (!clip(b.full_name, 120)) return 'Please tell us your name.';
  if (!/^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/.test(clip(b.email, 254))) return 'Please enter a valid email address, so we can send you a welcome note.';
  const phone = clip(b.phone, 40);
  if (phone && phone.replace(/\D/g, '').length < 10) return 'Please enter a phone number with area code, or leave it blank.';
  return null;
}

async function submit(req, res) {
  const b = body(req);
  if (clip(b.website, 200)) return res.status(200).json({ ok: true }); // honeypot: bots fill this in
  const err = validate(b);
  if (err) return res.status(400).json({ error: err });
  const name = clip(b.full_name, 120);
  const email = clip(b.email, 254).toLowerCase();
  const who = ip(req);
  const sb = db();
  try {
    const since = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    // The same person sending the card twice in a row: say thanks, but do not save or email again.
    const dup = await sb.from(TABLE).select('id').eq('email', email).gte('created_at', since).limit(1);
    if (dup.error) throw dup.error;
    if (dup.data && dup.data.length) return res.status(200).json({ ok: true, first_name: firstName(name) });
    // Keeps the welcome email from being used to send mail to strangers in bulk.
    if (who) {
      const byIp = await sb.from(TABLE).select('id', { count: 'exact', head: true }).eq('ip', who).gte('created_at', since);
      if (byIp.error) throw byIp.error;
      if ((byIp.count || 0) >= 5) return res.status(429).json({ error: 'Too many cards were sent from this connection. Please try again in a little while.' });
    }
    const all = await sb.from(TABLE).select('id', { count: 'exact', head: true }).gte('created_at', since);
    if (all.error) throw all.error;
    if ((all.count || 0) >= 40) return res.status(429).json({ error: 'We are getting a lot of cards right now. Please try again in a few minutes.' });

    const heard = clip(b.heard_from, 80);
    const row = {
      id: crypto.randomUUID(),
      full_name: name, email: email, phone: clip(b.phone, 40) || null,
      heard_from: HEARD.indexOf(heard) >= 0 ? heard : null,
      prayer_request: clip(b.prayer_request, 1500) || null,
      src: cleanSrc(b.src), ip: who || null, user_agent: clip(req.headers && req.headers['user-agent'], 300) || null,
    };
    const ins = await sb.from(TABLE).insert(row);
    if (ins.error) throw ins.error;

    const results = await Promise.all([
      send(email, 'Welcome to KIM Church', welcomeEmail(row)),
      send(NOTIFY_TO, 'New first-time visitor: ' + row.full_name + ' (' + row.src + ')', noticeEmail(row)),
    ]);
    if (results[0]) { try { await sb.from(TABLE).update({ welcome_email_sent_at: new Date().toISOString() }).eq('id', row.id); } catch (e) { /* the visitor is saved either way */ } }
    return res.status(200).json({ ok: true, first_name: firstName(name) });
  } catch (e) {
    console.error('visit submit error:', e && e.message);
    return res.status(500).json({ error: 'Something went wrong sending your card. Please try again in a moment, or call us at ' + PHONE + '.' });
  }
}

function info(req, res) {
  res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=300');
  return res.status(200).json({ service_times: SERVICE_TIMES, whatsapp: WHATSAPP, address: ADDRESS, phone: PHONE, heard: HEARD });
}

async function adminList(req, res) {
  const sb = db();
  const r = await sb.from(TABLE)
    .select('id, created_at, full_name, email, phone, heard_from, prayer_request, src, contacted_at, welcome_email_sent_at')
    .order('created_at', { ascending: false }).limit(500);
  if (r.error) throw r.error;
  return res.status(200).json({ visitors: r.data || [] });
}

async function adminUpdate(req, res) {
  const b = body(req);
  const id = clip(b.id, 60);
  if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(400).json({ error: 'Bad id.' });
  const sb = db();
  const r = await sb.from(TABLE).update({ contacted_at: b.contacted ? new Date().toISOString() : null }).eq('id', id);
  if (r.error) throw r.error;
  return res.status(200).json({ ok: true });
}

module.exports = async function handler(req, res) {
  const action = String((req.query && req.query.action) || '');
  try {
    if (action === 'submit' && req.method === 'POST') { res.setHeader('Cache-Control', 'no-store'); return await submit(req, res); }
    if (action === 'info' && req.method === 'GET') return info(req, res);
    if (action.indexOf('admin_') === 0) {
      res.setHeader('Cache-Control', 'no-store');
      if (!isAdmin(req)) { await new Promise(function (r) { setTimeout(r, process.env.VISIT_TEST ? 0 : 800); }); return res.status(401).json({ error: 'Unauthorized' }); }
      if (action === 'admin_list' && req.method === 'GET') return await adminList(req, res);
      if (action === 'admin_update' && req.method === 'POST') return await adminUpdate(req, res);
    }
    return res.status(404).json({ error: 'Not found' });
  } catch (e) {
    console.error('visit error:', e && e.message);
    return res.status(500).json({ error: 'Something went wrong.' });
  }
};
