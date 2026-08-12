# Product Requirements Document — Home & Personal Services Marketplace (Nepal)

**Version:** 0.1 (draft for review)
**Status:** Pre-build. Contains 6 unresolved decisions that block engineering — see §16.
**Market:** Kathmandu + Lalitpur, Phase 1
**Author's note:** Sections marked **[PROPOSED]** are recommendations filled in where no answer was given. They need your sign-off before they become requirements. Sections marked **[CONFLICT]** are places where two of your answers cannot both be true.

---

## 1. Product summary

A web marketplace connecting households in Kathmandu Valley with vetted service **businesses** (cleaning companies, repair shops, personal trainers, salons), offering two ways to book:

- **Express** — company-set fixed price, worker auto-assigned, instant booking.
- **Quote** — customer posts a job, multiple providers bid, customer chooses.

Providers pay in **credits**, consumed only when they win work. The platform does not employ workers, supply equipment, or invoice end customers in v1.

**One-line positioning:** Urban Company's convenience for standard jobs, an open bid market for non-standard ones, monetised like Upwork rather than like a staffing agency.

---

## 2. The core contradiction you need to resolve first

**[CONFLICT] You described the business as lead-gen, but specified a fulfilment product.**

You said: *"we sell lead-gen to B2B services"* and *"nothing, just strong action"* as the quality guarantee — that is a lead-gen posture. The platform introduces, the business delivers, the platform is not liable.

But you also said: the company sets fixed prices, the system auto-assigns the worker, prices surge with demand, money moves through eSewa escrow, and the company decides whether a low-rated provider is suspended. Every one of those is a **fulfilment** posture. A pure lead-gen platform does not set the price, does not choose who does the job, and does not hold the customer's money.

This matters because the customer will not perceive a distinction. If your site shows "Deep Clean — Rs 3,500", assigns Sujata, takes the money, and the job is bad, the customer holds *you* responsible, and Nepal's Consumer Protection Act will likely agree. "Nothing, just strong action" is not a survivable policy in that configuration.

**Recommended resolution — split the liability by lane:**

| | Express lane | Quote lane |
|---|---|---|
| Price set by | Platform | Provider bid |
| Worker chosen by | Platform (auto-assign) | Customer |
| Platform posture | **Fulfilment** — you own the outcome | **Lead-gen** — you own the introduction |
| Guarantee | Free redo within 72h, escalation to ops | None; platform mediates, does not compensate |
| Shown to customer | "Booked and backed by [Brand]" | "Quoted directly by [Business Name]" |

This is coherent, it is defensible legally, and it lets you keep both lanes. The cost is that Express jobs need a redo budget — model roughly 3–5% of Express GMV.

**Decision required before build. Everything in §7 and §11 depends on it.**

---

## 3. Users

**Household customer (demand)** — Kathmandu/Lalitpur resident, English-literate, smartphone with browser, pays cash on completion in v1. Wants a reliable person to show up. Note: you answered "businesses who want customer leads" as your first customer — that is your *revenue* customer, not your demand-side user. Both need product; do not let the household user go unowned.

**Provider business (supply, paying customer)** — a registered cleaning/repair/fitness business with its own workers, tools, PAN, and payroll. Buys credits. Cares about lead quality and conversion rate, not app features.

**Provider worker (supply, non-paying user)** — the person who actually arrives. May have limited literacy and a low-end Android phone. Interacts through the provider business's dispatcher in v1, not directly with the platform.

**Ops/admin** — internal. Assigns, reassigns, refunds credits, suspends accounts, arbitrates disputes.

---

## 4. Scope

### In scope — v1
- Customer web app (responsive, mobile-web-first)
- Provider business panel (web)
- Admin/ops console (web)
- Express lane: fixed-price catalogue, auto-assignment
- Quote lane: job posting, bidding, customer selection
- Credit ledger and manual credit top-up
- Government-ID verification for customers (single ID)
- SMS notifications
- English only
- Kathmandu + Lalitpur

### Out of scope — v1
- **Payment gateway integration** (your call) — see §8 for what this forces
- Escrow (depends on payments)
- Native Android/iOS apps
- Nepali language
- Worker-level app
- Insurance products
- Any district outside Kathmandu/Lalitpur

---

