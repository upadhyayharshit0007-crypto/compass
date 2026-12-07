// Switches Compass from demo mode to real login (Firebase) and real payments (Razorpay).
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth, onAuthStateChanged, signOut, GoogleAuthProvider, signInWithPopup,
  RecaptchaVerifier, signInWithPhoneNumber, signInWithEmailAndPassword, createUserWithEmailAndPassword,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";

const W = window;
const cfg = await fetch("/api/config").then((r) => r.json());
const auth = getAuth(initializeApp(cfg.firebase));
W.REALMODE = true;
W.RAZORPAY_ON = !!cfg.razorpayKeyId; // false = UPI only
if (cfg.upi) W.UPI = cfg.upi;

async function api(path, opt = {}) {
  const token = auth.currentUser ? await auth.currentUser.getIdToken() : "";
  const r = await fetch("/api" + path, {
    ...opt,
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + token, ...(opt.headers || {}) },
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || "Request failed"), { status: r.status });
  return j;
}

/* ---------------- login ---------------- */
const msg = (t) => { const m = W.$("lm"); if (m) m.textContent = t; };
const nice = (e) => ({
  "auth/invalid-credential": "Wrong email or password.",
  "auth/wrong-password": "Wrong email or password.",
  "auth/user-not-found": "No account with this email. Tap Create account.",
  "auth/email-already-in-use": "This email already has an account. Tap Sign in.",
  "auth/weak-password": "Use at least 6 characters for the password.",
  "auth/invalid-phone-number": "Enter a valid mobile number.",
  "auth/invalid-verification-code": "That code is not correct.",
  "auth/too-many-requests": "Too many tries. Please wait a few minutes.",
  "auth/popup-closed-by-user": "Google sign-in was closed.",
}[e.code] || "Something went wrong. Please try again.");
const run = (fn) => Promise.resolve().then(fn).catch((e) => msg(nice(e)));

W.step1 = function () {
  W.$("lg").innerHTML =
    '<button class="btn w" id="bg"><b style="color:#4285F4;font-size:20px">G</b> Continue with Google</button>' +
    '<div class="or">or use email or phone</div>' +
    '<input class="fld" id="ct" placeholder="' + (cfg.phone ? "Email or 10-digit mobile number" : "Email address") + '" autocomplete="username">' +
    '<div class="msg" id="lm"></div><button class="btn" id="bo">Continue</button><div id="rc"></div>';
  W.$("bg").onclick = () => run(() => signInWithPopup(auth, new GoogleAuthProvider()));
  W.$("bo").onclick = () => {
    const v = W.$("ct").value.trim();
    if (/^[6-9]\d{9}$/.test(v)) { if (cfg.phone) phoneStep(v); else msg("Phone login is not turned on yet. Please use Google or email."); }
    else if (/^\S+@\S+\.\S+$/.test(v)) emailStep(v);
    else msg("Enter a valid email or 10-digit mobile number.");
  };
};

function phoneStep(v) {
  run(async () => {
    const verifier = new RecaptchaVerifier(auth, "rc", { size: "invisible" });
    try {
      const conf = await signInWithPhoneNumber(auth, "+91" + v, verifier);
      W.$("lg").innerHTML =
        '<p class="s">We sent a 6-digit code to +91 ' + v + '.</p><input class="fld" id="otp" inputmode="numeric" maxlength="6" placeholder="6-digit OTP">' +
        '<div class="msg" id="lm"></div><button class="btn" id="bv">Verify and continue</button><button class="btn o" id="bb">Change number</button>';
      W.$("bv").onclick = () => run(() => conf.confirm(W.$("otp").value.trim()));
      W.$("bb").onclick = W.step1;
    } catch (e) { try { verifier.clear(); } catch (x) {} throw e; }
  });
}

