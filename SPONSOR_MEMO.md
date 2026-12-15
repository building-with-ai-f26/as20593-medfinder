# Sponsor Memo: MedFinder

**To:** Professor Grewell · **From:** Anirudh Nagaraj · **Date:** December 15, 2026
**Product:** [Product page](https://building-with-ai-f26.github.io/as20593-medfinder/) · [Live app](https://building-with-ai-f26.github.io/as20593-medfinder/prototype/)

## My call: Continue, with a narrower next step

MedFinder works. A patient types a medicine or uploads a prescription. The app finds an Indian equivalent that matches on ingredient, salt, strength, form, and release, and shows the 90-day landed cost next to the US price. On a live Lipitor 20 mg search, Atorva 20 was ₹923.58 (about $11) for 90 days, read from the pharmacy's own page. Each run costs under a cent. What stops it from being a real product is not AI. People can't legally and reliably get the medicine, and I have only one outside user. For the next 3 months I want to keep the price check, keep ordering out, and find out whether people act on the result.

## What I realistically need

**Not more intelligence.** The model does three narrow jobs: it reads the prescription, runs the chat intake, and finds candidate pharmacy pages. Code makes every decision. RxNorm names the drug, `match.js` decides the match, and the price, stock, strength, and release are read from the pharmacy's own page. A smarter model would not fix my failures. The Build 4 eval failures came from a stale deploy, trusting the model's label instead of the page, and taking RxNorm's first entry. All three were fixed in code. What I need is a dependable source of listings, such as a pharmacy feed or API, in place of a web search. That would also cut most of the variable cost.

**Fixed costs (3 months):**

| Item | Cost |
|---|---|
| Claude Pro (coding agent) | $20/mo → $60 |
| Render hosting (free tier today, sleeps when idle; the Starter plan stops the ~1-minute cold start) | $0, or about $7/mo → $21 |
| Domain (optional) | about $12/yr |
| GitHub Pages, Supabase free tier, PostHog free tier, RxNorm | $0 |
| **Total** | **$60 to about $93** |

**Variable cost per completed search: about $0.007.** The seller search (`perplexity/sonar`) is $0.0055–0.0058, or about $0.012 when it retries. Chat intake is about 4 turns at $0.0003 each (`gemini-3.1-flash-lite`). A prescription read is $0.0004–0.0008. On four fake prescriptions, flash-lite read all nine medicines and strengths correctly, so it is good enough. 100 users doing 2 searches a month comes to about $1.40–$2.80. The $10 monthly cap on every OpenRouter key covers roughly 800–1,400 searches. Total model spend for the whole course was about $0.30. I logged 13 hours.

**Domain expertise:**
- **A pharmacist.** My five-point rule checks that two products are the same on paper. It doesn't know whether an Indian brand is a safe swap. Narrow-therapeutic-index drugs like levothyroxine (Synthroid) may need a doctor's sign-off on any brand change. I need a pharmacist to review the rule and the blocked list, and to say which drugs the app should refuse.
- **An FDA import / health-law expert.** The pharmacies I link to deliver within India. The FDA's personal-importation policy is narrow, and most of these drugs are sold in the US. I need to know what the app may legally show, link to, or suggest. This decides whether "landed cost" can become an order.

**Stakeholder meetings:** I'd like introductions to a pharmacist (for example, from NYU Langone or a pharmacy school) and a health-law faculty member who knows FDA import rules.

## Risks and the next 30 days

- **The models disappear.** OpenRouter retired my prescription model without warning on December 6. I'll add a daily check that the live reader still answers.
- **Deploys are manual.** Render's auto-deploy doesn't fire, so after every merge I deploy by hand and confirm the commit on `/health`.
- **Weak evidence of real use.** I'll run the 10-case eval on the live app for an after score, and get 5 unassisted users on fake prescriptions. Then I'll check PostHog for whether they click through to a seller.
- **Health data.** Accounts and caregivers (designed in PRD v5) wait until the legal answer is in. PostHog never receives medicine, dose, or chat text, and session replay stays off.

If the lawyer says patients can't legally use the result, I'll pivot to the outside reviewer's ask: compare US options, such as local pharmacies and discount programs, with the same match rules.
