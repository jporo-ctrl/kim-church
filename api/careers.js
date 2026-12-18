// api/careers.js: KIM Church volunteer applications.
// Public:  POST ?action=apply            saves an application and emails the applicant and the church
//          GET  ?action=training_info    child safety training questions (no answers) for a token
//          GET  ?action=scp_login&t=...  one-time sign-in link to set a SermonCraft Pro password (from the invite email)
//          POST ?action=training_submit  grades the training quiz on the server
// Admin (header x-admin-password, same password as the other KIM admin pages):
//          GET  ?action=admin_list
//          GET  ?action=admin_resume&id=...   short-lived link to the uploaded resume
//          POST ?action=admin_update          approve, decline or reopen, and save notes
//          POST ?action=admin_resend_training
//          POST ?action=admin_resend_approval
// No Social Security numbers or birth dates are collected here. The screening company collects those itself.
const crypto = require('crypto');
const { createClient } = require('@supabase/supabase-js');
const { Resend } = require('resend');
const CFG = require('../careers-config.js');

const TABLE = 'kim_volunteer_applications';
const SITE = 'https://kim.church';
const FROM = 'KIM Church (Kingdom Insights Ministries) <serve@kim.church>';
const NOTIFY_TO = process.env.CAREERS_NOTIFY_TO || 'serve@kim.church';
const BUCKET = 'kim-resumes';
const RESUME_MAX = 3 * 1024 * 1024;
const LINKEDIN_RE = /^https?:\/\/([\w-]+\.)?linkedin\.com\/\S+$/i;

// Checks the resume upload (PDF or Word, up to 3 MB, real file signature) or a LinkedIn link. At least one is required.
function resumeCheck(b) {
  const li = clip(b.linkedin_url, 300);
  const hasFile = typeof b.resume_data === 'string' && b.resume_data.length > 0;
  if (li && !LINKEDIN_RE.test(li)) return { err: 'Please paste your full LinkedIn profile link.' };
  if (!hasFile && !li) return { err: 'Please upload your resume or add your LinkedIn profile link.' };
  if (!hasFile) return { li: li };
  const name = clip(b.resume_name, 160);
  const m = /\.(pdf|docx|doc)$/i.exec(name);
  if (!m) return { err: 'Your resume must be a PDF or a Word file.' };
  if (b.resume_data.length > Math.ceil(RESUME_MAX * 4 / 3) + 8) return { err: 'Your resume is larger than 3 MB. Please upload a smaller file, or use your LinkedIn link.' };
  const buf = Buffer.from(b.resume_data, 'base64');
  if (!buf.length || buf.length > RESUME_MAX) return { err: 'Your resume is larger than 3 MB. Please upload a smaller file, or use your LinkedIn link.' };
  const ext = m[1].toLowerCase();
  const isPdf = buf.slice(0, 4).toString('latin1') === '%PDF';
  const isDocx = buf[0] === 0x50 && buf[1] === 0x4b;
  const isDoc = buf[0] === 0xd0 && buf[1] === 0xcf && buf[2] === 0x11 && buf[3] === 0xe0;
  if ((ext === 'pdf' && !isPdf) || (ext === 'docx' && !isDocx) || (ext === 'doc' && !isDoc)) return { err: 'That file does not look like a real ' + ext.toUpperCase() + ' file. Please upload your resume as a PDF or Word file.' };
  const type = ext === 'pdf' ? 'application/pdf' : (ext === 'docx' ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' : 'application/msword');
  return { buf: buf, ext: ext, type: type, name: name.replace(/[^\w .()\-]/g, '_'), li: li };
}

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
function roleOf(id) { return CFG.roles.filter(function (r) { return r.id === id; })[0] || null; }
function firstName(n) { return String(n || '').trim().split(/\s+/)[0] || 'friend'; }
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
    if (r && r.error) { console.warn('careers email error:', r.error.message || r.error); return false; }
    return true;
  } catch (e) { console.warn('careers email failed:', e.message); return false; }
}

