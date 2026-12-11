import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { createProCheckout, createProCustomerPortalSession, handleStripeWebhook, stripeEventCanActivatePro, stripeModeMatchesSecretKey, validateCheckoutReturnUrls, validatePortalConfiguration, validateProPrice, verifyStripeSignature } from "../src/stripeBilling.js";

// Existing Stripe integration fixtures are Test Mode unless a test explicitly selects Live.
process.env.STRIPE_MODE = "test";

const monthlyPrice = {
  active: true,
  livemode: false,
  type: "recurring",
  currency: "jpy",
  unit_amount: 580,
  tax_behavior: "inclusive",
  recurring: { interval: "month", interval_count: 1, trial_period_days: null },
};

test("Checkout accepts the configured Vercel production origin, path and query parameters", () => {
  assert.doesNotThrow(() => validateCheckoutReturnUrls(
    "https://fx-journal-phi.vercel.app",
    "https://fx-journal-phi.vercel.app/plan?checkout=success",
    "https://fx-journal-phi.vercel.app/plan?checkout=cancel",
    true,
  ));
  assert.doesNotThrow(() => validateCheckoutReturnUrls(
    "https://fx-journal-phi.vercel.app/",
    "https://fx-journal-phi.vercel.app/plan/?checkout=success",
    "https://fx-journal-phi.vercel.app/plan/?checkout=cancel",
    true,
  ));
});

test("Checkout return URL validation reports malformed, mismatched and insecure production URLs", () => {
  assert.throws(
    () => validateCheckoutReturnUrls("https://fx-journal-phi.vercel.app", "not a URL", "https://fx-journal-phi.vercel.app/plan", true),
    /STRIPE_SUCCESS_URL/,
  );
  assert.throws(
    () => validateCheckoutReturnUrls("https://fx-journal-phi.vercel.app", "https://other.vercel.app/plan?checkout=success", "https://fx-journal-phi.vercel.app/plan?checkout=cancel", true),
    /origin.*FRONTEND_ORIGIN/,
  );
  assert.throws(
    () => validateCheckoutReturnUrls("http://localhost:5173", "http://localhost:5173/plan", "http://localhost:5173/plan", true),
    /HTTPS/,
  );
});

test("Stripe mode requires a matching secret-key prefix and rejects cross-mode keys", () => {
  assert.equal(stripeModeMatchesSecretKey("test", "sk_test_mock"), true);
  assert.equal(stripeModeMatchesSecretKey("live", "sk_live_mock"), true);
  assert.equal(stripeModeMatchesSecretKey("test", "sk_live_mock"), false);
  assert.equal(stripeModeMatchesSecretKey("live", "sk_test_mock"), false);
});

test("Pro Price validation preserves billing rules and requires the selected mode", () => {
  assert.equal(validateProPrice(monthlyPrice, "test"), true);
  assert.equal(validateProPrice({ ...monthlyPrice, unit_amount: 5800 }, "test"), false);
  assert.equal(validateProPrice({ ...monthlyPrice, tax_behavior: "exclusive" }, "test"), false);
  assert.equal(validateProPrice({ ...monthlyPrice, currency: "usd" }, "test"), false);
  assert.equal(validateProPrice({ ...monthlyPrice, recurring: { interval: "year", interval_count: 1 } }, "test"), false);
  assert.equal(validateProPrice({ ...monthlyPrice, livemode: true }, "test"), false);
  assert.equal(validateProPrice({ ...monthlyPrice, livemode: true }, "live"), true);
  assert.equal(validateProPrice({ ...monthlyPrice, recurring: { interval: "month", interval_count: 1, trial_period_days: 7 } }, "test"), false);
  assert.equal(validateProPrice({ ...monthlyPrice, active: false }, "test"), false);
});

test("Portal configuration requires active period-end cancellation and matching mode", () => {
  const testPortal = { id: "bpc_test", active: true, livemode: false, features: { subscription_cancel: { enabled: true, mode: "at_period_end" } } };
  assert.equal(validatePortalConfiguration(testPortal, "bpc_test", "test"), true);
  assert.equal(validatePortalConfiguration({ ...testPortal, livemode: true }, "bpc_test", "test"), false);
  assert.equal(validatePortalConfiguration({ ...testPortal, livemode: true }, "bpc_test", "live"), true);
  assert.equal(validatePortalConfiguration({ ...testPortal, id: "bpc_other" }, "bpc_test", "test"), false);
  assert.equal(validatePortalConfiguration({ ...testPortal, features: { subscription_cancel: { enabled: true, mode: "immediately" } } }, "bpc_test", "test"), false);
});

test("Stripe configuration fails closed for missing or invalid mode and cross-mode keys", async (t) => {
  const names = ["STRIPE_MODE", "STRIPE_SECRET_KEY", "STRIPE_PRO_PRICE_ID", "STRIPE_WEBHOOK_SECRET", "STRIPE_SUCCESS_URL", "STRIPE_CANCEL_URL", "FRONTEND_ORIGIN"] as const;
  const previous = new Map(names.map((name) => [name, process.env[name]]));
  const originalFetch = globalThis.fetch;
  t.after(() => {
    for (const name of names) {
      const value = previous.get(name);
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    globalThis.fetch = originalFetch;
  });
  process.env.STRIPE_SECRET_KEY = "sk_test_unit";
  process.env.STRIPE_PRO_PRICE_ID = "price_test";
  process.env.STRIPE_WEBHOOK_SECRET = "whsec_test";
  process.env.STRIPE_SUCCESS_URL = "http://localhost:5173/";
  process.env.STRIPE_CANCEL_URL = "http://localhost:5173/";
  process.env.FRONTEND_ORIGIN = "http://localhost:5173";
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; throw new Error("Stripe must not be called with invalid mode configuration"); };

  delete process.env.STRIPE_MODE;
  await assert.rejects(createProCheckout("auth-user-1"), /Stripe Modeの設定/);
  process.env.STRIPE_MODE = "sandbox";
  await assert.rejects(createProCheckout("auth-user-1"), /Stripe Modeの設定/);
  process.env.STRIPE_MODE = "live";
  await assert.rejects(createProCheckout("auth-user-1"), /選択モードと一致/);
  process.env.STRIPE_MODE = "test";
  process.env.STRIPE_SECRET_KEY = "sk_live_unit";
  await assert.rejects(createProCheckout("auth-user-1"), /選択モードと一致/);
  assert.equal(calls, 0);
});

