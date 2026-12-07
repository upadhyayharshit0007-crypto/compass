require("dotenv").config();
const express = require("express");
const crypto = require("crypto");
const path = require("path");
const rateLimit = require("express-rate-limit");
const admin = require("firebase-admin");
const Razorpay = require("razorpay");

admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)) });
const db = admin.firestore();
// Razorpay is optional. Leave its keys empty to accept UPI payments only.
const rzp = process.env.RAZORPAY_KEY_ID ? new Razorpay({ key_id: process.env.RAZORPAY_KEY_ID, key_secret: process.env.RAZORPAY_KEY_SECRET }) : null;

// Prices are decided here on the server, never by the browser. Amounts are in rupees.
const PLANS = { monthly: { rs: 49, days: 30 }, yearly: { rs: 399, days: 365 } };
const TEST_RS = 10;
const TEST_KEY = /^[A-Za-z ]{2,30}\|[1-9]$/; // e.g. "Maths|1"
const SUBJECTS = ["Hindi", "English", "Sanskrit", "Computer", "Home Science", "Drawing", "Agriculture"];

const app = express();
app.set("trust proxy", 1);

const same = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

/* ---------- Razorpay webhook (needs the raw body, so it comes before express.json) ---------- */
app.post("/api/webhook", express.raw({ type: "application/json" }), async (req, res) => {
  if (!rzp || !process.env.RAZORPAY_WEBHOOK_SECRET) return res.status(404).end();
  const expected = crypto.createHmac("sha256", process.env.RAZORPAY_WEBHOOK_SECRET).update(req.body).digest("hex");
  if (!same(expected, req.headers["x-razorpay-signature"] || "")) return res.status(400).end();
  try {
    const ev = JSON.parse(req.body.toString());
    if (ev.event === "order.paid" || ev.event === "payment.captured") {
      const p = ev.payload && ev.payload.payment && ev.payload.payment.entity;
      if (p && p.order_id) await grant(p.order_id, p.id);
    }
    res.json({ ok: true });
  } catch (e) { console.error(e); res.status(500).end(); }
});

app.use(express.json({ limit: "200kb" }));
app.use("/api/", rateLimit({ windowMs: 60 * 1000, max: 120 }));

async function auth(req, res, next) {
  try {
    const h = req.headers.authorization || "";
    if (!h.startsWith("Bearer ")) throw new Error("no token");
    req.user = await admin.auth().verifyIdToken(h.slice(7));
    next();
  } catch (e) { res.status(401).json({ error: "Please log in again." }); }
}

/* ---------- public config for the browser (no secrets) ---------- */
app.get("/api/config", (req, res) => {
  res.json({
    firebase: JSON.parse(process.env.FIREBASE_WEB_CONFIG),
    razorpayKeyId: process.env.RAZORPAY_KEY_ID || "",
    phone: process.env.PHONE_LOGIN === "on", // phone OTP needs the Firebase Blaze plan
    upi: process.env.UPI_ID ? { id: process.env.UPI_ID, name: process.env.UPI_NAME || "Compass" } : null,
  });
});