function shell(inner) {
  return '<div style="font-family:Georgia,serif;max-width:560px;margin:0 auto;color:#1A1613;background:#ffffff;">' +
    '<div style="background:#0D0D0D;padding:22px 24px;text-align:center;border-bottom:3px solid #C8922A;"><img src="' + SITE + '/kim-logo.png" alt="KIM Church" style="height:56px;"></div>' +
    '<div style="padding:32px 24px;">' + inner +
    '<p style="font-size:14px;color:#6B6560;margin-top:28px;line-height:1.7;">KIM Church (Kingdom Insights Ministries)<br>kim.church</p></div></div>';
}
const P = 'style="font-size:16px;line-height:1.8;color:#6B6560;margin:0 0 14px;"';
const H = 'style="font-size:28px;font-weight:600;line-height:1.2;margin:0 0 16px;color:#1A1613;"';
function btn(href, label) {
  return '<p style="margin:22px 0;"><a href="' + esc(href) + '" style="display:inline-block;background:#C8922A;color:#0D0D0D;padding:14px 28px;text-decoration:none;font-weight:600;font-size:14px;letter-spacing:0.05em;">' + esc(label) + '</a></p>';
}

function trainingUrl(token) { return SITE + '/careers-training?t=' + encodeURIComponent(token); }

function receivedEmail(row, role) {
  const training = role && role.requiresTraining
    ? '<p ' + P + '><strong style="color:#1A1613;">One more step for children\'s ministry:</strong> before you can serve, you must complete our Child Safety Training. It takes about 20 minutes and covers how to protect children, how to spot warning signs, and how to report.</p>' + btn(trainingUrl(row.token), 'Start Child Safety Training')
    : '';
  return shell(
    '<h1 ' + H + '>We received your application, ' + esc(firstName(row.full_name)) + '.</h1>' +
    '<p ' + P + '>Thank you for offering to serve as <strong style="color:#1A1613;">' + esc(row.role_title) + '</strong>. Our leadership will pray over your application and review it.</p>' +
    '<p ' + P + '>What happens next: we review your application, and if you are approved we send you an email with your next steps. Those steps include a background check and creating your account in SermonCraft Pro, which is our church management system.</p>' +
    training
  );
}

const LOGIN_DAYS = 14;
function loginUrl(token) { return SITE + '/api/careers?action=scp_login&t=' + encodeURIComponent(token); }

function scpInviteEmail(row, churchName, token, hadAccount) {
  const app = CFG.scpAppUrl || 'https://app.sermoncraftpro.com';
  const intro = '<p ' + P + '>You have been added to the <strong style="color:#1A1613;">' + esc(churchName) + '</strong> team as <strong style="color:#1A1613;">' + esc(row.role_title) + '</strong>. SermonCraft Pro is our church management system. This is where you will find your volunteer profile, your schedule and your records.</p>';
  if (hadAccount) {
    return shell(
      '<h1 ' + H + '>You are on the ' + esc(churchName) + ' team, ' + esc(firstName(row.full_name)) + '.</h1>' + intro +
      '<p ' + P + '>You already have a SermonCraft Pro account with this email address, so we connected it to the team. Just sign in as usual.</p>' +
      btn(app, 'Sign in to SermonCraft Pro')
    );
  }
  return shell(
    '<h1 ' + H + '>Your SermonCraft Pro account is ready, ' + esc(firstName(row.full_name)) + '.</h1>' + intro +
    '<p ' + P + '>We already created your account using this email address (<strong style="color:#1A1613;">' + esc(row.email) + '</strong>). Use the button below to choose your own password and sign in for the first time. The link works for ' + LOGIN_DAYS + ' days. After that you can change your password at any time in your account settings.</p>' +
    btn(loginUrl(token), 'Set my password and sign in') +
    '<p ' + P + '>If the button does not work, copy this link into your browser:<br><span style="word-break:break-all;">' + esc(loginUrl(token)) + '</span></p>'
  );
}