test("Live Checkout succeeds with Live-only mocked Stripe objects", async (t) => {
  const names = ["STRIPE_MODE", "STRIPE_SECRET_KEY", "STRIPE_PRO_PRICE_ID", "STRIPE_WEBHOOK_SECRET", "STRIPE_SUCCESS_URL", "STRIPE_CANCEL_URL", "FRONTEND_ORIGIN", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"] as const;
  const previous = new Map(names.map((name) => [name, process.env[name]]));
  const originalFetch = globalThis.fetch;
  t.after(() => {
    for (const name of names) {
      const value = previous.get(name);
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    globalThis.fetch = originalFetch;
  });
  process.env.STRIPE_MODE = "live";
  process.env.STRIPE_SECRET_KEY = "sk_live_mock_only";
  process.env.STRIPE_PRO_PRICE_ID = "price_live_configured";
  process.env.STRIPE_WEBHOOK_SECRET = "whsec_live_endpoint_mock";
  process.env.STRIPE_SUCCESS_URL = "https://fx-journal-phi.vercel.app/";
  process.env.STRIPE_CANCEL_URL = "https://fx-journal-phi.vercel.app/";
  process.env.FRONTEND_ORIGIN = "https://fx-journal-phi.vercel.app";
  process.env.SUPABASE_URL = "https://example.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role-secret";
  const livePrice = { ...monthlyPrice, livemode: true };
  let sessionMode: string | null = null;
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.origin === "https://api.stripe.com") {
      assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer sk_live_mock_only");
    }
    if (url.pathname === "/v1/prices/price_live_configured") return Response.json(livePrice);
    if (url.pathname === "/rest/v1/rpc/reserve_pro_checkout") return Response.json([{ allowed: true, stripe_customer_id: null }]);
    if (url.pathname === "/v1/customers" && init?.method === "POST") return Response.json({
      id: "cus_live_mock", livemode: true, metadata: { supabase_user_id: "auth-user-1" },
    });
    if (url.pathname === "/rest/v1/rpc/set_pro_checkout_customer") return Response.json(true);
    if (url.pathname === "/v1/subscriptions") return Response.json({ data: [], has_more: false });
    if (url.pathname === "/v1/checkout/sessions") {
      sessionMode = new URLSearchParams(String(init?.body)).get("mode");
      return Response.json({ url: "https://checkout.stripe.com/c/pay/live_mock", livemode: true });
    }
    if (url.pathname === "/rest/v1/rpc/release_pro_checkout") return Response.json(true);
    throw new Error(`Unexpected request ${url.pathname}`);
  };

  assert.equal(await createProCheckout("auth-user-1"), "https://checkout.stripe.com/c/pay/live_mock");
  assert.equal(sessionMode, "subscription");
});