## 5. Express lane (fixed price, auto-assign)

**Flow:** Browse catalogue → select service + add-ons → set GPS pin + landmark + ward → pick time slot → confirm → system assigns provider → SMS to both → worker arrives → mark complete → cash paid to worker → both rate.

**Requirements**

| ID | Requirement |
|---|---|
| EX-1 | Catalogue with fixed prices per service/variant, editable in admin without deploy |
| EX-2 | Auto-assignment ranks eligible providers by: proximity → composite quality score → acceptance rate → recent job load (round-robin tiebreak). No provider may be assigned two overlapping slots |
| EX-3 | Assignment must be confirmed by the provider within **10 minutes** or it cascades to the next provider. After 3 failed cascades, ops is alerted and the customer is told the slot is unavailable |
| EX-4 | Provider is charged 10 credits at the moment of **confirmed assignment**, not at job completion |
| EX-5 | Surge multiplier configurable per service and time window (see §5.1) |
| EX-6 | Customer sees the assigned worker's first name, photo, and rating before arrival |

### 5.1 Surge pricing **[PROPOSED — modify]**

You said prices should adjust to demand. Two cautions specific to Nepal:

1. Dashain/Tihar surge on domestic cleaning will read as exploitation of festival households and is exactly the kind of thing that goes viral locally. Recommend a **hard cap of 1.5×**, displayed as "Festival demand +50%" with the reason stated, not as a hidden price change.
2. Surge only helps if it actually pulls supply back. Your workers leave the Valley for the village during Dashain — no multiplier brings them back. Surge here is rationing, not supply recovery. Say so internally so nobody expects it to fix availability.

Also required: **advance festival scheduling**. Let customers book Dashain-week cleaning 3 weeks out at normal price, and let providers commit capacity early. That solves more than surge does.

---

## 6. Quote lane (bidding)

**Flow:** Customer describes job (text + up to 5 photos) → posts → matching providers notified → providers submit price + ETA + note → customer compares → customer accepts one → 10 credits charged to the winner only → job proceeds → cash paid → both rate.

**Requirements**

| ID | Requirement |
|---|---|
| Q-1 | Bidding is **free**. Credits are consumed only on award |
| Q-2 | Bid window closes at the earlier of 12 hours or 5 bids received |
| Q-3 | Customer sees bid amount, business name, rating, jobs completed, and a short note — not contact details |
| Q-4 | Providers cannot see competitors' bid amounts (blind bidding — prevents race-to-the-bottom and collusion) |
| Q-5 | If no bids arrive within 12h, offer the customer the Express lane for the closest matching service |
| Q-6 | Photos are mandatory for repair-category jobs |

**Why Q-1 matters:** charging to bid is the single most hated mechanic on Upwork-style platforms, and it is fatal in a small market where the same 40 providers see every job. Your instinct to charge only on conversion is correct and is a genuine differentiator. Market it explicitly: *"You only pay when you win."*

---

## 7. Credits

| Parameter | Value |
|---|---|
| Who buys | Provider businesses only |
| Signup grant | 50 credits (= 5 jobs) |
| Cost per won job | 10 credits |
| Charged when | Express: on confirmed assignment. Quote: on customer award |
| Expiry | **[PROPOSED]** Free grant expires in 90 days. Purchased credits never expire |
| Refund triggers | Customer no-show, fake/duplicate job, customer cancels <2h before, job cancelled by ops |
| Refund mechanism | Auto-refund on ops-confirmed no-show; provider can raise a claim within 48h |
| Price per credit | **UNRESOLVED — blocks launch.** See §7.1 |

### 7.1 Credit pricing — the calculation you actually need

You deferred this to market study. The market study only needs to answer one question: **what share of job value can you take before providers route around you?**

