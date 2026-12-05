# Compass: real login, real payments, refunds and policies

This folder turns the Compass demo into a working website: Firebase login (Google, phone OTP, email and password), Razorpay payments (Compass Plus monthly/yearly and Rs 10 tests), a refund system, real class ranks, real reviews, and the Privacy, Terms and Refund pages.

## 1. Firebase (login and database)
1. Create a project at console.firebase.google.com.
2. Authentication > Sign-in method: enable **Google** and **Email/Password**. (Phone OTP is optional, needs the paid Blaze plan, and stays off until you set `PHONE_LOGIN=on`.)
3. Authentication > Settings > Authorized domains: add your live domain (and `localhost` for testing).
4. Build > Firestore Database: create a database.
5. Deploy the rules and index: `firebase deploy --only firestore` (uses `firestore.rules` and `firestore.indexes.json`).
6. Project settings > Service accounts > **Generate new private key**. Put the JSON on one line in `FIREBASE_SERVICE_ACCOUNT`.
7. Project settings > Your apps > add a **Web app**. Put its config on one line in `FIREBASE_WEB_CONFIG`.

## 2. Payments
You can use **UPI only** (no business paperwork needed), **Razorpay only**, or both.

### 2a. UPI (start here)
1. Set `UPI_ID` and `UPI_NAME` in `.env`. Leave the Razorpay lines empty.
2. A student taps Unlock or Upgrade, scans the QR (or taps Open UPI app), pays, then types the 12-digit UTR number from their UPI app.
3. The payment shows as "Waiting for confirmation". You open `https://YOUR-DOMAIN/admin`, check your UPI app for a payment with the same UTR and amount, and tap **Approve**. The plan or test then unlocks.
4. Each UTR number can be used only once. If you tap Reject, the student must pay again with a new request.
5. Refunds for UPI payments: approving a refund request in /admin removes the access, and you send the money back from your UPI app yourself.
6. Limits to know: a personal UPI ID has daily and per-transaction limits, and you must check every payment by hand. Selling to the public usually needs a registered business bank account, and banks may flag a personal ID that receives many payments. For anything beyond a pilot, move to Razorpay.

### 2b. Razorpay (instant unlock and automatic refunds)
1. Create an account at razorpay.com and copy the **Test mode** Key Id and Key Secret into `.env`.
2. Settings > Webhooks > add `https://YOUR-DOMAIN/api/webhook`, choose the events **order.paid** and **payment.captured**, and set a secret. Put the same secret in `RAZORPAY_WEBHOOK_SECRET`.
3. Test with Razorpay's test cards and UPI. When everything works, complete KYC, switch to **Live** keys and update `.env`.

## 3. Run it on your computer
```
cp .env.example .env     # fill in the values
npm install
npm start                # open http://localhost:3000
```

## 4. Put it live on the internet (example: Render)
1. Create a free GitHub account and upload this folder as a new repository (do NOT upload your `.env` file).
2. Create an account at render.com > **New** > **Web Service** > connect that repository.
3. Runtime: Node. Build command: `npm install`. Start command: `npm start`.
4. Under **Environment**, add every variable from `.env.example` with your real values.
5. Click **Deploy**. Render gives you an https address such as `https://compass.onrender.com`.
6. Add that domain to Firebase > Authentication > Authorized domains, and set the webhook URL in Razorpay to `https://YOUR-ADDRESS/api/webhook`.
7. For your own domain (for example compass.in): buy it, then in Render open Settings > Custom Domains and follow the DNS steps. Add the new domain to Firebase as well.
Railway, a VPS or any Node host works the same way. Razorpay live mode needs HTTPS.

## 5. Policies (Privacy, Terms, Refund)
- The pages exist inside the app (login screen, profile, dashboard footer) and as public pages at `/privacy`, `/terms` and `/refund`. Razorpay asks for these public links.
- **Fill in your details:** search for `[your business name]`, `[your support email]` and `[your city]` and replace them. In the app they are in the `BIZ` line near the end of `public/index.html`. In the public pages they are in `public/privacy.html`, `terms.html` and `refund.html`.
- The wording is a sensible starting point, not legal advice. Have a lawyer read it, especially the parts about students under 18 and parent consent.
- New students must tick a consent box before they can finish signing up, and the server records the time of the first save.

## 6. Refunds
- A student opens Profile > Payments and refunds and taps Request refund. Plan refunds are only accepted within 7 days of payment.
- You open `https://YOUR-DOMAIN/admin`, sign in with Google (your id must be in `ADMIN_UIDS`) and tap **Approve and refund** or **Reject**.
- Approving sends the money back through Razorpay to the student's original payment method and removes the plan days or test unlock. Banks usually show the money in 5 to 7 working days.
- To change the rules (for example 3 days instead of 7), edit the `/api/refund` code in `server.js` and the Refund Policy text.

## 7. Prices
Edit `PLANS` and `TEST_RS` at the top of `server.js`. The browser never decides the price.

## Before you launch
- **Ranks:** scores are sent by the student's browser, so a determined student could fake one. Before ranks matter (prizes, public toppers), move answer checking to the server.
- **Still stored only in the browser:** help desk tickets, mentor requests and live-class reminders. Add endpoints for them once you have people to answer them.
- **Real content:** only Maths Set 1 has test questions, and the notes, videos, papers and NCERT solutions lists show "Coming soon" until you add links in the `LINKS` list or your own content. NCERT textbooks and solutions belong to their owners, so link to official sources or write your own.
- **AI features** (doubt solver, checking written answers) need an Anthropic API key on the server. They are not included here.
- **Costs:** Google and email login, and the database at small scale, work on Firebase's free Spark plan. Phone OTP needs the Blaze (pay as you go) plan and is billed per SMS, so it is off by default. Razorpay charges a fee on each payment.
- **Not tested with real keys:** this code was written and syntax-checked here, but I could not run it against Firebase or Razorpay. Test every flow in Razorpay Test mode first, including a refund.