function emailStep(v) {
  W.$("lg").innerHTML =
    '<p class="s">' + v.replace(/[<>&"]/g, "") + '</p><input class="fld" id="pw" type="password" placeholder="Password (6+ characters)" autocomplete="current-password">' +
    '<div class="msg" id="lm"></div><button class="btn" id="bs">Sign in</button><button class="btn o" id="bc">Create account</button><button class="btn o" id="bb">Change email</button>';
  W.$("bs").onclick = () => run(() => signInWithEmailAndPassword(auth, v, W.$("pw").value));
  W.$("bc").onclick = () => run(() => createUserWithEmailAndPassword(auth, v, W.$("pw").value));
  W.$("bb").onclick = W.step1;
}

document.addEventListener("click", (e) => { if (e.target.closest("[data-lo]")) signOut(auth); }, true);

onAuthStateChanged(auth, async (user) => {
  if (!user) { W.U = null; W.applyTheme(); W.viewLogin(); return; }
  const via = user.email || user.phoneNumber || "Google";
  try {
    const me = await api("/me");
    W.U = Object.assign({ via }, me.profile || {}, { plus: me.plus || false, plusEnd: me.plusEnd || 0, paid: me.paid || {} });
    if (me.profile) { W.U.done = true; W.toHome(); } else W.viewProfile();
  } catch (e) { W.U = { via }; W.viewProfile(); }
});

/* ---------------- profile sync (replaces browser-only saving) ---------------- */
let timer;
async function syncNow() {
  const u = W.U;
  if (!u || !u.done) return;
  try {
    await api("/profile", { method: "POST", body: JSON.stringify({
      name: u.name, username: u.username, dob: u.dob, year: u.year, subs: u.subs, theme: u.theme, photo: u.photo,
      examDate: u.examDate, streak: u.streak, best: u.best, last: u.last, hist: u.hist, fc: u.fc, pd: u.pd, cs: u.cs, plan: u.plan,
    }) });
  } catch (e) {
    if (e.status === 409) { alert("That username is already taken. Please choose another."); u.done = false; W.viewProfile(); }
    else console.warn(e);
  }
}
W.save = function () { clearTimeout(timer); timer = setTimeout(syncNow, 500); };

/* ---------------- payments ---------------- */
function loadRazorpay() {
  return new Promise((ok, no) => {
    if (W.Razorpay) return ok();
    const s = document.createElement("script");
    s.src = "https://checkout.razorpay.com/v1/checkout.js";
    s.onload = ok; s.onerror = () => no(new Error("Could not load the payment window."));
    document.head.appendChild(s);
  });
}
async function checkout(item, title, done) {
  try {
    await loadRazorpay();
    const o = await api("/order", { method: "POST", body: JSON.stringify(item) });
    const rz = new W.Razorpay({
      key: cfg.razorpayKeyId, amount: o.amount, currency: o.currency, order_id: o.orderId,
      name: "Compass", description: title, theme: { color: "#5B1226" },
      prefill: { name: W.U.name || "", email: auth.currentUser.email || "", contact: auth.currentUser.phoneNumber || "" },
      handler: async (r) => {
        try { done(await api("/verify", { method: "POST", body: JSON.stringify(r) })); }
        catch (e) { alert("We received your payment but could not confirm it yet. If it does not unlock within a minute, contact the help desk."); }
      },
    });
    rz.on("payment.failed", () => alert("The payment failed. Please try again."));
    rz.open();
  } catch (e) { alert(e.message || "Could not start the payment."); }
}
W.buyPlus = () => {
  const x = W.PLANS[W.SEL];
  W.chooseMethod({ type: "plan", id: W.SEL }, "Compass Plus · " + x.n, x.p, () =>
    checkout({ type: "plan", id: W.SEL }, "Compass Plus (" + x.n + ")", (v) => { W.U.plus = v.plus; W.U.plusEnd = v.plusEnd; W.pageUpgrade(); }));
};
W.pay = (key) => W.chooseMethod({ type: "test", id: key }, "Test: " + key, 10, () =>
  checkout({ type: "test", id: key }, "Test: " + key, (v) => { W.U.paid = v.paid || {}; W.startTest(key); }));
W.UPIAPI = {
  create: (item, amt, cb) => api("/upi/order", { method: "POST", body: JSON.stringify(item) }).then((r) => cb(r.ref)).catch((e) => alert(e.message)),
  submit: (ref, utr, item, title, amt, cb) => api("/upi/submit", { method: "POST", body: JSON.stringify({ ref, utr }) }).then(cb).catch((e) => alert(e.message)),
};

/* ---------------- ranks and reviews ---------------- */
W.ONSCORE = async (c, T) => {
  try {
    const r = await api("/score", { method: "POST", body: JSON.stringify({ testKey: T.key, got: c.got, tot: c.tot }) });
    W.RANKINFO = { k: T.title, rank: r.rank, total: r.total, top: r.top };
    W.result();
  } catch (e) { console.warn(e); }
};
W.RV = {
  list: (cb) => fetch("/api/reviews").then((r) => r.json()).then(cb).catch(() => cb([])),
  add: (r, cb) => api("/reviews", { method: "POST", body: JSON.stringify({ r: r.r, t: r.t }) }).then(cb).catch((e) => alert(e.message)),
};
W.ORD = {
  list: (cb) => api("/orders").then(cb).catch(() => cb([])),
  refund: (id, reason, cb) => api("/refund", { method: "POST", body: JSON.stringify({ orderId: id, reason }) }).then(cb).catch((e) => alert(e.message)),
};