// Adds the volunteer to the KIM team in SermonCraft Pro (same database), creates their SermonCraft Pro account if they have none,
// and emails a one-time "set your password" link. No password is ever emailed. Safe to run again.
async function scpHandoff(sb, row) {
  try {
    const emails = CFG.scpOwnerEmails || [];
    let owner = null, church = null;
    for (let i = 0; i < emails.length && !church; i++) {
      const o = await sb.from('users').select('id, full_name, church_id').ilike('email', emails[i]).limit(1);
      const u = o.data && o.data[0];
      if (!u || !u.church_id) continue;
      const c = await sb.from('churches').select('id, name').eq('id', u.church_id).limit(1);
      const ch = c.data && c.data[0];
      if (ch && /kingdom insights|\bkim\b/i.test(ch.name || '')) { owner = u; church = ch; }
    }
    if (!owner || !church) return { status: 'not_configured', note: 'The KIM Church account in SermonCraft Pro was not found. Nothing was created.' };

    const want = String(row.email || '').toLowerCase();
    const like = want.replace(/[%_\\]/g, '\\$&');
    const ex = await sb.from('team_members').select('id, invite_token, auth_user_id, email').eq('user_id', owner.id).ilike('email', like).limit(5);
    let member = ((ex.data || []).filter(function (m) { return String(m.email || '').toLowerCase() === want; }))[0] || null;
    if (!member) {
      const ins = await sb.from('team_members').insert({ user_id: owner.id, name: row.full_name, email: row.email, phone: row.phone || '', role: row.role_title, invite_type: 'volunteer' }).select('id, invite_token').single();
      if (ins.error || !ins.data || !ins.data.invite_token) throw new Error((ins.error && ins.error.message) || 'no invite token');
      member = ins.data;
    }

    // the SermonCraft Pro account
    let authId = member.auth_user_id || null, createdHere = false;
    if (!authId) {
      const uq = await sb.from('users').select('id, email').ilike('email', like).limit(5);
      const found = ((uq.data || []).filter(function (u) { return String(u.email || '').toLowerCase() === want; }))[0];
      if (found) authId = found.id;
    }
    if (!authId) {
      const cu = await sb.auth.admin.createUser({ email: row.email, password: crypto.randomBytes(24).toString('base64url'), email_confirm: true, user_metadata: { full_name: row.full_name } });
      if (cu.error || !cu.data || !cu.data.user) {
        // a login exists but has no profile yet: find its id through a one-time link request
        const gl = await sb.auth.admin.generateLink({ type: 'recovery', email: row.email });
        if (gl.error || !gl.data || !gl.data.user) throw new Error((cu.error && cu.error.message) || 'could not create the account');
        authId = gl.data.user.id;
      } else { authId = cu.data.user.id; createdHere = true; }
      const prof = await sb.from('users').select('id, is_volunteer, full_name').eq('id', authId).maybeSingle();
      if (prof.data && createdHere && prof.data.is_volunteer !== true) {
        // SermonCraft Pro creates a profile by itself when a login is created. Mark it as a volunteer profile (only for logins we just created).
        const pu = await sb.from('users').update({ is_volunteer: true, full_name: prof.data.full_name || row.full_name }).eq('id', authId);
        if (pu.error) throw pu.error;
      }
      if (!prof.data) {
        const pi = await sb.from('users').insert({ id: authId, email: row.email, full_name: row.full_name, is_volunteer: true, plan: 'free', created_at: new Date().toISOString() });
        if (pi.error) throw pi.error;
      }
    }
    await sb.from('team_members').update({ auth_user_id: authId, status: 'active' }).eq('id', member.id);
    // Someone who has signed in before just signs in. Anyone who never has gets the one-time password-setup link.
    const gu = await sb.auth.admin.getUserById(authId);
    if (!gu.data || !gu.data.user) throw new Error('login not found');
    const hadAccount = !!gu.data.user.last_sign_in_at;

    const ok = await send(row.email, hadAccount ? 'You are on the ' + church.name + ' team' : 'Your SermonCraft Pro account is ready', scpInviteEmail(row, church.name, member.invite_token, hadAccount));
    if (!ok) {
      await sb.from(TABLE).update({ scp_invite_status: 'failed', scp_member_id: String(member.id) }).eq('id', row.id);
      return { status: 'failed', note: 'The account was created but the email could not be sent. Use Resend SermonCraft Pro invite.' };
    }
    await sb.from(TABLE).update({ scp_invite_status: hadAccount ? 'linked' : 'invited', scp_invite_sent_at: new Date().toISOString(), scp_member_id: String(member.id) }).eq('id', row.id);
    return { status: hadAccount ? 'linked' : 'invited', note: hadAccount ? 'Connected to their existing SermonCraft Pro account.' : 'Account created and the email was sent.' };
  } catch (e) {
    console.error('scp handoff error:', e && e.message);
    try { await sb.from(TABLE).update({ scp_invite_status: 'failed' }).eq('id', row.id); } catch (x) { /* ignore */ }
    return { status: 'failed', note: 'Could not create the SermonCraft Pro account. Use Resend SermonCraft Pro invite.' };
  }
}