/* ---------- profile ---------- */
function cleanProfile(b) {
  const o = {};
  const name = String(b.name || "").trim();
  if (name.length < 2 || name.length > 60) return { error: "Enter your name." };
  o.name = name;
  const u = String(b.username || "").toLowerCase();
  if (!/^[a-z0-9_]{4,16}$/.test(u)) return { error: "Username must be 4 to 16 letters, numbers or underscore." };
  o.username = u;
  const dob = String(b.dob || "");
  if (dob && !/^(19|20)\d\d-\d\d-\d\d$/.test(dob)) return { error: "Invalid date of birth." };
  o.dob = dob;
  o.cls = "10";
  const yr = String(b.year || "");
  if (!["2027", "2028", "2029", "2030"].includes(yr)) return { error: "Invalid exam year." };
  o.year = yr;
  o.subs = (Array.isArray(b.subs) ? b.subs : []).filter((s) => SUBJECTS.includes(s)).slice(0, 8);
  o.theme = ["auto", "light", "dark"].includes(b.theme) ? b.theme : "auto";
  o.photo = /^data:image\/jpeg;base64,[A-Za-z0-9+\/=]{1,80000}$/.test(b.photo || "") ? b.photo : "";
  o.examDate = /^\d{4}-\d\d-\d\d$/.test(b.examDate || "") ? b.examDate : "";
  o.streak = Math.min(Math.max(parseInt(b.streak) || 0, 0), 3650);
  o.best = Math.min(Math.max(parseInt(b.best) || 0, 0), 3650);
  o.last = /^\d{4}-\d{1,2}-\d{1,2}$/.test(b.last || "") ? b.last : "";
  o.hist = (Array.isArray(b.hist) ? b.hist : []).slice(0, 30).map((h) => ({
    k: String(h.k || "").slice(0, 40), got: +h.got || 0, tot: +h.tot || 0, pct: Math.min(100, Math.max(0, +h.pct || 0)), t: +h.t || 0,
  }));
  const fc = {};
  if (b.fc && typeof b.fc === "object") {
    Object.keys(b.fc).slice(0, 200).forEach((k) => {
      const v = b.fc[k];
      if (/^[A-Za-z ]{2,20}\|\d{1,3}$/.test(k) && v) fc[k] = { b: Math.min(Math.max(parseInt(v.b) || 0, 0), 4), d: Math.max(+v.d || 0, 0) };
    });
  }
  o.fc = fc;
  const pd = {};
  if (b.pd && typeof b.pd === "object") Object.keys(b.pd).slice(0, 400).forEach((k) => { if (/^\d{4}-\d{1,2}-\d{1,2}$/.test(k)) pd[k] = !!b.pd[k]; });
  o.pd = pd;
  const cs = {};
  if (b.cs && typeof b.cs === "object") Object.keys(b.cs).slice(0, 80).forEach((k) => {
    const v = b.cs[k];
    if (k.length <= 50 && Array.isArray(v)) cs[k.replace(/[.\/\[\]*`~]/g, "")] = [Math.max(0, parseInt(v[0]) || 0), Math.max(0, parseInt(v[1]) || 0)];
  });
  o.cs = cs;
  o.plan = b.plan && /^\d{4}-\d\d-\d\d$/.test(b.plan.x || "") ? { s: Math.max(0, +b.plan.s || 0), x: b.plan.x } : null;
  return o;
}

app.get("/api/me", auth, async (req, res) => {
  const d = (await db.collection("users").doc(req.user.uid).get()).data() || {};
  const active = d.plus && (d.plusEnd || 0) > Date.now();
  res.json({ profile: d.profile || null, plus: active ? d.plus : false, plusEnd: d.plusEnd || 0, paid: d.paid || {} });
});

app.post("/api/profile", auth, async (req, res) => {
  const clean = cleanProfile(req.body || {});
  if (clean.error) return res.status(400).json(clean);
  const uid = req.user.uid, uref = db.collection("users").doc(uid);
  try {
    await db.runTransaction(async (t) => {
      const cur = (await t.get(uref)).data() || {};
      const old = cur.profile && cur.profile.username;
      if (clean.username !== old) {
        const nref = db.collection("usernames").doc(clean.username);
        const n = await t.get(nref);
        if (n.exists && n.data().uid !== uid) throw Object.assign(new Error("taken"), { code: "taken" });
        t.set(nref, { uid });
        if (old) t.delete(db.collection("usernames").doc(old));
      }
      clean.consentAt = (cur.profile && cur.profile.consentAt) || Date.now(); // set when the student first saved with the consent box ticked
      t.set(uref, { profile: clean }, { merge: true });
    });
    res.json({ ok: true });
  } catch (e) {
    if (e.code === "taken") return res.status(409).json({ error: "That username is taken." });
    console.error(e); res.status(500).json({ error: "Could not save your profile." });
  }
});

/* ---------- payments ---------- */
app.post("/api/order", auth, async (req, res) => {
  if (!rzp) return res.status(503).json({ error: "Online payment is not set up. Please pay by UPI." });
  try {
    const { type, id } = req.body || {};
    let rs, days = 0;
    if (type === "plan" && PLANS[id]) { rs = PLANS[id].rs; days = PLANS[id].days; }
    else if (type === "test" && TEST_KEY.test(id || "")) { rs = TEST_RS; }
    else return res.status(400).json({ error: "Unknown item." });
    const order = await rzp.orders.create({
      amount: rs * 100, currency: "INR", receipt: ("c_" + Date.now()).slice(0, 40),
      notes: { uid: req.user.uid, type, id },
    });
    await db.collection("orders").doc(order.id).set({ uid: req.user.uid, type, id, days, amount: rs * 100, status: "created", at: Date.now() });
    res.json({ orderId: order.id, amount: order.amount, currency: order.currency });
  } catch (e) { console.error(e); res.status(500).json({ error: "Could not start the payment." }); }
});

// Idempotent: safe to call from both /api/verify and the webhook.
function grant(orderId, paymentId) {
  const oref = db.collection("orders").doc(orderId);
  return db.runTransaction(async (t) => {
    const o = await t.get(oref);
    if (!o.exists) throw new Error("unknown order");
    const d = o.data();
    if (d.status === "paid") return d;
    const uref = db.collection("users").doc(d.uid);
    const u = (await t.get(uref)).data() || {};
    const upd = {};
    if (d.type === "plan") { upd.plus = d.id; upd.plusEnd = Math.max(Date.now(), u.plusEnd || 0) + d.days * 864e5; }
    else { upd.paid = { ...(u.paid || {}), [d.id]: true }; }
    t.set(uref, upd, { merge: true });
    t.update(oref, { status: "paid", paymentId, paidAt: Date.now() });
    return d;
  });
}

app.post("/api/verify", auth, async (req, res) => {
  if (!rzp) return res.status(503).json({ error: "Online payment is not set up." });
  try {
    const { razorpay_order_id: oid, razorpay_payment_id: pid, razorpay_signature: sig } = req.body || {};
    const o = await db.collection("orders").doc(String(oid)).get(); // order id comes from OUR database
    if (!o.exists || o.data().uid !== req.user.uid) return res.status(400).json({ error: "Unknown order." });
    const expected = crypto.createHmac("sha256", process.env.RAZORPAY_KEY_SECRET).update(oid + "|" + pid).digest("hex");
    if (!same(expected, sig || "")) return res.status(400).json({ error: "Payment could not be verified." });
    await grant(oid, pid);
    const u = (await db.collection("users").doc(req.user.uid).get()).data() || {};
    res.json({ ok: true, plus: u.plus || false, plusEnd: u.plusEnd || 0, paid: u.paid || {} });
  } catch (e) { console.error(e); res.status(500).json({ error: "Could not confirm the payment." }); }
});

/* ---------- payment history and refunds ---------- */
const STATUS = { paid: "paid", pending_verification: "pending verification", refund_requested: "refund requested", refunded: "refunded" };
app.get("/api/orders", auth, async (req, res) => {
  const s = await db.collection("orders").where("uid", "==", req.user.uid).limit(60).get();
  const rows = s.docs.map((d) => ({ oid: d.id, ...d.data() })).filter((o) => STATUS[o.status])
    .sort((a, b) => (b.paidAt || b.submittedAt || 0) - (a.paidAt || a.submittedAt || 0)).slice(0, 30)
    .map((o) => ({
      id: o.oid, amt: "₹" + o.amount / 100, t: o.paidAt || o.submittedAt || o.at, st: STATUS[o.status],
      title: o.type === "plan" ? "Compass Plus · " + (o.id === "yearly" ? "Yearly" : "Monthly") : "Test: " + o.id,
    }));
  res.json(rows);
});

app.post("/api/refund", auth, async (req, res) => {
  try {
    const id = String((req.body || {}).orderId || "");
    const reason = String((req.body || {}).reason || "").slice(0, 300);
    const oref = db.collection("orders").doc(id);
    const o = await oref.get();
    if (!o.exists || o.data().uid !== req.user.uid || o.data().status !== "paid" || o.data().refundRejected) {
      return res.status(400).json({ error: "This payment cannot be refunded." });
    }
    const d = o.data();
    if (d.type === "plan" && (Date.now() - d.paidAt) / 864e5 > 7) return res.status(400).json({ error: "The 7-day refund window has passed." });
    await oref.update({ status: "refund_requested", refundReason: reason, refundAt: Date.now() });
    res.json({ ok: true });
  } catch (e) { console.error(e); res.status(500).json({ error: "Could not send your request." }); }
});

// Admin only: set ADMIN_UIDS to a comma-separated list of Firebase user ids.
const isAdmin = (req, res, next) =>
  (process.env.ADMIN_UIDS || "").split(",").map((x) => x.trim()).filter(Boolean).includes(req.user.uid) ? next() : res.status(403).json({ error: "Admin only." });

app.get("/api/admin/refunds", auth, isAdmin, async (req, res) => {
  const s = await db.collection("orders").where("status", "==", "refund_requested").limit(100).get();
  res.json(s.docs.map((d) => ({ oid: d.id, ...d.data() })));
});

app.post("/api/admin/refunds/:id/approve", auth, isAdmin, async (req, res) => {
  try {
    const oref = db.collection("orders").doc(req.params.id);
    const o = await oref.get();
    if (!o.exists || o.data().status !== "refund_requested") return res.status(400).json({ error: "Not waiting for a refund." });
    const d = o.data();
    if (d.method !== "upi") {
      if (!rzp) return res.status(503).json({ error: "Razorpay is not set up." });
      await rzp.payments.refund(d.paymentId, { amount: d.amount, speed: "normal", notes: { order: req.params.id } }); // money goes back first
    } // UPI payments: you send the money back yourself from your UPI app
    await oref.update({ status: "refunded", refundedAt: Date.now() });
    const uref = db.collection("users").doc(d.uid);
    if (d.type === "plan") {
      const u = (await uref.get()).data() || {};
      const end = Math.max(0, (u.plusEnd || 0) - d.days * 864e5); // remove only the days this payment gave
      await uref.set(end > Date.now() ? { plusEnd: end } : { plus: false, plusEnd: 0 }, { merge: true });
    } else {
      await uref.update(new admin.firestore.FieldPath("paid", d.id), admin.firestore.FieldValue.delete());
    }
    res.json({ ok: true, manual: d.method === "upi" });
  } catch (e) { console.error(e); res.status(500).json({ error: "Refund failed. Check the Razorpay dashboard." }); }
});

app.post("/api/admin/refunds/:id/reject", auth, isAdmin, async (req, res) => {
  const oref = db.collection("orders").doc(req.params.id);
  const o = await oref.get();
  if (!o.exists || o.data().status !== "refund_requested") return res.status(400).json({ error: "Not waiting for a refund." });
  await oref.update({ status: "paid", refundRejected: true });
  res.json({ ok: true });
});

/* ---------- manual UPI payments (you confirm each one in /admin) ---------- */
app.post("/api/upi/order", auth, async (req, res) => {
  try {
    const { type, id } = req.body || {};
    let rs, days = 0;
    if (type === "plan" && PLANS[id]) { rs = PLANS[id].rs; days = PLANS[id].days; }
    else if (type === "test" && TEST_KEY.test(id || "")) { rs = TEST_RS; }
    else return res.status(400).json({ error: "Unknown item." });
    const ref = "CMP" + crypto.randomInt(100000, 999999);
    await db.collection("orders").doc("upi_" + ref).set({ uid: req.user.uid, type, id, days, amount: rs * 100, method: "upi", ref, status: "awaiting_payment", at: Date.now() });
    res.json({ ref, amount: rs });
  } catch (e) { console.error(e); res.status(500).json({ error: "Could not start the payment." }); }
});

app.post("/api/upi/submit", auth, async (req, res) => {
  const ref = String((req.body || {}).ref || "");
  const utr = String((req.body || {}).utr || "").trim();
  if (!/^\d{12}$/.test(utr)) return res.status(400).json({ error: "Enter the 12-digit UTR number." });
  const oref = db.collection("orders").doc("upi_" + ref);
  try {
    await db.runTransaction(async (t) => {
      const o = await t.get(oref);
      if (!o.exists || o.data().uid !== req.user.uid || o.data().status !== "awaiting_payment") throw Object.assign(new Error("bad"), { code: "bad" });
      const uref = db.collection("utrs").doc(utr);
      if ((await t.get(uref)).exists) throw Object.assign(new Error("used"), { code: "used" });
      t.set(uref, { oid: oref.id, uid: req.user.uid, at: Date.now() }); // one UTR can only be used once
      t.update(oref, { status: "pending_verification", utr, submittedAt: Date.now() });
    });
    res.json({ ok: true });
  } catch (e) {
    if (e.code === "used") return res.status(409).json({ error: "That reference number was already used." });
    if (e.code === "bad") return res.status(400).json({ error: "This payment request is not valid." });
    console.error(e); res.status(500).json({ error: "Could not save your reference number." });
  }
});

app.get("/api/admin/upi", auth, isAdmin, async (req, res) => {
  const s = await db.collection("orders").where("status", "==", "pending_verification").limit(100).get();
  res.json(s.docs.map((d) => ({ oid: d.id, ...d.data() })));
});
app.post("/api/admin/upi/:id/approve", auth, isAdmin, async (req, res) => {
  try {
    const oref = db.collection("orders").doc(req.params.id);
    const o = await oref.get();
    if (!o.exists || o.data().status !== "pending_verification") return res.status(400).json({ error: "Not waiting for confirmation." });
    await grant(req.params.id, "UPI:" + o.data().utr);
    res.json({ ok: true });
  } catch (e) { console.error(e); res.status(500).json({ error: "Could not approve." }); }
});
app.post("/api/admin/upi/:id/reject", auth, isAdmin, async (req, res) => {
  const oref = db.collection("orders").doc(req.params.id);
  const o = await oref.get();
  if (!o.exists || o.data().status !== "pending_verification") return res.status(400).json({ error: "Not waiting for confirmation." });
  await db.collection("utrs").doc(o.data().utr).delete(); // lets the student send a correct number with a new payment
  await oref.update({ status: "rejected", rejectedAt: Date.now() });
  res.json({ ok: true });
});

/* ---------- scores and class rank ---------- */
app.post("/api/score", auth, async (req, res) => {
  try {
    const { testKey, got, tot } = req.body || {};
    if (!TEST_KEY.test(testKey || "") || !(tot > 0 && tot <= 200) || !(got >= 0 && got <= tot)) return res.status(400).json({ error: "Invalid score." });
    const uid = req.user.uid;
    const u = (await db.collection("users").doc(uid).get()).data() || {};
    if (!(u.paid && u.paid[testKey])) return res.status(402).json({ error: "Unlock this test first." });
    const pct = Math.round((got / tot) * 100);
    const cls = (u.profile && u.profile.cls) || "10";
    const sref = db.collection("scores").doc(uid + "_" + testKey.replace(/[^A-Za-z0-9]/g, "_"));
    const cur = await sref.get();
    if (!cur.exists || cur.data().pct < pct) {
      await sref.set({ uid, testKey, cls, pct, got, tot, name: (u.profile && u.profile.username) || "student", at: Date.now() });
    }
    const mine = (await sref.get()).data();
    const base = db.collection("scores").where("testKey", "==", testKey).where("cls", "==", mine.cls);
    const [hi, all, top] = await Promise.all([
      base.where("pct", ">", mine.pct).count().get(),
      base.count().get(),
      base.orderBy("pct", "desc").limit(5).get(),
    ]);
    res.json({
      pct: mine.pct, rank: hi.data().count + 1, total: all.data().count,
      top: top.docs.map((d) => ({ n: d.data().name, p: d.data().pct, me: d.data().uid === uid })),
    });
  } catch (e) { console.error(e); res.status(500).json({ error: "Could not save your score." }); }
});

/* ---------- reviews ---------- */
app.get("/api/reviews", async (req, res) => {
  const s = await db.collection("reviews").orderBy("at", "desc").limit(50).get();
  res.json(s.docs.map((d) => d.data()));
});
app.post("/api/reviews", auth, async (req, res) => {
  const r = Math.round(+(req.body || {}).r);
  const t = String((req.body || {}).t || "").trim().slice(0, 300);
  if (!(r >= 1 && r <= 5) || t.length < 5) return res.status(400).json({ error: "Add a rating and a few words." });
  const u = (await db.collection("users").doc(req.user.uid).get()).data() || {};
  const n = ((u.profile && u.profile.name) || "Student").split(" ")[0].slice(0, 20);
  await db.collection("reviews").doc(req.user.uid).set({ r, t, n, at: Date.now() }); // one review per student
  res.json({ ok: true });
});

app.use(express.static(path.join(__dirname, "public"), { extensions: ["html"] })); // /privacy, /terms, /refund
app.listen(process.env.PORT || 3000, () => console.log("Compass server running"));