test("signed webhook with a different livemode is rejected before Stripe or database calls", async (t) => {
  const names = ["STRIPE_MODE", "STRIPE_SECRET_KEY", "STRIPE_PRO_PRICE_ID", "STRIPE_WEBHOOK_SECRET", "STRIPE_SUCCESS_URL", "STRIPE_CANCEL_URL", "FRONTEND_ORIGIN"] as const;
  const previous = new Map(names.map((name) => [name, process.env[name]]));
  const originalFetch = globalThis.fetch;
  const originalConsoleError = console.error;
  const logged: unknown[][] = [];
  t.after(() => {
    for (const name of names) {
      const value = previous.get(name);
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    globalThis.fetch = originalFetch;
    console.error = originalConsoleError;
  });
  process.env.STRIPE_MODE = "test";
  process.env.STRIPE_SECRET_KEY = "sk_test_mock";
  process.env.STRIPE_PRO_PRICE_ID = "price_test";
  process.env.STRIPE_WEBHOOK_SECRET = "whsec_mode_test";
  process.env.STRIPE_SUCCESS_URL = "http://localhost:5173/";
  process.env.STRIPE_CANCEL_URL = "http://localhost:5173/";
  process.env.FRONTEND_ORIGIN = "http://localhost:5173";
  let fetchCalls = 0;
  globalThis.fetch = async () => { fetchCalls += 1; throw new Error("mode mismatch must not call external services"); };
  console.error = (...args: unknown[]) => { logged.push(args); };

  const now = Math.floor(Date.now() / 1000);
  const event = { id: "evt_wrong_mode", type: "invoice.paid", created: now, livemode: true, data: { object: {} } };
  const body = Buffer.from(JSON.stringify(event));
  const signature = createHmac("sha256", "whsec_mode_test").update(`${now}.${body.toString("utf8")}`).digest("hex");
  await assert.rejects(handleStripeWebhook(body, `t=${now},v1=${signature}`), /モードがサーバー設定と一致しません/);
  assert.equal(fetchCalls, 0);
  assert.deepEqual(logged, [["Stripe webhook mode mismatch", { configuredMode: "test", eventLiveMode: true }]]);
});

test("Live webhook with matching mode can update the subscription through the DB RPC", async (t) => {
  const names = ["STRIPE_MODE", "STRIPE_SECRET_KEY", "STRIPE_PRO_PRICE_ID", "STRIPE_WEBHOOK_SECRET", "STRIPE_SUCCESS_URL", "STRIPE_CANCEL_URL", "FRONTEND_ORIGIN", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"] as const;
  const previous = new Map(names.map((name) => [name, process.env[name]]));
  const originalFetch = globalThis.fetch;
  t.after(() => {
    for (const name of names) {
      const value = previous.get(name);
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    globalThis.fetch = originalFetch;
  });
  process.env.STRIPE_MODE = "live";
  process.env.STRIPE_SECRET_KEY = "sk_live_mock";
  process.env.STRIPE_PRO_PRICE_ID = "price_live";
  process.env.STRIPE_WEBHOOK_SECRET = "whsec_live_endpoint_mock";
  process.env.STRIPE_SUCCESS_URL = "https://fx-journal-phi.vercel.app/";
  process.env.STRIPE_CANCEL_URL = "https://fx-journal-phi.vercel.app/";
  process.env.FRONTEND_ORIGIN = "https://fx-journal-phi.vercel.app";
  process.env.SUPABASE_URL = "https://example.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role-secret";
  let rpcCalls = 0;
  const now = Math.floor(Date.now() / 1000);
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    if (url.pathname === "/v1/subscriptions/sub_live_mock") return Response.json({
      id: "sub_live_mock", customer: "cus_live_mock", status: "active", livemode: true,
      cancel_at_period_end: false, metadata: { supabase_user_id: "auth-user-1" },
      items: { data: [{ price: { id: "price_live" }, current_period_end: now + 86_400 }] },
    });
    if (url.pathname.endsWith("/rpc/apply_stripe_billing_event")) {
      rpcCalls += 1;
      return Response.json("applied:1");
    }
    throw new Error(`Unexpected request ${url.pathname}`);
  };
  const event = {
    id: "evt_live_mock", type: "customer.subscription.updated", created: now, livemode: true,
    data: { object: {
      id: "sub_live_mock", customer: "cus_live_mock", status: "active", livemode: true,
      metadata: { supabase_user_id: "auth-user-1" },
      items: { data: [{ price: { id: "price_live" }, current_period_end: now + 86_400 }] },
    } },
  };
  const body = Buffer.from(JSON.stringify(event));
  const signature = createHmac("sha256", "whsec_live_endpoint_mock").update(`${now}.${body.toString("utf8")}`).digest("hex");

  await handleStripeWebhook(body, `t=${now},v1=${signature}`);
  assert.equal(rpcCalls, 1);
});

test("only invoice.paid can activate Pro", () => {
  assert.equal(stripeEventCanActivatePro("invoice.paid"), true);
  assert.equal(stripeEventCanActivatePro("invoice.payment_succeeded"), false);
  assert.equal(stripeEventCanActivatePro("checkout.session.completed"), false);
  assert.equal(stripeEventCanActivatePro("invoice.payment_failed"), false);
  assert.equal(stripeEventCanActivatePro("customer.subscription.updated"), false);
});

test("Stripe webhook signature uses the complete whsec secret and checks raw payload and timestamp", () => {
  const body = Buffer.from(JSON.stringify({ id: "evt_test", type: "invoice.paid" }));
  const secret = "whsec_test_secret";
  const now = Math.floor(Date.now() / 1000);
  const signedPayload = `${now}.${body.toString("utf8")}`;
  const signature = createHmac("sha256", secret).update(signedPayload).digest("hex");
  const header = `t=${now},v1=${signature}`;

  assert.equal(verifyStripeSignature(body, header, secret, now), true);
  assert.equal(verifyStripeSignature(Buffer.from(`${body.toString("utf8")} `), header, secret, now), false);
  assert.equal(verifyStripeSignature(body, header, "whsec_wrong_secret", now), false);
  assert.equal(verifyStripeSignature(body, header, secret, now + 301), false);
  assert.equal(verifyStripeSignature(body, "v1=not-a-signature", secret, now), false);
});

test("Stripe webhook logs verification failure without exposing secret or signature", async (t) => {
  const names = ["STRIPE_SECRET_KEY", "STRIPE_PRO_PRICE_ID", "STRIPE_WEBHOOK_SECRET", "STRIPE_SUCCESS_URL", "STRIPE_CANCEL_URL", "FRONTEND_ORIGIN"] as const;
  const previous = new Map(names.map((name) => [name, process.env[name]]));
  const originalConsoleInfo = console.info;
  const logCalls: unknown[][] = [];
  t.after(() => {
    for (const name of names) {
      const value = previous.get(name);
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    console.info = originalConsoleInfo;
  });
  process.env.STRIPE_SECRET_KEY = "sk_test_unit";
  process.env.STRIPE_PRO_PRICE_ID = "price_test";
  process.env.STRIPE_WEBHOOK_SECRET = "whsec_private_test_secret";
  process.env.STRIPE_SUCCESS_URL = "https://fx-journal-phi.vercel.app/plan";
  process.env.STRIPE_CANCEL_URL = "https://fx-journal-phi.vercel.app/plan";
  process.env.FRONTEND_ORIGIN = "https://fx-journal-phi.vercel.app";
  console.info = (...args: unknown[]) => { logCalls.push(args); };

  const now = Math.floor(Date.now() / 1000);
  await assert.rejects(
    handleStripeWebhook(Buffer.from("{}"), `t=${now},v1=${"0".repeat(64)}`),
    /署名を検証できませんでした/,
  );
  assert.deepEqual(logCalls, [["Stripe webhook signature verification", { result: "failure" }]]);
  assert.equal(JSON.stringify(logCalls).includes("private_test_secret"), false);
  assert.equal(JSON.stringify(logCalls).includes("0".repeat(64)), false);
});

test("paid invoice with paid_out_of_band false activates Pro through the atomic DB RPC", async (t) => {
  const names = ["STRIPE_SECRET_KEY", "STRIPE_PRO_PRICE_ID", "STRIPE_WEBHOOK_SECRET", "STRIPE_SUCCESS_URL", "STRIPE_CANCEL_URL", "FRONTEND_ORIGIN", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"] as const;
  const previous = new Map(names.map((name) => [name, process.env[name]]));
  const originalFetch = globalThis.fetch;
  const originalConsoleInfo = console.info;
  const infoCalls: unknown[][] = [];
  t.after(() => {
    for (const name of names) {
      const value = previous.get(name);
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    globalThis.fetch = originalFetch;
    console.info = originalConsoleInfo;
  });
  process.env.STRIPE_SECRET_KEY = "sk_test_unit";
  process.env.STRIPE_PRO_PRICE_ID = "price_pro_test";
  process.env.STRIPE_WEBHOOK_SECRET = "whsec_unit_secret";
  process.env.STRIPE_SUCCESS_URL = "http://localhost:5173/";
  process.env.STRIPE_CANCEL_URL = "http://localhost:5173/";
  process.env.FRONTEND_ORIGIN = "http://localhost:5173";
  process.env.SUPABASE_URL = "https://example.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role-secret";
  console.info = (...args: unknown[]) => { infoCalls.push(args); };

  const now = Math.floor(Date.now() / 1000);
  const subscription = {
    id: "sub_pro_1",
    livemode: false,
    customer: "cus_test_1",
    status: "active",
    cancel_at_period_end: false,
    metadata: { supabase_user_id: "user-uuid-1" },
    items: { data: [{ price: { id: "price_pro_test" }, current_period_end: now + 86_400 }] },
  };
  let rpcBody: Record<string, unknown> | null = null;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.startsWith("https://api.stripe.com/v1/subscriptions/sub_pro_1")) return Response.json(subscription);
    if (url.endsWith("/rpc/apply_stripe_billing_event")) {
      rpcBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return Response.json("applied:1");
    }
    throw new Error(`Unexpected request ${url}`);
  };

  const event = {
    id: "evt_invoice_paid_1",
    type: "invoice.paid",
    created: now,
    livemode: false,
    data: { object: {
      id: "in_test_1",
      livemode: false,
      customer: "cus_test_1",
      parent: { type: "subscription_details", subscription_details: { subscription: "sub_pro_1" } },
      status: "paid",
      amount_paid: 580,
      currency: "jpy",
      paid_out_of_band: false,
      billing_reason: "subscription_create",
      status_transitions: { paid_at: now - 10 },
    } },
  };
  const body = Buffer.from(JSON.stringify(event));
  const signature = createHmac("sha256", "whsec_unit_secret").update(`${now}.${body.toString("utf8")}`).digest("hex");
  await handleStripeWebhook(body, `t=${now},v1=${signature}`);

  const resolvedLog = infoCalls.find(([message]) => message === "Stripe invoice identity resolved")?.[1] as Record<string, unknown> | undefined;
  const rpcLog = infoCalls.find(([message]) => message === "Stripe Pro update RPC succeeded")?.[1] as Record<string, unknown> | undefined;
  assert.equal(resolvedLog?.userIdResolved, true);
  assert.equal(resolvedLog?.priceIdMatches, true);
  assert.equal(rpcLog?.rpcOutcome, "applied:1");
  assert.equal(rpcLog?.databaseUpdatedRows, 1);

  assert.deepEqual(rpcBody, {
    p_event_id: "evt_invoice_paid_1",
    p_event_type: "invoice.paid",
    p_customer_id: "cus_test_1",
    p_subscription_id: "sub_pro_1",
    p_user_id: "user-uuid-1",
    p_price_id: "price_pro_test",
    p_subscription_status: "active",
    p_paid_at: new Date((now - 10) * 1000).toISOString(),
    p_period_end: new Date((now + 86_400) * 1000).toISOString(),
    p_auto_renew: true,
    p_cancel_at_period_end: false,
    p_event_created_at: new Date(now * 1000).toISOString(),
  });
});

test("paid invoice with missing paid_out_of_band activates Pro after normal payment checks", async (t) => {
  const names = ["STRIPE_SECRET_KEY", "STRIPE_PRO_PRICE_ID", "STRIPE_WEBHOOK_SECRET", "STRIPE_SUCCESS_URL", "STRIPE_CANCEL_URL", "FRONTEND_ORIGIN", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"] as const;
  const previous = new Map(names.map((name) => [name, process.env[name]]));
  const originalFetch = globalThis.fetch;
  const originalConsoleInfo = console.info;
  const infoCalls: unknown[][] = [];
  t.after(() => {
    for (const name of names) {
      const value = previous.get(name);
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    globalThis.fetch = originalFetch;
    console.info = originalConsoleInfo;
  });
  process.env.STRIPE_SECRET_KEY = "sk_test_unit";
  process.env.STRIPE_PRO_PRICE_ID = "price_pro_test";
  process.env.STRIPE_WEBHOOK_SECRET = "whsec_unit_secret";
  process.env.STRIPE_SUCCESS_URL = "http://localhost:5173/";
  process.env.STRIPE_CANCEL_URL = "http://localhost:5173/";
  process.env.FRONTEND_ORIGIN = "http://localhost:5173";
  process.env.SUPABASE_URL = "https://example.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role-secret";
  console.info = (...args: unknown[]) => { infoCalls.push(args); };

  const now = Math.floor(Date.now() / 1000);
  const subscription = {
    id: "sub_pro_missing_flag",
    livemode: false,
    customer: "cus_test_missing_flag",
    status: "active",
    cancel_at_period_end: false,
    metadata: { supabase_user_id: "user-uuid-missing-flag" },
    items: { data: [{ price: { id: "price_pro_test" }, current_period_end: now + 86_400 }] },
  };
  let rpcCalled = false;
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    if (url.pathname === "/v1/subscriptions/sub_pro_missing_flag") return Response.json(subscription);
    if (url.pathname === "/rest/v1/rpc/apply_stripe_billing_event") {
      rpcCalled = true;
      return Response.json("applied:1");
    }
    throw new Error(`Unexpected request ${url.pathname}`);
  };

  const event = {
    id: "evt_invoice_paid_missing_flag",
    type: "invoice.paid",
    created: now,
    livemode: false,
    data: { object: {
      id: "in_missing_flag",
      livemode: false,
      customer: "cus_test_missing_flag",
      parent: { type: "subscription_details", subscription_details: { subscription: "sub_pro_missing_flag" } },
      status: "paid",
      amount_paid: 580,
      currency: "jpy",
      billing_reason: "subscription_create",
      status_transitions: { paid_at: now - 5 },
    } },
  };
  const body = Buffer.from(JSON.stringify(event));
  const signature = createHmac("sha256", "whsec_unit_secret").update(`${now}.${body.toString("utf8")}`).digest("hex");
  await handleStripeWebhook(body, `t=${now},v1=${signature}`);

  assert.equal(rpcCalled, true);
  const receivedLog = infoCalls.find(([message]) => message === "Stripe invoice event received")?.[1] as Record<string, unknown> | undefined;
  const rpcLog = infoCalls.find(([message]) => message === "Stripe Pro update RPC succeeded")?.[1] as Record<string, unknown> | undefined;
  assert.equal(receivedLog?.paidOutOfBand, "missing");
  assert.equal(rpcLog?.databaseUpdatedRows, 1);
});

test("Checkout uses only the backend Price and does not create a client-selected plan or amount", async (t) => {
  const names = ["STRIPE_SECRET_KEY", "STRIPE_PRO_PRICE_ID", "STRIPE_WEBHOOK_SECRET", "STRIPE_SUCCESS_URL", "STRIPE_CANCEL_URL", "FRONTEND_ORIGIN", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"] as const;
  const previous = new Map(names.map((name) => [name, process.env[name]]));
  const originalFetch = globalThis.fetch;
  t.after(() => {
    for (const name of names) {
      const value = previous.get(name);
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    globalThis.fetch = originalFetch;
  });
  process.env.STRIPE_SECRET_KEY = "sk_test_unit";
  process.env.STRIPE_PRO_PRICE_ID = "price_server_configured";
  process.env.STRIPE_WEBHOOK_SECRET = "whsec_unit_secret";
  process.env.STRIPE_SUCCESS_URL = "http://localhost:5173/";
  process.env.STRIPE_CANCEL_URL = "http://localhost:5173/";
  process.env.FRONTEND_ORIGIN = "http://localhost:5173";
  process.env.SUPABASE_URL = "https://example.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role-secret";

  const observed = new Map<string, URLSearchParams>();
  const calledRPCs: string[] = [];
  const stripeVersions: string[] = [];
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.origin === "https://api.stripe.com") {
      const headers = new Headers(init?.headers);
      stripeVersions.push(headers.get("Stripe-Version") ?? "");
    }
    if (url.pathname === "/v1/prices/price_server_configured") return Response.json(monthlyPrice);
    if (url.pathname.startsWith("/rest/v1/rpc/")) {
      const name = url.pathname.split("/").at(-1) ?? "";
      calledRPCs.push(name);
      if (name === "reserve_pro_checkout") return Response.json([{ allowed: true, stripe_customer_id: null }]);
      if (name === "set_pro_checkout_customer") return Response.json(true);
      if (name === "release_pro_checkout") return Response.json(true);
      throw new Error(`Unexpected RPC ${name}`);
    }
    if (url.pathname === "/v1/customers" && init?.method === "POST") {
      observed.set("customer", new URLSearchParams(String(init.body)));
      return Response.json({ id: "cus_created", livemode: false, metadata: { supabase_user_id: "auth-user-1" } });
    }
    if (url.pathname === "/v1/subscriptions") return Response.json({ data: [], has_more: false });
    if (url.pathname === "/v1/checkout/sessions") {
      observed.set("checkout", new URLSearchParams(String(init?.body)));
      return Response.json({ url: "https://checkout.stripe.com/c/pay/session_test", livemode: false });
    }
    throw new Error(`Unexpected Stripe request ${url.pathname}`);
  };

  const checkoutUrl = await createProCheckout("auth-user-1", "private@example.com");
  assert.equal(checkoutUrl, "https://checkout.stripe.com/c/pay/session_test");
  const checkout = observed.get("checkout");
  const customer = observed.get("customer");
  assert.ok(checkout);
  assert.ok(customer);
  assert.equal(checkout.get("mode"), "subscription");
  assert.equal(checkout.get("line_items[0][price]"), "price_server_configured");
  assert.equal(checkout.get("line_items[0][quantity]"), "1");
  assert.equal(checkout.has("payment_method_types[0]"), false);
  assert.equal(checkout.get("customer"), "cus_created");
  assert.equal(checkout.has("customer_email"), false);
  assert.equal(checkout.get("success_url"), "http://localhost:5173/?checkout=success");
  assert.equal(checkout.get("cancel_url"), "http://localhost:5173/?checkout=cancel");
  assert.equal(checkout.get("client_reference_id"), "auth-user-1");
  assert.equal(checkout.get("metadata[supabase_user_id]"), "auth-user-1");
  assert.equal(checkout.get("subscription_data[metadata][supabase_user_id]"), "auth-user-1");
  assert.ok(Number(checkout.get("expires_at")) > Math.floor(Date.now() / 1000));
  assert.equal(checkout.has("amount"), false);
  assert.equal(checkout.has("plan"), false);
  assert.equal(customer.get("email"), "private@example.com");
  assert.deepEqual(calledRPCs, ["reserve_pro_checkout", "set_pro_checkout_customer"]);
  assert.ok(stripeVersions.length > 0 && stripeVersions.every((version) => version === "2026-09-30.endive"));
});

test("Checkout API errors omit free-form messages and identifiers from logs", async (t) => {
  const names = ["STRIPE_SECRET_KEY", "STRIPE_PRO_PRICE_ID", "STRIPE_WEBHOOK_SECRET", "STRIPE_SUCCESS_URL", "STRIPE_CANCEL_URL", "FRONTEND_ORIGIN", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"] as const;
  const previous = new Map(names.map((name) => [name, process.env[name]]));
  const originalFetch = globalThis.fetch;
  const originalConsoleError = console.error;
  const logCalls: unknown[][] = [];
  t.after(() => {
    for (const name of names) {
      const value = previous.get(name);
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    globalThis.fetch = originalFetch;
    console.error = originalConsoleError;
  });
  process.env.STRIPE_SECRET_KEY = "sk_test_unit";
  process.env.STRIPE_PRO_PRICE_ID = "price_server_configured";
  process.env.STRIPE_WEBHOOK_SECRET = "whsec_unit_secret";
  process.env.STRIPE_SUCCESS_URL = "https://fx-journal-phi.vercel.app/plan?checkout=success";
  process.env.STRIPE_CANCEL_URL = "https://fx-journal-phi.vercel.app/plan?checkout=cancel";
  process.env.FRONTEND_ORIGIN = "https://fx-journal-phi.vercel.app";
  process.env.SUPABASE_URL = "https://example.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-secret";
  console.error = (...args: unknown[]) => { logCalls.push(args); };

  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname === "/v1/prices/price_server_configured") return Response.json(monthlyPrice);
    if (url.pathname === "/rest/v1/rpc/reserve_pro_checkout") {
      return Response.json([{ allowed: true, stripe_customer_id: "cus_existing" }]);
    }
    if (url.pathname === "/v1/customers/cus_existing") {
      return Response.json({ id: "cus_existing", livemode: false, metadata: { supabase_user_id: "auth-user-1" } });
    }
    if (url.pathname === "/v1/subscriptions") return Response.json({ data: [], has_more: false });
    if (url.pathname === "/v1/checkout/sessions" && init?.method === "POST") {
      return Response.json({ error: {
        type: "invalid_request_error",
        code: "url_invalid",
        param: "success_url",
        message: "Invalid URL for customer@example.com cus_123 sk_live_hidden whsec_secret Bearer eyJhbGciOiJIUzI1NiJ9.secret.signature card 4242 4242 4242 4242",
      } }, { status: 400, headers: { "request-id": "req_checkout_test_123" } });
    }
    if (url.pathname === "/rest/v1/rpc/release_pro_checkout") return Response.json(true);
    throw new Error(`Unexpected request ${url.pathname}`);
  };

  await assert.rejects(createProCheckout("auth-user-1"), /Stripe決済を開始できませんでした/);
  const details = logCalls.find(([message]) => message === "Stripe API request failed")?.[1];
  assert.deepEqual(details, {
    method: "POST",
    resource: "checkout_session",
    status: 400,
    type: "invalid_request_error",
    code: "url_invalid",
    param: "success_url",
  });
  assert.equal(JSON.stringify(logCalls).includes("customer@example.com"), false);
  assert.equal(JSON.stringify(logCalls).includes("4242 4242 4242 4242"), false);
  assert.equal(JSON.stringify(logCalls).includes("sk_live_hidden"), false);
  assert.equal(JSON.stringify(logCalls).includes("whsec_secret"), false);
  assert.equal(JSON.stringify(logCalls).includes("eyJhbGciOiJIUzI1NiJ9"), false);
  assert.equal(JSON.stringify(logCalls).includes("service-role-secret"), false);
  assert.equal(JSON.stringify(logCalls).includes("sk_test_unit"), false);
});

test("invoice.paid marked out of band does not grant Pro", async (t) => {
  const names = ["STRIPE_SECRET_KEY", "STRIPE_PRO_PRICE_ID", "STRIPE_WEBHOOK_SECRET", "STRIPE_SUCCESS_URL", "STRIPE_CANCEL_URL", "FRONTEND_ORIGIN"] as const;
  const previous = new Map(names.map((name) => [name, process.env[name]]));
  const originalFetch = globalThis.fetch;
  const originalConsoleInfo = console.info;
  const infoCalls: unknown[][] = [];
  t.after(() => {
    for (const name of names) {
      const value = previous.get(name);
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    globalThis.fetch = originalFetch;
    console.info = originalConsoleInfo;
  });
  process.env.STRIPE_SECRET_KEY = "sk_test_unit";
  process.env.STRIPE_PRO_PRICE_ID = "price_pro_test";
  process.env.STRIPE_WEBHOOK_SECRET = "whsec_unit_secret";
  process.env.STRIPE_SUCCESS_URL = "http://localhost:5173/";
  process.env.STRIPE_CANCEL_URL = "http://localhost:5173/";
  process.env.FRONTEND_ORIGIN = "http://localhost:5173";
  console.info = (...args: unknown[]) => { infoCalls.push(args); };
  globalThis.fetch = async () => { throw new Error("out-of-band invoice must not call Stripe or Supabase"); };

  const now = Math.floor(Date.now() / 1000);
  const event = {
    id: "evt_invoice_oob", type: "invoice.paid", created: now, livemode: false,
    data: { object: { id: "in_oob", livemode: false, customer: "cus_test_1", subscription: "sub_test_1", paid_out_of_band: true } },
  };
  const body = Buffer.from(JSON.stringify(event));
  const signature = createHmac("sha256", "whsec_unit_secret").update(`${now}.${body.toString("utf8")}`).digest("hex");
  await handleStripeWebhook(body, `t=${now},v1=${signature}`);
  const skipped = infoCalls.find(([message]) => message === "Stripe billing event skipped")?.[1] as Record<string, unknown> | undefined;
  assert.equal(skipped?.reason, "invoice_paid_out_of_band");
  assert.equal(skipped?.paidOutOfBand, true);
  assert.equal(skipped?.userIdResolved, false);
  assert.equal(JSON.stringify(infoCalls).includes("in_oob"), false);
});

test("failed renewal cancels Stripe immediately before recording the Free transition", async (t) => {
  const names = ["STRIPE_SECRET_KEY", "STRIPE_PRO_PRICE_ID", "STRIPE_WEBHOOK_SECRET", "STRIPE_SUCCESS_URL", "STRIPE_CANCEL_URL", "FRONTEND_ORIGIN", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"] as const;
  const previous = new Map(names.map((name) => [name, process.env[name]]));
  const originalFetch = globalThis.fetch;
  t.after(() => {
    for (const name of names) {
      const value = previous.get(name);
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    globalThis.fetch = originalFetch;
  });
  process.env.STRIPE_SECRET_KEY = "sk_test_unit";
  process.env.STRIPE_PRO_PRICE_ID = "price_pro_test";
  process.env.STRIPE_WEBHOOK_SECRET = "whsec_unit_secret";
  process.env.STRIPE_SUCCESS_URL = "http://localhost:5173/";
  process.env.STRIPE_CANCEL_URL = "http://localhost:5173/";
  process.env.FRONTEND_ORIGIN = "http://localhost:5173";
  process.env.SUPABASE_URL = "https://example.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role-secret";

  const order: string[] = [];
  let rpcBody: Record<string, unknown> | null = null;
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname === "/v1/invoices/in_failed") return Response.json({ id: "in_failed", customer: "cus_test_1", status: "open", livemode: false });
    if (url.pathname === "/v1/subscriptions/sub_failed" && init?.method === "GET") {
      return Response.json({
        id: "sub_failed", customer: "cus_test_1", status: "past_due", livemode: false, cancel_at_period_end: false,
        metadata: { supabase_user_id: "user-uuid-1" },
        items: { data: [{ price: { id: "price_pro_test" }, current_period_end: 1_800_086_400 }] },
      });
    }
    if (url.pathname === "/v1/subscriptions/sub_failed" && init?.method === "DELETE") {
      order.push("cancel");
      return Response.json({ id: "sub_failed", status: "canceled" });
    }
    if (url.pathname.endsWith("/rpc/apply_stripe_billing_event")) {
      order.push("free-transition");
      rpcBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return Response.json("applied");
    }
    throw new Error(`Unexpected request ${url.pathname}`);
  };

  const now = Math.floor(Date.now() / 1000);
  const event = {
    id: "evt_failed_1", type: "invoice.payment_failed", created: now, livemode: false,
    data: { object: { id: "in_failed", livemode: false, customer: "cus_test_1", subscription: "sub_failed" } },
  };
  const body = Buffer.from(JSON.stringify(event));
  const signature = createHmac("sha256", "whsec_unit_secret").update(`${now}.${body.toString("utf8")}`).digest("hex");
  await handleStripeWebhook(body, `t=${now},v1=${signature}`);

  assert.deepEqual(order, ["cancel", "free-transition"]);
  assert.equal(rpcBody?.p_event_type, "invoice.payment_failed");
  assert.equal(rpcBody?.p_subscription_id, "sub_failed");
});

test("Pro portal session uses only the authenticated user's saved Stripe customer and period-end-only configuration", async (t) => {
  const names = ["STRIPE_SECRET_KEY", "STRIPE_PRO_PRICE_ID", "STRIPE_WEBHOOK_SECRET", "STRIPE_SUCCESS_URL", "STRIPE_CANCEL_URL", "STRIPE_PORTAL_CONFIGURATION_ID", "FRONTEND_ORIGIN", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"] as const;
  const previous = new Map(names.map((name) => [name, process.env[name]]));
  const originalFetch = globalThis.fetch;
  t.after(() => {
    for (const name of names) {
      const value = previous.get(name);
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    globalThis.fetch = originalFetch;
  });
  process.env.STRIPE_SECRET_KEY = "sk_test_unit";
  process.env.STRIPE_PRO_PRICE_ID = "price_pro_test";
  process.env.STRIPE_WEBHOOK_SECRET = "whsec_unit_secret";
  process.env.STRIPE_SUCCESS_URL = "https://fx-journal-phi.vercel.app/plan";
  process.env.STRIPE_CANCEL_URL = "https://fx-journal-phi.vercel.app/plan";
  process.env.STRIPE_PORTAL_CONFIGURATION_ID = "bpc_periodEnd123";
  process.env.FRONTEND_ORIGIN = "https://fx-journal-phi.vercel.app";
  process.env.SUPABASE_URL = "https://example.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role-secret";
  const now = Math.floor(Date.now() / 1000);
  const seenPortalFields: URLSearchParams[] = [];
  const seenStripeVersions: string[] = [];
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname === "/rest/v1/subscriptions") {
      assert.equal(url.searchParams.get("user_id"), "eq.auth-user-1");
      assert.equal(url.searchParams.get("select"), "plan,stripe_customer_id,stripe_subscription_id,pro_ends_at");
      return Response.json([{ plan: "pro", stripe_customer_id: "cus_saved_for_user", stripe_subscription_id: "sub_saved_for_user", pro_ends_at: new Date((now + 86_400) * 1000).toISOString() }]);
    }
    if (url.origin === "https://api.stripe.com") seenStripeVersions.push(new Headers(init?.headers).get("Stripe-Version") ?? "");
    if (url.pathname === "/v1/customers/cus_saved_for_user") return Response.json({ id: "cus_saved_for_user", livemode: false, metadata: { supabase_user_id: "auth-user-1" } });
    if (url.pathname === "/v1/subscriptions/sub_saved_for_user") return Response.json({
      id: "sub_saved_for_user", customer: "cus_saved_for_user", status: "active", livemode: false, cancel_at_period_end: true,
      metadata: { supabase_user_id: "auth-user-1" },
      items: { data: [{ price: { id: "price_pro_test" }, current_period_end: now + 86_400 }] },
    });
    if (url.pathname === "/v1/billing_portal/configurations/bpc_periodEnd123") return Response.json({
      id: "bpc_periodEnd123", active: true, livemode: false,
      features: { subscription_cancel: { enabled: true, mode: "at_period_end" } },
    });
    if (url.pathname === "/v1/billing_portal/sessions") {
      assert.equal(init?.method, "POST");
      seenPortalFields.push(new URLSearchParams(String(init?.body)));
      return Response.json({ url: "https://billing.stripe.com/p/session/portal_test", livemode: false });
    }
    throw new Error(`Unexpected request ${url.pathname}`);
  };

  const portalUrl = await createProCustomerPortalSession("auth-user-1");
  assert.equal(portalUrl, "https://billing.stripe.com/p/session/portal_test");
  assert.equal(seenPortalFields.length, 1);
  assert.equal(seenPortalFields[0].get("customer"), "cus_saved_for_user");
  assert.equal(seenPortalFields[0].get("configuration"), "bpc_periodEnd123");
  assert.equal(seenPortalFields[0].get("return_url"), "https://fx-journal-phi.vercel.app/?portal=return");
  assert.deepEqual(seenStripeVersions, ["2026-09-30.endive", "2026-09-30.endive", "2026-09-30.endive", "2026-09-30.endive"]);
  assert.equal(JSON.stringify(seenPortalFields).includes("cus_client_supplied"), false);
});

test("Free users and portal configurations allowing immediate cancellation are rejected", async (t) => {
  const names = ["STRIPE_SECRET_KEY", "STRIPE_PRO_PRICE_ID", "STRIPE_WEBHOOK_SECRET", "STRIPE_SUCCESS_URL", "STRIPE_CANCEL_URL", "STRIPE_PORTAL_CONFIGURATION_ID", "FRONTEND_ORIGIN", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"] as const;
  const previous = new Map(names.map((name) => [name, process.env[name]]));
  const originalFetch = globalThis.fetch;
  t.after(() => {
    for (const name of names) {
      const value = previous.get(name);
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    globalThis.fetch = originalFetch;
  });
  process.env.STRIPE_SECRET_KEY = "sk_test_unit";
  process.env.STRIPE_PRO_PRICE_ID = "price_pro_test";
  process.env.STRIPE_WEBHOOK_SECRET = "whsec_unit_secret";
  process.env.STRIPE_SUCCESS_URL = "http://localhost:5173/plan";
  process.env.STRIPE_CANCEL_URL = "http://localhost:5173/plan";
  process.env.STRIPE_PORTAL_CONFIGURATION_ID = "bpc_periodEnd123";
  process.env.FRONTEND_ORIGIN = "http://localhost:5173";
  process.env.SUPABASE_URL = "https://example.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role-secret";
  let stripeCalls = 0;
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    if (url.pathname === "/rest/v1/subscriptions") return Response.json([{ plan: "free", stripe_customer_id: "cus_saved_for_user", stripe_subscription_id: null, pro_ends_at: null }]);
    stripeCalls += 1;
    throw new Error("Free user must not start a portal session");
  };
  await assert.rejects(createProCustomerPortalSession("auth-user-1"), /有効なPro契約が見つかりません/);
  assert.equal(stripeCalls, 0);

  const now = Math.floor(Date.now() / 1000);
  let portalSessionCreated = false;
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    if (url.pathname === "/rest/v1/subscriptions") return Response.json([{ plan: "pro", stripe_customer_id: "cus_saved_for_user", stripe_subscription_id: "sub_saved_for_user", pro_ends_at: new Date((now + 86_400) * 1000).toISOString() }]);
    if (url.pathname === "/v1/customers/cus_saved_for_user") return Response.json({ id: "cus_saved_for_user", livemode: false, metadata: { supabase_user_id: "auth-user-1" } });
    if (url.pathname === "/v1/subscriptions/sub_saved_for_user") return Response.json({
      id: "sub_saved_for_user", customer: "cus_saved_for_user", status: "active", livemode: false,
      metadata: { supabase_user_id: "auth-user-1" }, items: { data: [{ price: { id: "price_pro_test" }, current_period_end: now + 86_400 }] },
    });
    if (url.pathname === "/v1/billing_portal/configurations/bpc_periodEnd123") return Response.json({
      id: "bpc_periodEnd123", active: true, livemode: false,
      features: { subscription_cancel: { enabled: true, mode: "immediately" } },
    });
    if (url.pathname === "/v1/billing_portal/sessions") portalSessionCreated = true;
    throw new Error(`Unexpected request ${url.pathname}`);
  };
  await assert.rejects(createProCustomerPortalSession("auth-user-1"), /期間終了時の解約設定/);
  assert.equal(portalSessionCreated, false);
});

test("Checkout reservation keeps an active or cancellation-scheduled Pro subscription from duplicating", async (t) => {
  const names = ["STRIPE_SECRET_KEY", "STRIPE_PRO_PRICE_ID", "STRIPE_WEBHOOK_SECRET", "STRIPE_SUCCESS_URL", "STRIPE_CANCEL_URL", "FRONTEND_ORIGIN", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"] as const;
  const previous = new Map(names.map((name) => [name, process.env[name]]));
  const originalFetch = globalThis.fetch;
  t.after(() => {
    for (const name of names) {
      const value = previous.get(name);
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    globalThis.fetch = originalFetch;
  });
  process.env.STRIPE_SECRET_KEY = "sk_test_unit";
  process.env.STRIPE_PRO_PRICE_ID = "price_pro_test";
  process.env.STRIPE_WEBHOOK_SECRET = "whsec_unit_secret";
  process.env.STRIPE_SUCCESS_URL = "http://localhost:5173/plan";
  process.env.STRIPE_CANCEL_URL = "http://localhost:5173/plan";
  process.env.FRONTEND_ORIGIN = "http://localhost:5173";
  process.env.SUPABASE_URL = "https://example.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role-secret";
  const calls: string[] = [];
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    calls.push(url.pathname);
    if (url.pathname === "/v1/prices/price_pro_test") return Response.json(monthlyPrice);
    if (url.pathname === "/rest/v1/rpc/reserve_pro_checkout") return Response.json([{ allowed: false, stripe_customer_id: "cus_existing_pro" }]);
    throw new Error(`Unexpected request ${url.pathname}`);
  };
  await assert.rejects(createProCheckout("auth-user-1"), /すでにPro契約中、または決済処理中/);
  assert.deepEqual(calls, ["/v1/prices/price_pro_test", "/rest/v1/rpc/reserve_pro_checkout"]);
});

test("subscription.updated reads the current Stripe state instead of a stale webhook snapshot", async (t) => {
  const names = ["STRIPE_SECRET_KEY", "STRIPE_PRO_PRICE_ID", "STRIPE_WEBHOOK_SECRET", "STRIPE_SUCCESS_URL", "STRIPE_CANCEL_URL", "FRONTEND_ORIGIN", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"] as const;
  const previous = new Map(names.map((name) => [name, process.env[name]]));
  const originalFetch = globalThis.fetch;
  const originalConsoleInfo = console.info;
  const logs: unknown[][] = [];
  t.after(() => {
    for (const name of names) {
      const value = previous.get(name);
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    globalThis.fetch = originalFetch;
    console.info = originalConsoleInfo;
  });
  process.env.STRIPE_SECRET_KEY = "sk_test_unit";
  process.env.STRIPE_PRO_PRICE_ID = "price_pro_test";
  process.env.STRIPE_WEBHOOK_SECRET = "whsec_unit_secret";
  process.env.STRIPE_SUCCESS_URL = "http://localhost:5173/";
  process.env.STRIPE_CANCEL_URL = "http://localhost:5173/";
  process.env.FRONTEND_ORIGIN = "http://localhost:5173";
  process.env.SUPABASE_URL = "https://example.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role-secret";
  console.info = (...args: unknown[]) => { logs.push(args); };
  let rpcBody: Record<string, unknown> | null = null;
  const now = Math.floor(Date.now() / 1000);
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname === "/v1/subscriptions/sub_current") return Response.json({
      id: "sub_current", customer: "cus_current", status: "active", livemode: false, cancel_at_period_end: true,
      metadata: { supabase_user_id: "user-uuid-1" },
      items: { data: [{ price: { id: "price_pro_test" }, current_period_end: now + 86_400 }] },
    });
    if (url.pathname.endsWith("/rpc/apply_stripe_billing_event")) {
      rpcBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return Response.json("applied:1");
    }
    throw new Error(`Unexpected request ${url.pathname}`);
  };
  const event = {
    id: "evt_subscription_update_current", type: "customer.subscription.updated", created: now, livemode: false,
    data: { object: {
      id: "sub_current", customer: "cus_current", status: "active", livemode: false, cancel_at_period_end: false,
      metadata: { supabase_user_id: "user-uuid-1" },
      items: { data: [{ price: { id: "price_pro_test" }, current_period_end: now + 43_200 }] },
    } },
  };
  const body = Buffer.from(JSON.stringify(event));
  const signature = createHmac("sha256", "whsec_unit_secret").update(`${now}.${body.toString("utf8")}`).digest("hex");
  await handleStripeWebhook(body, `t=${now},v1=${signature}`);
  assert.equal(rpcBody?.p_cancel_at_period_end, true);
  assert.equal(rpcBody?.p_period_end, new Date((now + 86_400) * 1000).toISOString());
  assert.equal(logs.some(([message]) => message === "Stripe Pro update RPC succeeded"), true);
});