function pageHtml(title, text, href, label) {
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + esc(title) + '</title></head>' +
    '<body style="margin:0;font-family:Georgia,serif;background:#0D0D0D;color:#F5EDD8;"><div style="max-width:520px;margin:0 auto;padding:64px 24px;text-align:left;">' +
    '<h1 style="font-size:28px;font-weight:600;margin:0 0 16px;">' + esc(title) + '</h1><p style="font-size:17px;line-height:1.8;color:#cfc6b0;">' + esc(text) + '</p>' +
    (href ? '<p style="margin:24px 0;"><a href="' + esc(href) + '" style="display:inline-block;background:#C8922A;color:#0D0D0D;padding:14px 28px;text-decoration:none;font-weight:600;">' + esc(label) + '</a></p>' : '') +
    '</div></body></html>';
}

// Public link from the email. Valid for 14 days and until the person has signed in once. Each click makes a fresh one-time sign-in link.
async function scpLogin(req, res) {
  const app = CFG.scpAppUrl || 'https://app.sermoncraftpro.com';
  const page = function (code, title, text, href, label) { res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.setHeader('Cache-Control', 'no-store'); return res.status(code).send(pageHtml(title, text, href, label)); };
  const t = clip(req.query && req.query.t, 120);
  if (!/^[\w-]{8,120}$/.test(t)) return page(404, 'This link is not valid', 'Please use the link in your email, or write to serve@kim.church and we will send a new one.');
  const sb = db();
  try {
    const m = await sb.from('team_members').select('id, auth_user_id, email').eq('invite_token', t).limit(1);
    const member = m.data && m.data[0];
    if (!member || !member.auth_user_id) return page(404, 'This link is not valid', 'Please use the link in your email, or write to serve@kim.church and we will send a new one.');
    const a = await sb.from(TABLE).select('scp_invite_sent_at').eq('scp_member_id', String(member.id)).limit(1);
    const sent = a.data && a.data[0] && a.data[0].scp_invite_sent_at;
    if (!sent || Date.now() - new Date(sent).getTime() > LOGIN_DAYS * 86400000) return page(410, 'This link has expired', 'For your safety, this link only works for ' + LOGIN_DAYS + ' days. Write to serve@kim.church and we will send you a new one.');
    const u = await sb.auth.admin.getUserById(member.auth_user_id);
    const user = u.data && u.data.user;
    if (!user) return page(404, 'This link is not valid', 'Please write to serve@kim.church and we will help you.');
    if (user.last_sign_in_at) return page(200, 'You have already signed in', 'Your account is set up. Sign in to SermonCraft Pro with your email and password. If you forgot your password, use "Forgot password" on the sign-in page.', app, 'Open SermonCraft Pro');
    const gl = await sb.auth.admin.generateLink({ type: 'recovery', email: user.email, options: { redirectTo: app } });
    const link = gl.data && gl.data.properties && gl.data.properties.action_link;
    if (gl.error || !link) throw new Error((gl.error && gl.error.message) || 'no link');
    res.setHeader('Cache-Control', 'no-store'); res.setHeader('Location', link);
    return res.status(302).send('');
  } catch (e) {
    console.error('scp login error:', e && e.message);
    return page(500, 'Something went wrong', 'Please try again in a moment, or write to serve@kim.church.');
  }
}

function declinedEmail(row) {
  return shell(
    '<h1 ' + H + '>Thank you for applying, ' + esc(firstName(row.full_name)) + '.</h1>' +
    '<p ' + P + '>Thank you for offering to serve as <strong style="color:#1A1613;">' + esc(row.role_title) + '</strong> at KIM Church. Our leadership prayed over your application and reviewed it carefully.</p>' +
    '<p ' + P + '>We are not able to move forward with your application at this time. This is not a judgment of you or of your heart to serve. Our needs change as the church grows, and you are welcome to apply again in the future.</p>' +
    '<p ' + P + '>We would love to keep walking with you. Please join us on Sundays, and if you have any questions, reply to this email.</p>'
  );
}

