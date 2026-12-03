// Wedding consultation requests for kim.church/weddings: saves the request and emails Apostle Joshua.
const { createClient } = require('@supabase/supabase-js');
const { Resend } = require('resend');

const hits = new Map();
function limited(req, max) {
  const ip = String((req.headers['x-forwarded-for'] || '').split(',')[0] || 'x').trim();
  const now = Date.now(), arr = (hits.get(ip) || []).filter(t => now - t < 60000);
  arr.push(now); hits.set(ip, arr);
  if (hits.size > 5000) hits.clear();
  return arr.length > max;
}
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clip = (s, n) => String(s == null ? '' : s).trim().slice(0, n);

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const b = (req.body && typeof req.body === 'object') ? req.body : {};
  try {
    // Hidden field: real people never fill it. Pretend success so bots move on.
    if (clip(b.website, 100)) return res.status(200).json({ ok: true });
    if (limited(req, 5)) return res.status(429).json({ error: 'Too many attempts. Please wait a minute and try again.' });

    const names = clip(b.names, 200), email = clip(b.email, 200).toLowerCase(), phone = clip(b.phone, 30);
    if (names.length < 3) return res.status(400).json({ error: 'Please enter the names of both partners.' });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'Please enter a valid email.' });
    if (phone.replace(/\D/g, '').length < 10 || phone.replace(/\D/g, '').length > 15) return res.status(400).json({ error: 'Please enter a phone number we can reach you at.' });

    const dateNotSet = b.dateNotSet === true;
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(b.date || '')) ? String(b.date) : null;
    const guestsN = parseInt(b.guests, 10);
    const guests = Number.isInteger(guestsN) && guestsN >= 0 && guestsN <= 5000 ? guestsN : null;
    const venue = clip(b.venue, 200), pkg = clip(b.pkg, 60), message = clip(b.message, 2000);
    const addons = (Array.isArray(b.addons) ? b.addons : []).slice(0, 10).map(a => clip(a, 100)).filter(Boolean);

    const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);
    const ins = await db.from('wedding_inquiries').insert({ partner_names: names, email, phone, wedding_date: date, date_not_set: dateNotSet, venue: venue || null, guest_count: guests, package: pkg || null, addons, message: message || null }).select('id');
    if (ins.error) throw ins.error;

    if (process.env.RESEND_API_KEY) {
      try {
        const row = (k, v) => '<tr><td style="padding:6px 14px 6px 0;color:#6B6560;vertical-align:top;">' + k + '</td><td style="padding:6px 0;color:#1A1613;">' + v + '</td></tr>';
        await new Resend(process.env.RESEND_API_KEY).emails.send({
          from: 'KIM Church <give@kim.church>', to: 'jporo@kim.church', replyTo: email,
          subject: 'New wedding inquiry: ' + names,
          html: '<div style="font-family:Georgia,serif;max-width:560px;"><h2 style="margin:0 0 12px;">New wedding consultation request</h2><table>' +
            row('Names', esc(names)) + row('Email', esc(email)) + row('Phone', esc(phone)) +
            row('Wedding date', date ? esc(date) : (dateNotSet ? 'Not set yet' : '')) + row('Venue or city', esc(venue)) +
            row('Guests', guests == null ? '' : String(guests)) + row('Package', esc(pkg)) + row('Add-ons', esc(addons.join(', '))) +
            row('Message', esc(message).replace(/\n/g, '<br>')) + '</table><p style="color:#6B6560;font-size:13px;margin-top:16px;">Reply to this email to answer them directly. The request is also saved in the wedding_inquiries table.</p></div>'
        });
      } catch (e) { console.error('wedding email failed', e && e.message); }
    }
    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error('wedding error:', err);
    return res.status(500).json({ error: 'Something went wrong. Please call or text 469-464-8293.' });
  }
};
