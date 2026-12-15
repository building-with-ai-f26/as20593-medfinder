# Sponsor Memo: MedFinder

**To:** Professor Grewell · **From:** Anirudh Nagaraj · **Date:** December 15, 2026
**Product:** [Product page](https://building-with-ai-f26.github.io/as20593-medfinder/) · [Live app](https://building-with-ai-f26.github.io/as20593-medfinder/prototype/)

## My call: Pause

MedFinder works as a prototype. A patient types a medicine or uploads a prescription. The app finds an Indian equivalent that matches on ingredient, salt, strength, form, and release, and shows the 90-day landed cost from the pharmacy's own page. On a live Lipitor 20 mg search, Atorva 20 was ₹923.58 (about $11) for 90 days. Each search costs about $0.007, and the whole course cost about $0.30 in model calls and 13 logged hours. I'm pausing it anyway. The problems that stop it from being a real product aren't AI problems, and I don't see a version of it that is worth building right now.

## Why I'm pausing

**AI is not the limit.** The models read prescriptions, run the chat, and find pharmacy pages, and code makes every match decision. The eval failures were fixed in code. A better model would not change this call.

**It's a highly regulated industry with a high chance of a lawsuit.** Prescription drugs are among the most tightly regulated products there are. An app that points US patients to medicine from another country is exposed if a patient is harmed, a product is fake or substandard, or a shipment breaks import rules. The pharmacies it links to deliver within India, so the "landed cost" assumes a route that may not be legal. A disclaimer is not enough to carry that risk.

**The math leaves out tariffs.** The landed cost covers the pack price and shipping. It doesn't include tariffs or customs duty, and US trade policy on imported medicine keeps changing. The saving that makes the app worth using could shrink or disappear.

**It's easy to copy.** The search, the match, and the landed-cost math took 13 hours to build. Muse could potentially do the same thing, so the search on its own isn't a product.

**The parts that would make it special don't fit the mission:**
- **Shared seller ratings.** Built on a branch, not merged. Useful, but only once there are many real buyers, and there can't be until the legal question is settled.
- **Caregiver management**, so adult children can manage a parent's or grandparent's medicines. Designed in PRD v5. It means accounts and shared health data, which adds risk to a product that is already exposed.
- **Trusted doctors, local or global, prescribing what the app suggests.** This is the one that would make it legitimate, and it's the one I won't build. Doctors who prescribe whatever the app recommends recreate the medical-sales incentive MedFinder was meant to get around. It is in no one's best interest to pursue that.

## What would need to change to restart

- **Regulation and guardrails:** clear rules on when a US patient may import a prescription medicine for personal use, and on who is liable when a comparison tool links to a foreign seller.
- **Tariffs:** a stable duty on imported medicine that can be priced into the landed cost.
- **A prescription path with no sales incentive:** a way to get an Indian equivalent prescribed where no one gains from what is prescribed.
- **Expertise:** a pharmacist, to judge which swaps are safe (narrow-therapeutic-index drugs like levothyroxine may not be), and a health-law expert on FDA import rules.

## While it's paused

The code, the tests, the Build 4 eval kit, and the product page stay in the repo. Hosting costs $0 (Render free tier and GitHub Pages). Every OpenRouter key has a $10 monthly cap, and actual use is a few cents a month. Claude Pro ($20/mo) is the only fixed cost, and I use it for other work. Session replay stays off, and PostHog never receives medicine, dose, or chat text. What I'm taking from this: the hard part of a health product is permission and trust, not intelligence. The 10-case eval and the "check the page, not the model" rule will carry over to whatever I build next.