function approvalEmail(row, role) {
  const steps = [
    '<strong style="color:#1A1613;">Watch your inbox for a second email about your SermonCraft Pro account.</strong> We create the account for you, using the email address you applied with. The email has a button to choose your own password and sign in. SermonCraft Pro is our church management system, so please complete this as soon as you can.',
    '<strong style="color:#1A1613;">Complete your background check.</strong> You will receive a separate secure email from our screening company with a link. Enter your personal information only on that website. Never send a Social Security number or date of birth to us by email, text or message.',
  ];
  if (role && role.requiresTraining) steps.push('<strong style="color:#1A1613;">Keep your Child Safety Training on file.</strong> You have completed it, and we will ask you to renew it from time to time.');
  steps.push('<strong style="color:#1A1613;">Watch for our welcome call or message</strong> about orientation, your first Sunday, and who you will serve alongside.');
  const list = '<ol style="padding-left:20px;margin:0 0 14px;">' + steps.map(function (s) { return '<li ' + P + '>' + s + '</li>'; }).join('') + '</ol>';
  return shell(
    '<h1 ' + H + '>Welcome to the team, ' + esc(firstName(row.full_name)) + '.</h1>' +
    '<p ' + P + '>Your application to serve as <strong style="color:#1A1613;">' + esc(row.role_title) + '</strong> has been approved. We are grateful that God has put this call on your heart.</p>' +
    '<p ' + P + '>Here are your next steps:</p>' + list +
    '<p ' + P + '>Every role is a volunteer role today. If you have any questions, reply to this email.</p>'
  );
}

function adminNoticeEmail(row, role) {
  const refs = (row.refs || []).map(function (r) { return esc(r.name) + ' (' + esc(r.relationship) + ')'; }).join(', ');
  return '<div style="font-family:sans-serif;max-width:520px;margin:0 auto;padding:24px;">' +
    '<h2 style="color:#C8922A;">New volunteer application</h2>' +
    '<table style="width:100%;font-size:14px;border-collapse:collapse;">' +
    '<tr><td style="padding:6px 0;color:#666;width:120px;">Name</td><td style="font-weight:600;">' + esc(row.full_name) + '</td></tr>' +
    '<tr><td style="padding:6px 0;color:#666;">Role</td><td>' + esc(row.role_title) + '</td></tr>' +
    '<tr><td style="padding:6px 0;color:#666;">Email</td><td>' + esc(row.email) + '</td></tr>' +
    '<tr><td style="padding:6px 0;color:#666;">Phone</td><td>' + esc(row.phone) + '</td></tr>' +
    '<tr><td style="padding:6px 0;color:#666;">Resume</td><td>' + (row.resume_name ? 'Uploaded (open it in KIM Careers Admin)' : 'None') + (row.linkedin_url ? '<br>LinkedIn: ' + esc(row.linkedin_url) : '') + '</td></tr>' +
    '<tr><td style="padding:6px 0;color:#666;">References</td><td>' + refs + '</td></tr>' +
    (role && role.requiresTraining ? '<tr><td style="padding:6px 0;color:#666;">Training</td><td>Required before approval</td></tr>' : '') +
    '</table><p style="margin-top:20px;"><a href="' + SITE + '/careers-admin">Review in KIM Careers Admin</a></p></div>';
}

function db() { return createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY); }

function validateApply(b) {
  const role = roleOf(clip(b.role_id, 60));
  if (!role) return 'Please choose a role.';
  if (!CFG.faith.ready) return 'Applications are not open yet. Please check back soon.';
  const name = clip(b.full_name, 120);
  if (name.split(/\s+/).length < 2) return 'Please enter your full legal name (first and last).';
  if (!/^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/.test(clip(b.email, 254))) return 'Please enter a valid email address.';
  if (clip(b.phone, 40).replace(/\D/g, '').length < 10) return 'Please enter a phone number with area code.';
  if (!clip(b.street, 160) || !clip(b.city, 80) || !clip(b.state, 40) || !clip(b.zip, 20)) return 'Please enter your full mailing address.';
  if (b.over18 !== true) return 'You must be 18 or older to apply.';
  if (clip(b.church_history, 1500).length < 10) return 'Please tell us about your church background.';
  if (clip(b.why_serve, 1500).length < 10) return 'Please tell us why you want to serve.';
  const refs = Array.isArray(b.refs) ? b.refs : [];
  if (refs.length < 2) return 'Please give two references.';
  for (let i = 0; i < 2; i++) {
    const r = refs[i] || {};
    if (!clip(r.name, 120) || !clip(r.relationship, 120) || clip(r.phone, 40).replace(/\D/g, '').length < 10) return 'Each reference needs a name, a relationship and a phone number.';
  }
  const rc = resumeCheck(b); if (rc.err) return rc.err;
  if (b.faith_affirmed !== true) return 'You must affirm the Statement of Faith to apply.';
  if (b.tithe_committed !== true) return 'You must confirm your commitment to tithe to apply.';
  if (b.bg_authorized !== true) return 'You must authorize the background check to apply.';
  if (clip(b.bg_signature, 120).toLowerCase() !== name.toLowerCase()) return 'Type your full legal name exactly as you entered it above to sign.';
  if (role.requiresTraining && b.child_safety_ack !== true) return 'You must agree to the child safety requirements to apply for this role.';
  return null;
}

