const { createClient } = require('@supabase/supabase-js');
const twilio = require('twilio');
const { Resend } = require('resend');

const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || ('unset-' + Math.random());

async function sendStatements(supabase, year, testTo) {
  const resend = new Resend(process.env.RESEND_API_KEY);
  const start = `${year}-01-01T06:00:00Z`, end = `${year + 1}-01-01T06:00:00Z`;
  const { data: gifts, error } = await supabase.from('kim_givers').select('full_name,email,amount,method,created_at')
    .eq('status', 'completed').gte('created_at', start).lt('created_at', end).order('created_at');
  if (error) throw error;
  const byDonor = {};
  for (const g of gifts) { const e = (g.email || '').trim().toLowerCase(); if (!e) continue; (byDonor[e] = byDonor[e] || { name: g.full_name, gifts: [] }).gifts.push(g); }
  const { data: sentRows } = await supabase.from('kim_statements_sent').select('email').eq('year', year);
  const already = new Set((sentRows || []).map(r => r.email));
  const ein = process.env.KIM_EIN ? `EIN: ${process.env.KIM_EIN}<br>` : '';
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const label = { stripe: 'Online', zelle: 'Zelle', cashapp: 'Cash App', cash: 'Cash', check: 'Check', other: 'Other' };
  const cell = 'padding:6px 0;border-bottom:1px solid #eee';
  const donors = Object.entries(byDonor);
  let sent = 0, skipped = 0, failed = 0;
  for (const [email, d] of (testTo ? donors.slice(0, 1) : donors)) {
    if (!testTo && already.has(email)) { skipped++; continue; }
    const total = d.gifts.reduce((s, g) => s + Number(g.amount || 0), 0);
    const first = esc((d.name || 'Friend').trim().split(' ')[0]);
    const rows = d.gifts.map(g => `<tr><td style="${cell}">${new Date(g.created_at).toLocaleDateString('en-US', { timeZone: 'America/Chicago' })}</td><td style="${cell}">${label[g.method] || 'Online'}</td><td style="${cell};text-align:right">$${Number(g.amount).toFixed(2)}</td></tr>`).join('');
    const html = `<div style="font-family:Georgia,serif;max-width:600px;margin:0 auto;color:#1A1613;background:#fff">
      <div style="padding:24px;text-align:center;border-bottom:3px solid #C8922A"><img src="https://kim.church/kim-logo-email.png" alt="Kingdom Insights Ministries" style="height:60px"></div>
      <div style="padding:28px 24px">
        <p style="font-size:11px;letter-spacing:.2em;text-transform:uppercase;color:#C8922A;margin:0 0 12px">${year} Giving Statement</p>
        <p style="font-size:15px;line-height:1.7">Dear ${first},</p>
        <p style="font-size:15px;line-height:1.7;color:#6B6560">Thank you for your faithful generosity to Kingdom Insights Ministries in ${year}. Below is a record of your contributions for your tax records.</p>
        <table style="width:100%;border-collapse:collapse;font-size:14px;margin:16px 0">
          <tr><th align="left" style="padding:6px 0;border-bottom:2px solid #C8922A">Date</th><th align="left" style="padding:6px 0;border-bottom:2px solid #C8922A">Method</th><th align="right" style="padding:6px 0;border-bottom:2px solid #C8922A">Amount</th></tr>
          ${rows}
          <tr><td colspan="2" style="padding:10px 0;font-weight:bold">Total ${year} contributions</td><td style="padding:10px 0;text-align:right;font-weight:bold">$${total.toFixed(2)}</td></tr>
        </table>
        <p style="font-size:13px;line-height:1.7;color:#6B6560">Kingdom Insights Ministries is a church. Contributions are tax-deductible to the extent allowed by law. No goods or services were provided in exchange for these contributions.</p>
        <p style="font-size:13px;line-height:1.7;color:#6B6560">Kingdom Insights Ministries<br>1418 W Pipeline Rd #145, Hurst, TX 76053<br>${ein}kim.church</p>
        <p style="font-size:13px;line-height:1.7;color:#6B6560">You can also view or print this statement anytime at <a href="https://kim.church/my-giving" style="color:#C8922A">kim.church/my-giving</a>.</p>
        <p style="font-size:14px;line-height:1.7">With gratitude,<br>Apostle Joshua Poro<br>Founding Pastor | Kingdom Insights Ministries</p>
      </div></div>`;
    try {
      const r = await resend.emails.send({ from: 'Kingdom Insights Ministries <give@kim.church>', to: testTo || email,
        subject: `${testTo ? '[TEST] ' : ''}Your ${year} giving statement from Kingdom Insights Ministries`, html });
      if (r && r.error) throw new Error(r.error.message);
      if (!testTo) await supabase.from('kim_statements_sent').insert({ year, email });
      sent++;
    } catch (e) { console.warn('statement failed', email, e.message); failed++; }
    await new Promise(ok => setTimeout(ok, 600));
  }
  return { donors: donors.length, sent, skipped, failed };
}

