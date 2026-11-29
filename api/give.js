const { createClient } = require('@supabase/supabase-js');
const Stripe = require('stripe');
const PLANS = { weekly: { interval: 'week' }, 'bi-weekly': { interval: 'week', interval_count: 2 }, monthly: { interval: 'month' } };

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const { amount, frequency, full_name, email, phone, tier } = req.body;
  if (!amount || !full_name || !email || !phone) return res.status(400).json({ error: 'Amount, name, email and phone are required' });
  const amountCents = Math.round(parseFloat(amount) * 100);
  if (amountCents < 100) return res.status(400).json({ error: 'Minimum gift is $1' });
  const freq = PLANS[frequency] ? frequency : 'one-time';
  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
  const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);
  const meta = { full_name, email, phone: phone || '', frequency: freq, tier: tier || '' };
  try {
    let clientSecret;
    if (freq === 'one-time') {
      const pi = await stripe.paymentIntents.create({ amount: amountCents, currency: 'usd', automatic_payment_methods: { enabled: true }, metadata: meta });
      clientSecret = pi.client_secret;
    } else {
      const em = email.trim().toLowerCase();
      const found = await stripe.customers.list({ email: em, limit: 1 });
      const customer = found.data[0] || await stripe.customers.create({ email: em, name: full_name.trim(), phone: phone || undefined });
      try { await stripe.products.retrieve('kim_recurring_gift'); }
      catch (e) { await stripe.products.create({ id: 'kim_recurring_gift', name: 'Recurring gift to Kingdom Insights Ministries' }); }
      const sub = await stripe.subscriptions.create({
        customer: customer.id,
        items: [{ price_data: { currency: 'usd', product: 'kim_recurring_gift', unit_amount: amountCents, recurring: PLANS[freq] } }],
        payment_behavior: 'default_incomplete',
        payment_settings: { save_default_payment_method: 'on_subscription' },
        metadata: meta,
        expand: ['latest_invoice.confirmation_secret']
      });
      clientSecret = sub.latest_invoice.confirmation_secret.client_secret;
    }
    await supabase.from('kim_givers').insert({
      full_name: full_name.trim(), email: email.trim(), phone: phone?.trim() || null,
      amount: parseFloat(amount), frequency: freq, tier: tier || null,
      stripe_payment_intent: clientSecret.split('_secret_')[0], status: 'pending', created_at: new Date().toISOString()
    });
    return res.status(200).json({ clientSecret });
  } catch (err) {
    console.error('give error:', err);
    return res.status(500).json({ error: err.message });
  }
};