async function apply(req, res) {
  const b = body(req);
  if (clip(b.website, 200)) return res.status(200).json({ ok: true }); // honeypot: bots fill this in
  const err = validateApply(b);
  if (err) return res.status(400).json({ error: err });
  const role = roleOf(clip(b.role_id, 60));
  const email = clip(b.email, 254).toLowerCase();
  const rc = resumeCheck(b);
  const token = crypto.randomBytes(24).toString('hex');
  const sb = db();
  try {
    const since = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    const dup = await sb.from(TABLE).select('id').eq('email', email).gte('created_at', since).limit(1);
    if (dup.error) throw dup.error;
    if (dup.data && dup.data.length) return res.status(429).json({ error: 'We already received an application from this email a moment ago.' });
    const now = new Date().toISOString();
    const row = {
      status: 'new', role_id: role.id, role_title: role.title,
      full_name: clip(b.full_name, 120), email: email, phone: clip(b.phone, 40),
      street: clip(b.street, 160), city: clip(b.city, 80), state: clip(b.state, 40), zip: clip(b.zip, 20),
      over18: true,
      church_history: clip(b.church_history, 1500), experience: clip(b.experience, 1500), why_serve: clip(b.why_serve, 1500),
      availability: clip(b.availability, 600), sample_link: clip(b.sample_link, 400),
      linkedin_url: rc.li || null, resume_name: rc.buf ? rc.name : null, resume_path: rc.buf ? token + '/resume.' + rc.ext : null,
      refs: (b.refs || []).slice(0, 2).map(function (r) { return { name: clip(r.name, 120), relationship: clip(r.relationship, 120), phone: clip(r.phone, 40), email: clip(r.email, 254) }; }),
      faith_affirmed: true, faith_version: CFG.version, tithe_committed: true,
      bg_authorized: true, bg_signature: clip(b.bg_signature, 120), bg_signed_at: now, bg_ip: ip(req), bg_user_agent: clip(req.headers && req.headers['user-agent'], 300),
      child_safety_ack: role.requiresTraining ? true : false,
      token: token,
    };
    if (rc.buf) {
      const up = await sb.storage.from(BUCKET).upload(row.resume_path, rc.buf, { contentType: rc.type, upsert: false });
      if (up.error) throw up.error;
    }
    const ins = await sb.from(TABLE).insert(row);
    if (ins.error) {
      if (rc.buf) { try { await sb.storage.from(BUCKET).remove([row.resume_path]); } catch (e) { /* leftover file is harmless */ } }
      throw ins.error;
    }
    await send(email, 'We received your volunteer application', receivedEmail(row, role));
    await send(NOTIFY_TO, 'New volunteer application: ' + row.full_name + ' (' + row.role_title + ')', adminNoticeEmail(row, role));
    return res.status(200).json({ ok: true, requiresTraining: !!role.requiresTraining, trainingUrl: role.requiresTraining ? trainingUrl(row.token) : null });
  } catch (e) {
    console.error('careers apply error:', e && e.message);
    return res.status(500).json({ error: 'Something went wrong saving your application. Please try again in a moment.' });
  }
}

async function byToken(sb, token) {
  const t = clip(token, 80);
  if (!/^[0-9a-f]{48}$/.test(t)) return null;
  const r = await sb.from(TABLE).select('*').eq('token', t).limit(1);
  if (r.error || !r.data || !r.data.length) return null;
  const row = r.data[0];
  const role = roleOf(row.role_id);
  return role && role.requiresTraining ? row : null;
}