Work backwards:
- Average Express job value, say Rs 2,500
- Target take rate 12–18% (Urban Company runs ~20–25%, but they supply demand at scale and you won't at first — start lower)
- 10 credits should therefore cost roughly Rs 300–450
- → **~Rs 30–45 per credit**

Sell in packs (500 / 1,000 / 2,500 credits) with volume discount. Do not launch above 18% effective take; you can raise it once providers depend on your lead flow, and you cannot lower it without signalling weakness.

### 7.2 Threshold commission **[CONFLICT — simplify]**

You said: credits for jobs under a set value, credits **plus** commission above a threshold. In v1 you have **no payment integration**, which means you cannot see or collect on job value — the customer pays the worker in cash. A percentage commission you cannot observe or collect is unenforceable.

**Recommendation:** drop commission from v1 entirely. Instead, **scale the credit cost by job value band** — one variable, fully enforceable, same economics:

| Job value band | Credits charged |
|---|---|
| Under Rs 2,000 | 5 |
| Rs 2,000 – 5,000 | 10 |
| Rs 5,000 – 15,000 | 25 |
| Above Rs 15,000 | 50 |

For Express, the band is known because you set the price. For Quote, it is the accepted bid amount. Introduce true % commission in Phase 2 alongside eSewa escrow, when you can actually see the money.

### 7.3 Regulatory flag — read before building the wallet

Selling prepaid credits for cash may classify the balance as a **prepaid payment instrument** under Nepal Rastra Bank's Payment Systems regulations, which could require a PSP licence. This is a real risk, not boilerplate.

**Low-risk alternative that keeps your model intact:** don't sell prepaid credits at all — run **post-paid billing**. Providers accrue credit consumption during the month; you invoice the business at month-end. Credits become a *pricing unit*, not stored value, and the prepaid-instrument question mostly disappears. Since your providers are registered businesses, not individuals, monthly invoicing is normal commercial practice for them and it removes a top-up barrier to trial.

**Action:** get a written opinion from a Nepali corporate lawyer on prepaid vs post-paid before writing wallet code. This is a 2-week lead time item — start it now.

---

## 8. Money flow in v1 (no payment integration)

Since payment integration is out of scope, be explicit about what that actually means, because it is easy to under-plan:

- **Customer → worker:** cash on completion. Platform never touches it. Platform cannot verify job value on Quote jobs beyond the accepted bid.
- **Provider → platform:** manual top-up. Provider transfers to a company bank/eSewa account, uploads a reference, ops credits the account manually in admin. Or post-paid invoice (§7.3, preferred).
- **Escrow:** not possible in v1. Remove it from all customer-facing copy.
- **Consequence:** your only leverage over a provider is the account itself. See §9.

**Admin requirement:** a manual credit-adjustment tool with mandatory reason code and full audit trail, from day one. This will be your most-used ops screen.

---

## 9. Disintermediation defence **[PROPOSED — you asked for a strong solution]**

Your structural advantage is one you may not have noticed: **you contract with businesses, not individual workers.** A registered cleaning company with 12 staff and a PAN number has far more to lose from losing lead flow than a freelance plumber does. Build every defence on that asset.

**Layer 1 — Remove the opportunity**
- No phone numbers exchanged before award. After award, both sides get a **masked number** (Sparrow SMS/Twilio-style relay) valid until 24h after job completion.
- In-app chat with automatic detection and redaction of phone numbers, and of eSewa/Khalti IDs.
- Worker identity shown as first name + photo only.

**Layer 2 — Make on-platform rebooking more attractive than off-platform**
This is the layer that actually works; the others just add friction.
- **Rebook button** on every completed job — one tap, same provider, same slot next week. An off-platform rebooking requires a phone call and negotiation. Convenience beats a 10% cash discount more often than people expect.
- **Recurring subscriptions** (weekly/biweekly cleaning) with a locked-in price. A customer on a subscription has no reason to go around you, and it is your best retention mechanic.
- Loyalty: every 5th booking discounted. Fund it from the credit take.

**Layer 3 — Make on-platform worth paying for**
- Express jobs carry the redo guarantee. Off-platform jobs carry nothing.
- Job history, records, and photo proof live in the account.
- Dispute mediation is available only for on-platform jobs — state this prominently.

**Layer 4 — Detect it**
Instrument these signals and surface them in an admin "leakage watch" queue:
- Customer books provider X once, then never rebooks anyone (churn-after-single-job is the classic pattern)
- Repeated bid → award → "customer cancelled" between the same pair
- Chat messages containing redacted numbers
- A provider's platform volume falling while their reviews mention repeat visits

**Layer 5 — Enforce it**
Tiered and stated in the provider agreement: warning → 100-credit penalty → removal from Express auto-assign rotation (this is the one that hurts) → account suspension. Enforceable because the business's lead flow, credit balance, and public rating all sit inside your account.

**Layer 6 — Price so evasion isn't worth it**
At a 12–15% take rate on a Rs 2,500 job, the provider saves ~Rs 350 by going around you and forfeits access to your entire pipeline. Keep it that way. Take rates above ~25% make leakage rational, and once it becomes normalised in a market this small it does not reverse.

**Realistic expectation:** you will not stop leakage. Target keeping it under 20% of completed jobs and build your unit economics assuming 15–20% leaks.

---

## 10. Trust & safety **[PROPOSED — you asked for a strong solution]**

### 10.1 Identity and vetting
- **Customers:** one government ID (citizenship / licence / passport / national ID), photo upload, verified by ops before first booking. Phone OTP mandatory.
- **Providers:** business registration + PAN + a signed undertaking that all workers sent are ID-verified and trained by the business. The business is contractually liable for its workers' conduct.
- **Workers:** platform stores name + photo + ID number, supplied by the business. Displayed to the customer pre-arrival.

### 10.2 Arrival safety (both sides)
- **"Who's coming" card** — SMS + web card with worker photo, first name, business name, and masked contact, sent 60 minutes before arrival.
- **Share booking** — customer can send a link to a family member showing worker identity and job window.
- **SOS button** on both customer and provider surfaces: alerts ops hotline, pushes location and job details, and notifies a pre-set emergency contact. Staffed during all operating hours — do not ship an SOS button nobody is watching.
- **Check-in / check-out** by the worker (or dispatcher) creates a verifiable timeline.

### 10.3 Gender
- Customers may request a **female worker**; honour it or decline the booking rather than substituting silently. Demand for this in domestic cleaning and personal training will be high, especially from women customers and older households.
- **No jobs assigned to a lone female worker after 19:00 in v1.** Two-person teams or daytime only. Revisit when you can fund transport.
- Providers may decline a household and report it as unsafe **without penalty**. One report triggers ops review; two independent reports blacklist the customer. Workers absorbing harassment to protect their rating is the failure mode to design out.

### 10.4 Caste and ethnicity — hard product rules
- **Do not collect caste anywhere.** No field, no inferred field, no free-text prompt that invites it.
- Display surnames only as an initial. In Nepal a surname signals caste, and full-name display turns your provider list into a caste filter you did not intend to build.
- No customer-side filtering by name, ethnicity, or religion. Filters permitted: service, price, rating, availability, gender, language.
- Caste-based requests or refusals are a **terms violation** for both sides, stated plainly in the agreement, with a report flow. Log and act; do not quietly route around it.

### 10.5 Proof of work
- Before/after photos **mandatory for cleaning and repair**, uploaded by the worker at check-out. This resolves most disputes without arbitration and is your cheapest quality-control tool.

### 10.6 Damage and theft **[PROPOSED]**
You have no insurance in v1 and the provider business is the employer. Therefore:
- Provider agreement makes the business fully liable for worker-caused damage or theft.
- Platform's role: mediate, escalate, and suspend. **Cap any goodwill payment at Rs 5,000 per incident**, funded from a reserve, discretionary, non-precedential. Do not advertise it.
- Report window: 48 hours from job completion, photo evidence required.
- Any theft allegation → immediate provider suspension pending resolution, and ops advises the customer to file a police report. Do not attempt to arbitrate a crime.

---

## 11. Cancellation & no-show **[PROPOSED — you asked for a strong solution]**

With no payment integration you **cannot collect a cancellation fee in v1**. So the penalty currency must be *access*, not money. This works, but only if you enforce it consistently.

**Customer cancels**

| Timing | Consequence |
|---|---|
| >12h before | Free, no record |
| 2–12h before | Recorded strike; provider's credits refunded |
| <2h before | Strike; provider credits refunded; customer sees a warning |
| No-show at door | 2 strikes; provider credits refunded + 5 goodwill credits |

3 strikes in 60 days → account restricted to Quote lane only (no auto-assign privileges). 5 strikes → suspended pending ops call. Reset after 90 clean days.

**Provider cancels**

| Timing | Consequence |
|---|---|
| >12h before | Credits refunded; acceptance-rate hit |
| 2–12h before | Credits forfeited |
| <2h before | Credits forfeited + 10-credit penalty |
| Worker no-show | Credits forfeited + 25-credit penalty + Express rotation suspension for 7 days |

3 provider no-shows in 30 days → removed from Express auto-assign for 30 days. This is the harshest available penalty and should be, because a no-show on a fixed-price auto-assigned booking is a failure the customer attributes directly to you.

**Ops requirement:** every no-show requires an ops confirmation before credits move. Build the queue.

---

## 12. Ratings, reviews, disputes **[PROPOSED]**

### Two-sided, blind
Neither side sees the other's rating until both submit, or 7 days pass. This is the single most effective anti-retaliation mechanic and prevents the mutual-5-star equilibrium.

### Beat rating inflation
Stars alone converge on 4.9 everywhere. Instead:
- Ask **structured yes/no questions**: Arrived on time? Work as described? Would you book them again?
- Publish **"% would rebook"** as the primary public metric. It is harder to inflate and more decision-useful than a star average.
- Any rating ≤3 requires selecting a reason from a fixed list.
- Maintain a separate **internal composite quality score** (rebook % + completion rate + dispute rate + on-time rate + no-show rate) that drives Express auto-assignment ranking. Never show it publicly. Your dispatch logic should not be gameable by review farming.

### Reviews
Public, text optional, tied to a verified completed job. No anonymous reviews. Provider may post one public reply.

### Quality thresholds
You said the company decides. Codify it so it isn't a judgement call each time:

| Composite score | Action |
|---|---|
| ≥4.5 | Priority in Express rotation |
| 4.0–4.5 | Normal |
| 3.5–4.0 | Warning + reduced lead volume |
| 3.0–3.5 | Removed from Express, Quote only |
| <3.0 over 10+ jobs | Suspended |

### Disputes
- Raised within 48h of completion, by either side.
- Evidence: before/after photos, check-in/out timestamps, in-app chat, job spec.
- **Ops arbitrates. First response within 24h, resolution within 72h.**
- Express lane outcomes: free redo, partial goodwill credit, or dismissal.
- Quote lane outcomes: mediation only — you facilitate, the business resolves.
- Decisions are logged and feed the provider's dispute-rate metric.

---

## 13. Product surface — v1 build list

### Customer web app
Signup + OTP + ID upload · service catalogue · GPS pin + landmark + ward capture with saved addresses · Express booking with slots · Quote posting with photos · bid comparison · masked chat · booking status and live-ish tracking · rebook · recurring subscription setup · rating flow · dispute raise · booking history

### Provider business panel
Business onboarding + document upload · credit balance and ledger · top-up request · Express assignment accept/decline (10-min timer) · Quote lead feed with filters · bid submission · worker roster management (name, photo, ID, gender) · job assignment to own workers · check-in/check-out and photo upload · earnings view · ratings dashboard · dispute response

### Admin/ops console
Verification queue (customers, businesses) · live job board with manual reassign · credit adjustments with reason codes · refund/no-show queue · dispute arbitration workspace · provider suspension and score overrides · catalogue and price/surge editor · leakage watch queue · SOS alert board · SMS template management · basic reporting

### Non-functional
- Mobile-web-first, must work on Chrome Android on a 3-year-old device
- Usable on 3G; sub-3s first contentful paint on the booking flow
- Offline: provider panel must queue check-in/check-out and photo uploads locally and sync on reconnect — Kathmandu building interiors have poor coverage
- SMS via a Nepali gateway (Sparrow SMS or similar); budget per-SMS cost into unit economics, it is not free at volume
- Copy in English, but **all strings externalised from day one** so Nepali is a translation job in Phase 2, not a rebuild
- PII (address, phone, ID images) encrypted at rest; ID images access-logged and viewable only by verification role

---

## 14. Metrics

**North star:** completed jobs per week.

**Primary**
- Weekly completed jobs, split Express vs Quote
- 60-day customer repeat rate (target ≥30% — below this the business does not work)
- Credit consumption per active provider per month
- Express fill rate (assigned within 10 min without cascade failure)

**Guardrails**
- Provider no-show rate (<3%)
- Customer cancellation rate (<10%)
- Dispute rate (<2% of jobs)
- Time-to-first-bid on Quote jobs (<2h median)
- Provider 90-day churn (<25%)
- Estimated leakage rate (<20%)

---

## 15. Launch plan **[PROPOSED]**

**Do not launch all categories at once.** Your answers assume cleaning, repair, and personal training simultaneously; that triples your supply-recruitment burden while your demand is at zero, and every category will look empty.

**Phase 0 (weeks 1–4) — supply first**
Sign 15–20 cleaning businesses across Kathmandu + Lalitpur. Free credits, hand-held onboarding, WhatsApp/Viber group for direct feedback. Do not build anything they say they won't use.

**Phase 1 (weeks 5–12) — one category, one lane**
Home cleaning only. Express lane only. Kathmandu + Lalitpur. Manual assignment by ops if needed — do not wait for the algorithm.
**Pilot succeeds if:** 200 completed jobs, ≥30% 60-day repeat rate, <5% no-show, ≥10 providers consuming credits monthly.

**Phase 2 (weeks 13–20)** — add Quote lane, add repair. Add eSewa/Khalti and escrow. Add Nepali language.

**Phase 3** — personal training, salon; Android app; Pokhara.

**Stop conditions — agree these now, in writing, before you are emotionally invested:**
- 60-day repeat rate below 15% after 300 jobs → the product isn't retaining; do not scale it
- Providers refuse to pay for credits after the free grant → no business model
- Leakage above 40% of jobs → the take rate is uncollectible
- CAC exceeds 3× contribution margin per customer with no downward trend after 6 months

---

## 16. Unresolved — these block engineering

| # | Question | Blocks | Owner |
|---|---|---|---|
| 1 | Lead-gen or fulfilment per lane? (§2) | Liability, guarantee, copy, T&Cs | Founder |
| 2 | Prepaid credits or post-paid billing? (§7.3) | Wallet architecture, NRB exposure | Founder + lawyer |
| 3 | Price per credit (§7.1) | Pricing page, provider pitch | Founder + market study |
| 4 | Sign off cancellation strike model? (§11) | Ops tooling, T&Cs | Founder |
| 5 | Who staffs SOS and dispute SLAs, in what hours? (§10, §12) | Ops hiring — cannot launch without | Founder |
| 6 | Company registration and consumer-protection posture | Everything | Lawyer |

**Also unanswered and needed before a business plan exists** (not build-blocking, but investor-blocking): provider weekly earnings expectation, utilisation target, CAC by channel, average order value by service, contribution margin, runway.

---

## 17. Top risks

| Risk | Severity | Mitigation |
|---|---|---|
| Cold start — no demand means providers burn 50 free credits, see nothing, and leave | **Critical** | Narrow to one category; hand-generate the first 200 bookings; do not onboard providers faster than you can feed them |
| Leakage in a cash market with no escrow | **High** | §9, all six layers; keep take rate ≤18% |
| NRB prepaid-instrument exposure | **High** | Post-paid billing; legal opinion before wallet build |
| "Nothing" as a guarantee on auto-assigned fixed-price jobs | **High** | Split liability by lane (§2); fund an Express redo budget |
| Safety incident in a customer's home | **High** | §10; business-level contractual liability; SOS actually staffed |
| Building 3 surfaces + 2 lanes + credits before validating any of it | **Medium** | Phase 1 = Express + cleaning only; manual ops behind the scenes |
| Dashain/Tihar supply collapse mid-pilot | **Medium** | Advance booking; plan the pilot window around the festival calendar |

---

## Appendix — what changed from your answers, and why

| Your answer | Change | Reason |
|---|---|---|
| "Lead-gen" + fixed price + auto-assign + escrow | Split liability by lane | The two are incompatible; §2 |
| "Nothing" as guarantee | Free redo on Express only | You cannot auto-assign a worker and disclaim the outcome |
| Credits + commission above a threshold | Value-banded credits instead | No payment integration means % commission is uncollectible in v1 |
| "Escrow through eSewa" | Deferred to Phase 2 | Escrow requires the payment integration you scoped out |
| Prepaid credits sold for cash | Post-paid billing recommended | NRB prepaid-instrument risk; §7.3 |
| Refund credits when a bid is lost | Never charge for bidding at all | Cleaner, and a real differentiator vs Upwork |
| All services at launch | Cleaning only in Phase 1 | Three categories triples supply cost at zero demand |