module.exports = async function handler(req, res) {
  if (req.query.action === 'statements-cron') {
    if (!process.env.CRON_SECRET || req.headers.authorization !== `Bearer ${process.env.CRON_SECRET}`) return res.status(401).json({ error: 'Unauthorized' });
    try { return res.status(200).json(await sendStatements(createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY), new Date().getFullYear() - 1, null)); }
    catch (e) { return res.status(500).json({ error: e.message }); }
  }
  if (req.headers['x-admin-password'] !== ADMIN_PASSWORD) return res.status(401).json({ error: 'Unauthorized' });
  const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);
  const action = req.query.action;

  // Get givers
  if (action === 'givers') {
    const { data, error } = await supabase.from('kim_givers').select('*').order('created_at', { ascending: false });
    if (error) return res.status(500).json({ error: error.message });
    return res.status(200).json({ givers: data });
  }

  // Year-end statements: test (one sample to give@kim.church) or send to all
  if (action === 'statements' && req.method === 'POST') {
    const year = parseInt((req.body || {}).year, 10);
    if (!(year >= 2020 && year <= 2100)) return res.status(400).json({ error: 'Enter a valid year' });
    try { return res.status(200).json(await sendStatements(supabase, year, (req.body || {}).test ? 'give@kim.church' : null)); }
    catch (e) { return res.status(500).json({ error: e.message }); }
  }

  // Record an offline gift (Zelle, Cash App, cash, check)
  if (action === 'record' && req.method === 'POST') {
    const { full_name, email, phone, amount, method, date } = req.body || {};
    const amt = parseFloat(amount);
    const methods = ['zelle', 'cashapp', 'cash', 'check', 'other'];
    if (!full_name || !email || !(amt > 0) || !methods.includes(method)) return res.status(400).json({ error: 'Name, email, amount and method are required' });
    const when = date ? new Date(date + 'T12:00:00-06:00') : new Date();
    if (isNaN(when)) return res.status(400).json({ error: 'Invalid date' });
    const { error } = await supabase.from('kim_givers').insert({
      full_name: String(full_name).trim(), email: String(email).trim().toLowerCase(), phone: phone ? String(phone).trim() : null,
      amount: amt, frequency: 'one-time', tier: 'Offline', method, status: 'completed', created_at: when.toISOString()
    });
    if (error) return res.status(500).json({ error: error.message });
    return res.status(200).json({ success: true });
  }

  // Message givers
  if (action === 'message' && req.method === 'POST') {
    const { type, body, subject } = req.body;
    const { data: givers, error } = await supabase.from('kim_givers').select('*').eq('status', 'completed');
    if (error) return res.status(500).json({ error: error.message });
    let sent = 0;
    if (type === 'sms') {
      const twilioClient = twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN);
      for (const g of givers.filter(g => g.phone)) {
        try {
          const clean = g.phone.replace(/\D/g, '');
          const to = clean.startsWith('1') ? '+' + clean : '+1' + clean;
          await twilioClient.messages.create({ body, from: process.env.TWILIO_PHONE_NUMBER, to });
          sent++;
        } catch (e) { console.warn('SMS failed:', e.message); }
      }
    } else {
      const resend = new Resend(process.env.RESEND_API_KEY);
      for (const g of givers.filter(g => g.email)) {
        try {
          await resend.emails.send({
            from: 'Kingdom Insights Ministries <info@kim.church>',
            to: g.email, subject,
            html: '<div style="font-family:Georgia,serif;max-width:560px;margin:0 auto;padding:40px 24px;color:#1A1613;"><p style="font-size:11px;letter-spacing:0.2em;text-transform:uppercase;color:#C8922A;margin-bottom:24px;">Kingdom Insights Ministries</p><div style="font-size:16px;line-height:1.8;color:#6B6560;">' + body.replace(/\n/g, '<br>') + '</div><p style="font-size:13px;color:#6B6560;margin-top:32px;">— Apostle Joshua & Kingdom Insights Ministries<br>kim.church</p></div>'
          });
          sent++;
        } catch (e) { console.warn('Email failed:', e.message); }
      }
    }
    return res.status(200).json({ success: true, sent });
  }

  return res.status(400).json({ error: 'Invalid action' });
};