async function trainingInfo(req, res) {
  const sb = db();
  const row = await byToken(sb, req.query && req.query.t);
  if (!row) return res.status(404).json({ error: 'This training link is not valid.' });
  return res.status(200).json({
    first_name: firstName(row.full_name), full_name: row.full_name, role_title: row.role_title,
    completed: !!row.training_completed_at, passMark: CFG.passMark,
    questions: CFG.training.map(function (q) { return { q: q.q, options: q.options }; }),
  });
}

async function trainingSubmit(req, res) {
  const b = body(req);
  const sb = db();
  const row = await byToken(sb, b.token);
  if (!row) return res.status(404).json({ error: 'This training link is not valid.' });
  const answers = Array.isArray(b.answers) ? b.answers : [];
  if (answers.length !== CFG.training.length) return res.status(400).json({ error: 'Please answer every question.' });
  let score = 0; const missed = [];
  CFG.training.forEach(function (q, i) {
    if (answers[i] === q.answer) score++; else missed.push({ index: i, why: q.why });
  });
  const need = Math.ceil(CFG.passMark * CFG.training.length);
  if (score < need) return res.status(200).json({ ok: true, passed: false, score: score, total: CFG.training.length, need: need, missed: missed });
  if (clip(b.signed_name, 120).toLowerCase() !== String(row.full_name).trim().toLowerCase()) return res.status(400).json({ error: 'Type your full name exactly as it appears on your application to sign.' });
  if (b.acknowledged !== true) return res.status(400).json({ error: 'Please check the box to confirm.' });
  if (!row.training_completed_at) {
    const up = await sb.from(TABLE).update({ training_completed_at: new Date().toISOString(), training_score: score, training_signature: clip(b.signed_name, 120) }).eq('id', row.id);
    if (up.error) { console.error('training save error:', up.error.message); return res.status(500).json({ error: 'Could not save your training. Please try again.' }); }
  }
  return res.status(200).json({ ok: true, passed: true, score: score, total: CFG.training.length, need: need, missed: missed });
}

async function adminList(req, res) {
  const r = await db().from(TABLE).select('*').order('created_at', { ascending: false }).limit(500);
  if (r.error) return res.status(500).json({ error: 'Could not load applications.' });
  return res.status(200).json({ applications: (r.data || []).map(function (a) { const c = Object.assign({}, a); delete c.token; c.has_resume = !!c.resume_path; delete c.resume_path; return c; }) });
}

async function adminResume(req, res) {
  const sb = db(); const row = await loadRow(sb, req.query && req.query.id);
  if (!row || !row.resume_path) return res.status(404).json({ error: 'No resume on file.' });
  const s = await sb.storage.from(BUCKET).createSignedUrl(row.resume_path, 120);
  if (s.error || !s.data) return res.status(500).json({ error: 'Could not open the resume.' });
  return res.status(200).json({ url: s.data.signedUrl || s.data.signedURL, name: row.resume_name });
}

async function loadRow(sb, id) {
  const r = await sb.from(TABLE).select('*').eq('id', clip(id, 64)).limit(1);
  return (r.data && r.data[0]) || null;
}

async function adminUpdate(req, res) {
  const b = body(req); const sb = db();
  const row = await loadRow(sb, b.id);
  if (!row) return res.status(404).json({ error: 'Application not found.' });
  const patch = {};
  if (typeof b.admin_notes === 'string') patch.admin_notes = clip(b.admin_notes, 4000);
  let sendApproval = false;
  let sendDecline = false;
  if (b.status) {
    if (['new', 'approved', 'declined'].indexOf(b.status) === -1) return res.status(400).json({ error: 'Unknown status.' });
    const role = roleOf(row.role_id);
    if (b.status === 'approved') {
      if (role && role.requiresTraining && !row.training_completed_at) return res.status(400).json({ error: 'This applicant has not completed Child Safety Training yet. Use Resend training link first.' });
      patch.status = 'approved'; patch.approved_at = row.approved_at || new Date().toISOString(); patch.reviewed_at = new Date().toISOString();
      sendApproval = !row.approval_email_sent_at;
    } else {
      patch.status = b.status; patch.reviewed_at = new Date().toISOString();
      if (b.status === 'declined') sendDecline = !row.declined_email_sent_at;
    }
  }
  const up = await sb.from(TABLE).update(patch).eq('id', row.id);
  if (up.error) return res.status(500).json({ error: 'Could not save.' });
  let emailSent = null;
  let scp = null;
  if (sendApproval) {
    emailSent = await send(row.email, 'Welcome to the team: your next steps', approvalEmail(row, roleOf(row.role_id)));
    if (emailSent) await sb.from(TABLE).update({ approval_email_sent_at: new Date().toISOString() }).eq('id', row.id);
  }
  if (b.status === 'approved' && row.scp_invite_status !== 'invited' && row.scp_invite_status !== 'linked') scp = await scpHandoff(sb, row);
  if (sendDecline) {
    emailSent = await send(row.email, 'An update on your volunteer application', declinedEmail(row));
    if (emailSent) await sb.from(TABLE).update({ declined_email_sent_at: new Date().toISOString() }).eq('id', row.id);
  }
  return res.status(200).json({ ok: true, emailSent: emailSent, scp: scp });
}

