const Stripe = require('stripe');
const config = require('../config');

const stripe = new Stripe(config.STRIPE_SECRET_KEY);

// This Stripe account is shared with another app (WebStickies), which makes
// its own customers, so one email can have several. Rein must pick its own:
// taking just the newest customer for an email found the other app's when the
// same person used both, and lost track of their Rein subscription.
const APP_TAG = 'rein';

// Every customer with this email.
async function listCustomersByEmail(email) {
  const customers = await stripe.customers.list({
    email: email.toLowerCase(),
    limit: 100,
  });
  return customers.data || [];
}

// The customer Rein uses for this email: the one with an active Rein
// subscription, else one that ever had a Rein subscription, else one Rein
// created (tagged), else null.
async function findReinCustomer(email) {
  const customers = await listCustomersByEmail(email);
  for (const customer of customers) {
    if (await getActiveSubscription(customer.id)) return customer;
  }
  for (const customer of customers) {
    if (await getReinSubscription(customer.id, 'all')) return customer;
  }
  return customers.find(customer => customer.metadata?.app === APP_TAG) || null;
}

async function createCustomer(email) {
  return stripe.customers.create({
    email: email.toLowerCase(),
    metadata: { app: APP_TAG },
  });
}

// Rein's own customer, or a new one: never the other app's.
async function findOrCreateCustomer(email) {
  const existing = await findReinCustomer(email);
  if (existing) return existing;
  return createCustomer(email);
}

function getSubscriptionProductIds(subscription) {
  return (subscription?.items?.data || [])
    .map(item => item.price?.product)
    .filter(Boolean);
}

// The customer's Rein subscription with this status ('active', 'all', ...),
// or null; other products' subscriptions are ignored.
async function getReinSubscription(customerId, status) {
  const subscriptions = await stripe.subscriptions.list({
    customer: customerId,
    status,
    limit: 100,
  });
  return (subscriptions.data || []).find(sub =>
    isAllowedProduct(getSubscriptionProductIds(sub))
  ) || null;
}

async function getActiveSubscription(customerId) {
  return getReinSubscription(customerId, 'active');
}

// Premium if any customer with this email has an active Rein subscription.
async function checkPremiumStatus(email) {
  for (const customer of await listCustomersByEmail(email)) {
    const subscription = await getActiveSubscription(customer.id);
    if (subscription) {
      return {
        premium: true,
        expiresAt: new Date(subscription.current_period_end * 1000).toISOString(),
      };
    }
  }
  return { premium: false, expiresAt: null };
}

async function createCheckoutSession(email, plan) {
  const customer = await findOrCreateCustomer(email);

  const priceId = plan === 'yearly'
    ? config.STRIPE_PRICE_YEARLY
    : config.STRIPE_PRICE_MONTHLY;

  const session = await stripe.checkout.sessions.create({
    customer: customer.id,
    mode: 'subscription',
    line_items: [{ price: priceId, quantity: 1 }],
    success_url: `${config.BASE_URL}/checkout/success`,
    cancel_url: `${config.BASE_URL}/checkout/cancel`,
  });

  return session;
}

async function createBillingPortalSession(email) {
  const customer = await findReinCustomer(email);

  if (!customer) {
    throw new Error('No customer found for this email');
  }

  const session = await stripe.billingPortal.sessions.create({
    customer: customer.id,
    return_url: `${config.BASE_URL}/billing/return`,
  });

  return session;
}

// STRIPE_WEBHOOK_SECRET may hold several comma-separated secrets, so a new
// webhook endpoint (e.g. for an API version upgrade) can overlap the old one.
function constructWebhookEvent(payload, signature) {
  const secrets = (config.STRIPE_WEBHOOK_SECRET || '').split(',').map(s => s.trim()).filter(Boolean);
  let lastErr = new Error('No webhook secret configured');
  for (const secret of secrets) {
    try {
      return stripe.webhooks.constructEvent(payload, signature, secret);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr;
}

// Extract the product IDs associated with a webhook event, or null if the event
// type has no product association we can determine. For checkout.session.completed
// we must re-fetch the session with line items expanded — the event payload
// doesn't include them.
async function getEventProductIds(event) {
  const obj = event.data.object;
  switch (event.type) {
    case 'checkout.session.completed': {
      const session = await stripe.checkout.sessions.retrieve(obj.id, {
        expand: ['line_items.data.price'],
      });
      return (session.line_items?.data || [])
        .map(li => li.price?.product)
        .filter(Boolean);
    }
    case 'customer.subscription.created':
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted':
      return getSubscriptionProductIds(obj);
    case 'invoice.payment_failed':
    case 'invoice.payment_succeeded':
      // API 2025-03-31+ moved the line's price under pricing.price_details.
      return (obj.lines?.data || [])
        .map(l => l.pricing?.price_details?.product || l.price?.product)
        .filter(Boolean);
    default:
      return null;
  }
}

function isAllowedProduct(productIds) {
  if (!productIds || productIds.length === 0) return false;
  const allowlist = new Set(config.STRIPE_ALLOWED_PRODUCT_IDS);
  return productIds.some(id => allowlist.has(id));
}

module.exports = {
  stripe,
  listCustomersByEmail,
  findReinCustomer,
  createCustomer,
  findOrCreateCustomer,
  getActiveSubscription,
  checkPremiumStatus,
  createCheckoutSession,
  createBillingPortalSession,
  constructWebhookEvent,
  getEventProductIds,
  isAllowedProduct,
};
