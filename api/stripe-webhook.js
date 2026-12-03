const Stripe = require('stripe');
const { createClient } = require('@supabase/supabase-js');
const readRaw = req => new Promise((ok, bad) => { const c = []; req.on('data', d => c.push(d)); req.on('end', () => ok(Buffer.concat(c))); req.on('error', bad); });

async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).end();
  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
  let event;
  try { event = stripe.webhooks.constructEvent(await readRaw(req), req.headers['stripe-signature'], process.env.STRIPE_WEBHOOK_SECRET); }
  catch (err) { console.error('webhook signature failed:', err.message); return res.status(400).send('Bad signature'); }
  try {
    if (event.type === 'payment_intent.succeeded' || event.type === 'payment_intent.payment_failed') {
      const pi = event.data.object;
      const sb = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);
      await sb.from('kim_givers').update({ status: event.type === 'payment_intent.succeeded' ? 'completed' : 'failed' }).eq('stripe_payment_intent', pi.id);
    }
    if (event.type === 'invoice.paid') {
      const inv = event.data.object;
      if (inv.billing_reason === 'subscription_cycle') {
        const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);
        const { data: dup } = await supabase.from('kim_givers').select('id').eq('stripe_payment_intent', inv.id).limit(1);
        if (!dup || !dup.length) {
          const meta = (inv.parent && inv.parent.subscription_details && inv.parent.subscription_details.metadata) || (inv.subscription_details && inv.subscription_details.metadata) || {};
          await supabase.from('kim_givers').insert({
            full_name: meta.full_name || inv.customer_name || '', email: (meta.email || inv.customer_email || '').trim(),
            phone: meta.phone || null, amount: meta.gift_cents ? Number(meta.gift_cents) / 100 : inv.amount_paid / 100, frequency: meta.frequency || 'recurring', tier: meta.tier || null,
            ...(meta.campaign_id ? { campaign_id: meta.campaign_id, campaign_item: meta.campaign_item || null, receipt_sent: true } : {}),
            stripe_payment_intent: inv.id, status: 'completed', created_at: new Date(inv.created * 1000).toISOString()
          });
        }
      }
    }
    return res.status(200).json({ received: true });
  } catch (err) {
    console.error('webhook error:', err);
    return res.status(500).json({ error: 'webhook failed' });
  }
}
module.exports = handler;
module.exports.config = { api: { bodyParser: false } };