async function adminResendTraining(req, res) {
  const sb = db(); const row = await loadRow(sb, body(req).id);
  if (!row) return res.status(404).json({ error: 'Application not found.' });
  const role = roleOf(row.role_id);
  if (!role || !role.requiresTraining) return res.status(400).json({ error: 'This role does not require training.' });
  const ok = await send(row.email, 'Your Child Safety Training link', shell('<h1 ' + H + '>Your Child Safety Training</h1><p ' + P + '>Hello ' + esc(firstName(row.full_name)) + ', please complete the Child Safety Training for your application to serve as ' + esc(row.role_title) + '.</p>' + btn(trainingUrl(row.token), 'Start Child Safety Training')));
  return res.status(ok ? 200 : 502).json(ok ? { ok: true } : { error: 'The email could not be sent.' });
}

async function adminResendApproval(req, res) {
  const sb = db(); const row = await loadRow(sb, body(req).id);
  if (!row) return res.status(404).json({ error: 'Application not found.' });
  if (row.status !== 'approved') return res.status(400).json({ error: 'Approve the application first.' });
  const ok = await send(row.email, 'Welcome to the team: your next steps', approvalEmail(row, roleOf(row.role_id)));
  if (ok) await sb.from(TABLE).update({ approval_email_sent_at: new Date().toISOString() }).eq('id', row.id);
  return res.status(ok ? 200 : 502).json(ok ? { ok: true } : { error: 'The email could not be sent.' });
}

async function adminResendScp(req, res) {
  const sb = db(); const row = await loadRow(sb, body(req).id);
  if (!row) return res.status(404).json({ error: 'Application not found.' });
  if (row.status !== 'approved') return res.status(400).json({ error: 'Approve the application first.' });
  const r = await scpHandoff(sb, row);
  return res.status(r.status === 'invited' || r.status === 'linked' ? 200 : 502).json(r.status === 'invited' || r.status === 'linked' ? { ok: true, scp: r } : { error: r.note });
}

module.exports = async function handler(req, res) {
  const action = String((req.query && req.query.action) || '');
  const isPost = req.method === 'POST';
  try {
    if (action === 'apply' && isPost) return await apply(req, res);
    if (action === 'scp_login' && req.method === 'GET') return await scpLogin(req, res);
    if (action === 'training_info' && req.method === 'GET') return await trainingInfo(req, res);
    if (action === 'training_submit' && isPost) return await trainingSubmit(req, res);
    if (action.indexOf('admin_') === 0) {
      if (!isAdmin(req)) { await new Promise(function (r) { setTimeout(r, process.env.CAREERS_TEST ? 0 : 800); }); return res.status(401).json({ error: 'Unauthorized' }); }
      if (action === 'admin_list' && req.method === 'GET') return await adminList(req, res);
      if (action === 'admin_resume' && req.method === 'GET') return await adminResume(req, res);
      if (action === 'admin_update' && isPost) return await adminUpdate(req, res);
      if (action === 'admin_resend_training' && isPost) return await adminResendTraining(req, res);
      if (action === 'admin_resend_approval' && isPost) return await adminResendApproval(req, res);
      if (action === 'admin_resend_scp' && isPost) return await adminResendScp(req, res);
    }
    return res.status(404).json({ error: 'Not found' });
  } catch (e) {
    console.error('careers error:', e && e.message);
    return res.status(500).json({ error: 'Something went wrong.' });
  }
};
