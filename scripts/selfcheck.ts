// Self-check for the two pieces of pure logic that decide what the team sees.
// Both were added to replace prompt-only guards, so they need to actually hold.
//
//   node --experimental-strip-types scripts/selfcheck.ts
//
// No test framework on purpose: these are asserts over pure functions.

import assert from "node:assert/strict";
import { parsedCount, requestedCount, unbounded, DEFAULT_COUNT, MAX_COUNT } from "../src/lib/count.ts";
import { disqualify, provinceFromRequest, grounded, type ApolloOrg } from "../src/lib/apollo.ts";
import { salvageObjects, pluck } from "../src/lib/llm.ts";
import { nameMatchesDomain, companyKey } from "../src/lib/apollo.ts";
import { baseName, companyEmails, emailBelongsTo, extractPeople, isBannedHost, isComplaintInbox, pickEmail, rankUrls } from "../src/lib/firecrawl.ts";
import { greet, isRoleInbox, lint, projectNames } from "../src/lib/email-lint.ts";
import { ENACTUS_ORG, ENACTUS_PROJECTS } from "../src/lib/enactus.ts";
import { logoUrl, monogram } from "../src/lib/logo.ts";
import {
  DEFAULT_CAP_CAD,
  budgetStopMessage,
  capCad,
  exaSearchCostUsd,
  openRouterCostUsd,
  overBudget,
  priceFor,
  tokensFromChars,
  toCad,
  billingMonth,
  EXA_SEARCH_USD,
  OPENROUTER_PRICES,
  exaContentsCostUsd,
  EXA_CONTENTS_PAGE_USD,
} from "../src/lib/budget.ts";
import { setClause } from "../src/lib/db.ts";
import { applyEvent, newTurn, takeLines, type RunTurn } from "../src/lib/run-events.ts";
import { nextAction, quietDaysFor } from "../src/lib/next-action.ts";
import { amountQuestion, inKindQuestion, parseAmount } from "../src/lib/amount.ts";
import { csvCell, toCsv } from "../src/lib/csv.ts";
import { boardLines, facets, filterLeads, industryFacets, industryMatches, matchesQuery, personKey, sortLeads } from "../src/lib/table.ts";
import { companyPoints, contactPoints, isBranchAddress, isDecisionInbox, isGenericInbox, isPersonalEmail, namesLocalOutlet, scoreLead, boardOrderFor, WEIGHTS } from "../src/lib/score.ts";
import { actorKey, buildScoreboard, civilDate, monthOf, sent, weekStartOf, type ScoreEvent } from "../src/lib/scoreboard.ts";
import { winMessage } from "../src/lib/slack.ts";
import { looksConversational } from "../src/lib/intent.ts";
import { reasoningFor } from "../src/lib/reasoning.ts";
import { interleave, partition } from "../src/lib/funnel.ts";
import { costPerLead, newTrace, note, traceSummary } from "../src/lib/trace.ts";
import { RESUME_VERSION, isResumable, shouldHandOff } from "../src/lib/resume.ts";
import { FIRECRAWL_CREDITS_PER_LOOKUP, firecrawlCreditUsd, firecrawlLookupCostUsd } from "../src/lib/budget.ts";
import { baseNameOf, entityKey, localityOf, sameCompany } from "../src/lib/entity.ts";
import { canonicalName, nameKey } from "../src/lib/people.ts";
import { applyEvent as applyRunEvent } from "../src/lib/run-events.ts";
import {
  HARD_EXCLUSIONS,
  PROMO_SUPPLIER,
  STOREFRONT,
  WRONG_SIDE,
  analystSystemPrompt,
  isMembershipName,
  raisesOwnFunds,
  isOwnOrganisation,
  planPrompt,
} from "../src/lib/targeting.ts";

let checks = 0;
const eq = (actual: unknown, expected: unknown, msg: string) => {
  assert.deepEqual(actual, expected, `${msg}\n  got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
  checks++;
};
// For assertions whose failure message reads better as a sentence than as a
// pair of values. Counts toward the total; assert.ok on its own does not.
const ok = (actual: unknown, msg: string) => {
  assert.ok(actual, msg);
  checks++;
};

// ── requestedCount ────────────────────────────────────────────────────────
eq(requestedCount("give me 10 leads from Burnaby"), 10, "digits + noun");
eq(requestedCount("find 15 more sponsors near SFU"), 15, "filler word between");
eq(requestedCount("get me twenty companies in tech"), 20, "number word");
eq(requestedCount("I need three good local businesses"), 3, "two fillers");
eq(requestedCount("find 8 potential sponsors"), 8, "single filler");
eq(requestedCount("Give Me 12 LEADS"), 12, "case insensitive");

// The four phrasings that silently lost their count in production on 2026-08-15.
// Each one asked for a number and the app quietly targeted DEFAULT_COUNT instead,
// because the gap word ("construction", "engineering", "tech") was not on the
// old allowlist. These are the regression that matters.
eq(requestedCount("find 10 construction companies in Maple Ridge"), 10, "industry word between number and noun");
eq(requestedCount("give me 10 engineering firms in North Vancouver"), 10, "firms is a count noun");
eq(requestedCount("find me 10 tech companies near SFU Burnaby"), 10, "tech companies");
eq(requestedCount("find me 3 food and beverage companies in Richmond"), 3, "three-word gap");
eq(requestedCount("give me 12 local manufacturing businesses"), 12, "two gap words");
eq(requestedCount("find 8 packaging suppliers in Delta"), 8, "suppliers is a count noun");
eq(requestedCount("get me five marketing agencies downtown"), 5, "number word + gap");

// No count present -> fall back, never guess.
eq(requestedCount("find sponsors in Burnaby"), DEFAULT_COUNT, "no number");
eq(requestedCount("who should we talk to about Alara?"), DEFAULT_COUNT, "question form");

// Digits that are not counts must not be read as one.
eq(requestedCount("companies in the top 5% by revenue"), DEFAULT_COUNT, "percentage is not a count");
eq(requestedCount("sponsors open until 10 pm"), DEFAULT_COUNT, "time is not a count");
eq(requestedCount("firms founded after 2010"), DEFAULT_COUNT, "year is not a count");
// The gap is five words wide, so these are the cases holding it open. Every one
// of them puts a real count noun downstream of a number that is measuring
// something else -- widen the gap again without these and the parser starts
// answering "7" to "open 7 days a week".
eq(requestedCount("open 7 days a week local businesses"), DEFAULT_COUNT, "days is a unit, not a count");
eq(requestedCount("find sponsors within 20 km of campus that are good companies"), DEFAULT_COUNT, "km is a unit");
eq(requestedCount("we raised 500 dollars last year, find sponsors"), DEFAULT_COUNT, "dollars is a unit");
eq(requestedCount("companies with 50 employees that are local firms"), DEFAULT_COUNT, "employees is a unit");
// Four- and five-word gaps: the production prompt that ran as 6 was the first.
eq(requestedCount("find me 10 local print and coffee shops near SFU Burnaby"), 10, "four-word gap");
eq(requestedCount("get me 12 small and medium sized manufacturing businesses"), 12, "five-word gap");
eq(requestedCount("find 8 family owned local hardware stores"), 8, "four-word gap, stores");
// The unit guard checks the first word only, so a unit LATER in the sentence
// must not suppress a count that parsed correctly at the front.
eq(requestedCount("find 10 companies with 50 employees"), 10, "unit later in sentence still counts");

// Clamped both ends so one typo cannot fan out into a 500-lead run.
eq(requestedCount("give me 900 leads"), MAX_COUNT, "clamped to max");
eq(requestedCount("give me 0 leads"), 1, "clamped to min");

// parsedCount is the UNCLAMPED ask, and exists so the clamp can be reported.
// A real prompt ("find me 50 leads in burnaby") used to come back through
// requestedCount as 25, and the shortfall line then told the volunteer they had
// asked for 25 -- the cap quoting itself as the request.
eq(parsedCount("find me 50 leads in burnaby"), 50, "parsedCount does not clamp");
eq(parsedCount("give me 900 leads"), 900, "parsedCount keeps an absurd ask intact");
eq(parsedCount("find sponsors in Burnaby"), null, "no number means null, not a default");
eq(parsedCount("sponsors open until 10 pm"), null, "unit rejection still applies");
// The two must never disagree below the cap, or the run and the message would
// describe different requests.
// Real prompts from enactus_searches that lost their count to a missing noun.
eq(requestedCount("find 3 bakeries in Burnaby that could donate food for student events"), 3, "bakeries is a count noun");
eq(requestedCount("find me 10 local print and coffee shops near SFU Burnaby"), 10, "coffee shops still parses");
eq(requestedCount("get us 4 restaurants to cater the showcase"), 4, "restaurants");
eq(requestedCount("find 5 foundations that fund student entrepreneurship"), 5, "foundations");
// ...without the noun list swallowing things we do not deliver.
eq(requestedCount("we have 3 events this term, find sponsors"), DEFAULT_COUNT, "events is not a count noun");
eq(requestedCount("find sponsors for our 2 campus projects"), DEFAULT_COUNT, "projects is not a count noun");

// ── unbounded ─────────────────────────────────────────────────────────────
// "as many as you can" is a real number -- the ceiling -- not an absent one.
// It used to fall through to DEFAULT_COUNT, so the broadest ask a volunteer can
// type produced the same 6 leads as typing nothing.
ok(unbounded("find me as many leads as you can in the cpg industry"), "as many as you can");
ok(unbounded("get as many sponsors as possible"), "as many as possible");
ok(unbounded("give me as many local businesses as we can get to"), "as many ... as we can");
ok(unbounded("find lots of catering companies in Burnaby"), "lots of");
ok(unbounded("a ton of coffee shops near campus"), "a ton of");
ok(unbounded("every bakery in Burnaby that could donate"), "every + noun");
eq(requestedCount("find me as many leads as you can in the cpg industry that could be sponsors for us"), MAX_COUNT, "unbounded asks get the ceiling");
eq(requestedCount("find lots of breweries in Port Moody"), MAX_COUNT, "bulk quantifier gets the ceiling");
// A stated number still wins over the ceiling when the prompt carries both.
eq(requestedCount("find as many bakeries as you can, at least 10 leads"), 10, "a stated number beats the ceiling");
// The quantifier only counts when it is quantifying what we deliver. These are
// ordinary English that happens to contain "every" or "all the".
ok(!unbounded("businesses that supported every local school team"), "every + non-count noun is not a request");
ok(!unbounded("sponsors who came to all the events last year"), "all the events is not a request");
ok(!unbounded("find sponsors in Burnaby"), "a plain ask is not unbounded");
eq(requestedCount("businesses that supported every local school team"), DEFAULT_COUNT, "false positive would silently 4x the spend");

for (const p of ["give me 10 leads from Burnaby", "find 3 bakeries in Burnaby", "get me five marketing agencies downtown"]) {
  eq(parsedCount(p), requestedCount(p), `parsed and requested agree under the cap: ${p}`);
}

// ── provinceFromRequest ───────────────────────────────────────────────────
eq(provinceFromRequest("sponsors in Burnaby"), "British Columbia", "Burnaby implies BC");
eq(provinceFromRequest("companies in the Lower Mainland"), "British Columbia", "region phrase");
eq(provinceFromRequest("sponsors in Toronto"), null, "no BC hint -> no geo gate");

// ── disqualify ────────────────────────────────────────────────────────────
const org = (o: Partial<ApolloOrg>): ApolloOrg => ({
  domain: "x.com", name: null, city: null, state: null, country: null,
  employees: null, industry: null, phone: null, linkedinUrl: null, foundedYear: null, ...o,
});

// Positive evidence of wrongness -> drop. These are the four classes that came
// back in a real "10 leads from Burnaby" run.
eq(disqualify(org({ employees: 0 })), "defunct", "0 employees means gone (Mobify)");
eq(disqualify(org({ name: "Burnaby Board of Trade" })), "membership_org", "board of trade by name");

// The leak that actually happened: Apollo has no record for members.bbot.ca, so
// the org-based checks never ran and it reached the board. The candidate title
// alone must be enough.
eq(
  disqualify(null, { name: "Burnaby Board of Trade (BBOT)" }),
  "membership_org",
  "membership body caught with NO Apollo record"
);
eq(disqualify(null, { name: "Vancouver Chamber of Commerce" }), "membership_org", "chamber by name, no record");
eq(disqualify(null, { name: "Keystone Environmental Ltd." }), null, "a real company is not a membership body");
eq(disqualify(null, { name: null }), null, "no name, no record, no drop");
eq(disqualify(org({ industry: "civic & social organization" })), "membership_org", "membership by industry");
eq(
  disqualify(org({ state: "Ontario" }), { province: "British Columbia" }),
  "wrong_region",
  "national chain HQ'd elsewhere (Pizza Pizza)"
);

// Absence of evidence must NEVER drop: Apollo has poor coverage of the small
// local businesses this club most wants, so unverified has to survive.
eq(disqualify(null), null, "no Apollo record is not a disqualifier");
eq(disqualify(org({ state: null }), { province: "British Columbia" }), null, "unknown state survives");
eq(disqualify(org({ employees: null }), {}), null, "unknown headcount survives");
eq(disqualify(org({ state: "British Columbia" }), { province: "British Columbia" }), null, "in-province kept");
eq(disqualify(org({ employees: 240, state: "British Columbia", industry: "environmental services" }), { province: "British Columbia" }), null, "real local company kept");

// ── grounded ──────────────────────────────────────────────────────────────
// The one that protects the club's name: nothing about a PERSON survives
// unless the fetched page actually said it.
const EV =
  "Westbridge Systems is a Burnaby IT provider. Media contact: Robin Alcott, Director of Marketing. " +
  "Reach the team at robin.alcott@westbridgesystems.ca or visit our careers page. " +
  "Westbridge Systems has supported Simon Fraser University student programs since 2019.";

const g = (over: Record<string, unknown>, ev = EV, dom: string | null = "westbridgesystems.ca") =>
  grounded({ contact_name: null, contact_role: null, contact_email: null, connection_type: "none", connection_note: null, ...over }, ev, dom);

// Real, present-in-evidence data survives untouched.
eq(g({ contact_name: "Robin Alcott" }).contact_name, "Robin Alcott", "real name kept");
eq(g({ contact_name: "Robin Alcott", contact_role: "Director of Marketing" }).contact_role, "Director of Marketing", "real role kept");
eq(g({ contact_email: "robin.alcott@westbridgesystems.ca" }).contact_email, "robin.alcott@westbridgesystems.ca", "real email kept");

// Invention is destroyed. These are the exact shapes an LLM produces.
eq(g({ contact_name: "Sarah Chen" }).contact_name, null, "invented person nulled");
eq(g({ contact_email: "info@microserve.ca" }).contact_email, null, "plausible-but-absent email nulled");
eq(g({ contact_email: "sarah.chen@microserve.ca" }).contact_email, null, "invented email on the right domain still nulled");
eq(g({ contact_email: "not-an-email" }).contact_email, null, "malformed email nulled");

// An email at someone else's domain is a mis-targeted send even if it appears.
eq(
  g({ contact_email: "hello@gmail.com" }, EV + " hello@gmail.com", "westbridgesystems.ca").contact_email,
  null,
  "off-domain email nulled even when present in evidence"
);

// A role with no verified person to attach it to is noise.
eq(g({ contact_role: "Director of Marketing" }).contact_role, null, "orphan role nulled");

// Connection chips are claims about shared history the volunteer may repeat.
eq(g({ connection_type: "ecosystem" }).connection_type, "ecosystem", "SFU tie kept when evidence says SFU");
eq(g({ connection_type: "past_sponsor", connection_note: "sponsored us in 2024" }).connection_type, "none", "past_sponsor demoted without Enactus evidence");
eq(g({ connection_type: "past_sponsor", connection_note: "sponsored us" }).connection_note, null, "demoted connection drops its note");
eq(g({ connection_type: "alum" }, "A plain company page with no university mention.").connection_type, "none", "alum demoted without SFU evidence");
eq(g({ connection_type: "past_sponsor" }, "Enactus SFU thanks Acme for sponsoring Nourish.").connection_type, "past_sponsor", "past_sponsor kept with Enactus evidence");

// ── salvageObjects ────────────────────────────────────────────────────────
// This is what stands between "the provider was slow" and "you got 0 leads".
const n = (s: string) => salvageObjects(s).length;

eq(n('{"leads":[{"company":"A"},{"company":"B"}]}'), 2, "complete body");
eq(n('[{"company":"A"},{"company":"B"}]'), 2, "bare array");

// The case that matters: the stream was cut mid-lead.
eq(n('{"leads":[{"company":"A"},{"company":"B"},{"company":"C'), 2, "truncated mid-string drops only the partial");
eq(n('{"leads":[{"company":"A"},{"comp'), 1, "truncated mid-key");
eq(n('{"leads":[{"company":"A"},'), 1, "truncated right after a comma");
eq(n('{"leads":[{"comp'), 0, "nothing finished yet");
eq(n("no json here at all"), 0, "no array at all");

// A brace inside a string must not unbalance the scan -- why_fit is free prose
// and an unescaped-looking "{" in it would otherwise eat every later lead.
eq(n('{"leads":[{"why":"uses {braces} in prose"},{"company":"B"},{"company":"C"}]}'), 3, "braces inside strings");
eq(n('{"leads":[{"why":"quote \\" then }"},{"company":"B"}]}'), 2, "escaped quote inside a string");

// Content is preserved, not just counted.
eq(
  (salvageObjects('{"leads":[{"company":"Keystone","website":"k.ca"},{"company":"Micro') as Record<string, string>[])[0],
  { company: "Keystone", website: "k.ca" },
  "salvaged object keeps its fields"
);

// pluck tolerates the two shapes the structurer actually returns.
eq(pluck({ leads: [1, 2] }, "leads"), [1, 2], "wrapped shape");
eq(pluck([1, 2], "leads"), [1, 2], "bare array shape");
eq(pluck({ results: [1] }, "leads"), [1], "single array under the wrong key");
eq(pluck({ a: 1 }, "leads"), null, "no array at all");

// ── nameMatchesDomain ─────────────────────────────────────────────────────
// Every case below is a real company/domain pair from one "10 leads from
// Burnaby" run. The false ones all shipped with the wrong website attached.
const m = nameMatchesDomain;

eq(m("Binnie", "binnie.com"), true, "exact host");
eq(m("Beedie", "beedie.ca"), true, "exact host, .ca");
eq(m("Daily Hive", "dailyhive.com"), true, "two words squashed into host");
eq(m("BCBusiness", "bcbusiness.ca"), true, "single token");

// Ten wrong-company pairs reproduced from one real run. Each one previously
// returned true, which handed the lead another company's website -- and that
// website is what the Firecrawl button scrapes for an address, so a false
// positive here is a real email to the wrong company.
eq(m("West Coast Reduction", "westjet.com"), false, "shared leading word, unrelated company");
eq(m("Delta Hotels", "deltacontrols.com"), false, "shared leading word");
eq(m("Pacific Blue Cross", "pacificcoastal.com"), false, "shared leading word");
eq(m("Coast Capital", "coastmountainbus.com"), false, "shared leading word");
eq(m("Great Little Box", "greatcanadian.com"), false, "generic leading word");
eq(m("Nature's Path", "naturesbounty.com"), false, "possessive leading word");
eq(m("Community Savings Credit Union", "unity.com"), false, "host is a substring of a name token");
eq(m("Fairmont Hotels", "ai.com"), false, "two-letter host matches nothing");
eq(m("The Bike Shop", "shop.mec.ca"), false, "subdomain is not the registrable label");
eq(m("Best Buy Canada", "bestbuyrewards-scam.com"), false, "lookalike domain");
eq(m("Great Little Box", "greatlittlebox.com"), true, "the real one still matches");

// Deliberately given up to close the ten above: when the host is a LATER word of
// the company name, there is no way to tell "City of Burnaby" -> burnaby.ca from
// "West Coast Reduction" -> westjet.com with a string test. These two leads now
// keep their card and lose their website link, which is the cheaper error.
eq(m("City of Burnaby", "burnaby.ca"), false, "given up: host is a trailing word");
eq(m("18 Wheels Warehousing & Trucking", "18wheelslogistics.com"), false, "given up: host extends the name prefix");
eq(m("Keystone Environmental", "www.keystoneenvironmental.ca"), true, "www stripped");

// The actual failures.
eq(m("Renaissance Coffee", "sfu.ca"), false, "campus vendor attached to the university's domain");
eq(m("ABC Recycling", "recyclingproductnews.com"), false, "company attached to a trade publication");
eq(m("CRUST N CRUNCH", "the-peak.ca"), false, "business attached to the student newspaper");
eq(m("Microserve", "dailyhive.com"), false, "company attached to the outlet that covered it");

// A generic word shared with a LONGER host is not a match, which is what the
// real failures looked like.
eq(m("ABC Recycling", "recyclingnews.com"), false, "generic word plus more host is not a match");

eq(m("ABC Recycling", "recycling.com"), false, "trailing-word host now rejected too");

eq(m(null, "binnie.com"), false, "no company name");
eq(m("Binnie", null), false, "no domain");

// ── firecrawl contact extraction ──────────────────────────────────────────
// The "Find contact" button writes an address onto a lead the team will email,
// so the same rule as grounded() applies: it has to come from fetched text and
// belong to the company, never be assembled or guessed.

eq(baseName("binnie.com"), "binnie", "plain host");
eq(baseName("www.keystoneenvironmental.ca"), "keystoneenvironmental", "www stripped");
eq(baseName("careers.herbaland.com"), "herbaland", "subdomain ignored");
eq(baseName("acme.co.uk"), "acme", "compound TLD");
eq(baseName("localhost"), "localhost", "single label");
eq(baseName(null), "", "no host");


// Real page text from the three sites probed on 2026-08-15.
eq(
  companyEmails("Questions? keyinfo@keystoneenvironmental.ca or call us.", "keystoneenvironmental.ca"),
  ["keyinfo@keystoneenvironmental.ca"],
  "address lifted from page text"
);

// herbaland.com publishes @herbaland.ca. Requiring an exact domain match would
// have thrown away a real contact, which is why the check is on the label.
eq(
  companyEmails("Media: pr@herbaland.ca", "herbaland.com"),
  ["pr@herbaland.ca"],
  ".ca address on a .com site is still theirs"
);

// Anything not theirs is dropped: mailing a lead's web agency or a Wix support
// box is worse than showing no address at all.
eq(companyEmails("Built by hello@somewebagency.com", "binnie.com"), [], "vendor address dropped");
eq(companyEmails("support@wixpress.com", "binnie.com"), [], "platform address dropped");
eq(companyEmails("info@binnie.com.au", "binnie.com"), ["info@binnie.com.au"], "same label, different ccTLD");
eq(companyEmails("no addresses on this page", "binnie.com"), [], "nothing to find");
eq(companyEmails("a@binnie.com A@BINNIE.COM", "binnie.com"), ["a@binnie.com"], "deduped case-insensitively");
eq(companyEmails("write to info@binnie.com.", "binnie.com"), ["info@binnie.com"], "trailing sentence period trimmed");

// Ranking: a sponsorship ask should reach the right desk, and never a robot.
eq(pickEmail(["info@x.com", "sponsorship@x.com"]), "sponsorship@x.com", "sponsorship beats info");
eq(pickEmail(["info@x.com", "marketing@x.com"]), "marketing@x.com", "marketing beats info");
eq(pickEmail(["noreply@x.com", "jane@x.com"]), "jane@x.com", "noreply skipped");

// Mowi's real contact page: eleven addresses, and the one a student club wants
// is the regional donations desk, not the media desk.
eq(
  pickEmail(["kim.dosvig@mowi.com", "media@mowi.com", "comms.canadaeast@mowi.com", "donations.canadaeast@mowi.com"]),
  "donations.canadaeast@mowi.com",
  "dotted regional mailbox still ranks by its first segment"
);
eq(pickEmail(["no-reply@x.com", "info@x.com"]), "info@x.com", "no-reply not read as the word 'no'");
eq(pickEmail(["noreply@x.com"]), "noreply@x.com", "noreply is better than nothing");
eq(pickEmail([]), null, "nothing found");

// Only ever read the company's own site. This is what makes LinkedIn and other
// social profiles unreachable from here rather than merely discouraged.
eq(
  rankUrls(["https://binnie.com/about", "https://binnie.com/contact-us"], "binnie.com"),
  ["https://binnie.com/contact-us", "https://binnie.com/about"],
  "contact page ranked above about"
);
eq(
  rankUrls(["https://www.linkedin.com/company/binnie/contact", "https://binnie.com/about"], "binnie.com"),
  ["https://binnie.com/about"],
  "off-domain URL cannot be scraped even when it looks like a contact page"
);
eq(rankUrls(["https://facebook.com/binnie"], "binnie.com"), [], "social profile dropped");

// rankUrls only keeps social profiles out because they fail to match the
// company's own base name. That inverts when the STORED website is itself the
// social profile: every linkedin.com/* link then matches. isBannedHost is
// checked before the map call so the request is never made at all -- this is
// the standing "never scrape LinkedIn" rule enforced in code, not in a prompt.
for (const h of [
  "linkedin.com",
  "www.linkedin.com",
  "ca.linkedin.com",
  "linkedin.ca",
  "facebook.com",
  "instagram.com",
  "x.com",
  "twitter.com",
  "yelp.com",
  "crunchbase.com",
  "indeed.com",
  "glassdoor.com",
]) {
  eq(isBannedHost(h), true, `${h} is never fetched`);
}
for (const h of ["binnie.com", "herbaland.ca", "krinos.ca", "xavier.com", "linkedinsurance.com"]) {
  eq(isBannedHost(h), false, `${h} is a real company site`);
}

// ── extractPeople: who is allowed to become a named contact ───────────────
// Every case below is a real extraction from a real lead's site on 2026-08-16.
// The wrong ones matter more than the right one: a name on a card is what a
// volunteer types after "Hi", so a company or a button that reaches this far
// gets emailed by name.

const names = (md: string, host: string) =>
  extractPeople(md, host, `https://${host}/about`).map((p) => p.name);

eq(names("Sobeys Inc, President", "safeway.ca"), [], "legal entity is not a person");
eq(names("Longo Brothers Fruit — President", "longos.com"), [], "collective noun is not a person");
eq(names("See Job Openings\nGeneral Manager", "trailappliances.com"), [], "call to action is not a person");
eq(names("Bob Smith Ltd, Owner", "example.com"), [], "entity suffix rejects an otherwise-valid name");
// Anchored to the first word: it rejects instructions, not every name with a
// verb in it. (NOT_NAME separately rejects a few verbs in any position, so a
// real "Mark Read" is lost too -- a missed name, which is the safe direction.)
eq(names("Sarah Chen, Chief Executive", "example.com"), ["Sarah Chen"], "ordinary name survives the CTA guard");
eq(names("Jason Potter, President", "safeway.ca"), ["Jason Potter"], "real executive survives");
// A title has to read like a job, not like the sentence around it.
eq(
  extractPeople(
    "Jane Doe, Need a hand today? General Manager",
    "example.com",
    "https://example.com/x",
  ).map((p) => p.role),
  ["General Manager"],
  "question falls back to the matched title",
);
eq(
  extractPeople("Jane Doe, General Manager", "example.com", "https://example.com/x").map((p) => p.role),
  ["General Manager"],
  "a clean label is still published verbatim",
);

// ── companyKey: is this the same company? ─────────────────────────────────
// All four of these pairs were emitted as separate cards by real Burnaby runs.
// Two cards for one sponsor means two volunteers email it.
const same: [string, string][] = [
  ["Xenon Pharmaceuticals Inc.", "Xenon Pharmaceuticals"],
  ["Grosvenor (Burnaby FC)", "Grosvenor"],
  ["Creation Technologies", "Creation Technologies LLC"],
  ["Function Point Productivity Software Inc", "Function Point Productivity Software"],
  ["Concert Properties Ltd.", "concert properties"],
  ["DMS Mechanical Ltd.", "DMS Mechanical"],
  ["Save-On-Foods", "Save On Foods"],
  ["Nature’s Path Foods", "Natures Path Foods"],
];
for (const [a, b] of same) eq(companyKey(a), companyKey(b), `same company: ${a} = ${b}`);

// The normaliser must not over-merge. These are genuinely different sponsors,
// and collapsing them would silently hide one from the board forever.
const different: [string, string][] = [
  ["Creation Technologies", "Creative Technologies"],
  ["Pacific Blue Cross", "Pacific Blue Water"],
  ["TELUS", "TELUS International"],
  ["BC Transit", "BC Hydro"],
];
for (const [a, b] of different)
  eq(companyKey(a) === companyKey(b), false, `different companies: ${a} != ${b}`);

// A name made only of legal-suffix words must not normalise to "", or every
// such lead would dedupe against every other.
eq(companyKey("Grosvenor") !== "", true, "real name survives");
eq(companyKey("  Acme  Inc.  ") , "acme", "whitespace and suffix trimmed");


// ── email lint ────────────────────────────────────────────────────────────
// Every case below is one an adversarial reviewer actually reproduced against
// the real constants. The warning box is only worth having while it is quiet.
const FACTS = "Company: Acme\nIndustry: Packaging\nAbout: Founded in 2019, serving BC since 1936.";
const GOAL = `You are Michael, on the External Relations team at Enactus SFU.\n\n${ENACTUS_ORG}\n\n${ENACTUS_PROJECTS}`;
const PROJECT_NAMES = projectNames(ENACTUS_PROJECTS);
const lc = (body: string, recent: string[] = [], connection = "none") =>
  lint(body, { facts: FACTS, goal: GOAL, connection, recentProjects: recent, projectNames: PROJECT_NAMES });

// Numbers: the token is what the model wrote, not what the regex swallowed.
eq(lc("Since 2019, you have grown, and in BC since 1936."), [], "trailing comma and period are not part of the number");
eq(lc("We would use the $10 million Impact GIC."), ['Number "$10" is not in the facts.'], "invented dollar figure warns");
eq(lc("You run 3 plants. We ran 3 workshops."), ['Number "3" is not in the facts.'], "the same bad number warns once, not twice");

// SFU: ours is not a claim about them.
eq(lc("Second Savour is Burnaby-based, SFU-founded."), [], "our own project blurb is not a claimed tie");
eq(lc("Our SFU students would run the workshop."), [], "first-person self-reference is not a claimed tie");
eq(lc("You have collaborated with SFU Beedie students before."), ["Claims a link to SFU, but this lead has no connection on file."], "second-person SFU claim warns");
eq(lc("Your recycled aluminum lines would suit Alara."), [], "aluminum is not alumni");
eq(lc("You are an SFU alumni contact.", [], "alumni"), [], "a lead with a connection on file is exempt");

// Named programs: theirs must be in the facts, ours never is.
eq(lc("Enactus SFU runs the Renovo Program for veterans."), [], "our own project name is exempt");
eq(lc("We saw your Big Idea Grant."), ['Names "Big Idea Grant", which is not in the facts.'], "their invented grant warns");

// Project reuse across the last few emails, which is what makes them same-y.
eq(lc("Alara is a biodegradable bioplastic.", ["Alara"]), ["The last few emails also pitched Alara."], "repeat project warns");
eq(lc("Alara is a biodegradable bioplastic.", ["Nourish"]), [], "a different recent project does not warn");
eq(PROJECT_NAMES.length, 8, "all eight project names parse out of the constant");

// greet(): the model's entity greeting is replaced, never stacked.
eq(greet("Hi Coca-Cola Canada Bottling Ltd.,\n\nWe loved your work.", "Jason Potter"), "Hi Jason,\n\nWe loved your work.", "model greeting cut, first name used");
eq(greet("We loved your work.", ""), "Hi there,\n\nWe loved your work.", "no contact falls back to there");
eq(greet("Dear Sir or Madam,\nWe loved your work.", "  Sarah  Chen "), "Hi Sarah,\n\nWe loved your work.", "Dear-form cut, name trimmed");

// The Purdys case, shipped live: contact_name is the founder off a company
// history page (the company was founded in 1907) against a service queue.
eq(
  greet("We loved your work.", "Richard Carmon Purdy", "customerservice@purdys.com"),
  "Hi there,\n\nWe loved your work.",
  "a shared inbox is never greeted by name, however confident the name looks"
);
eq(greet("We loved your work.", "Jason Potter", "jason.potter@acme.com", true), "Hi Jason,\n\nWe loved your work.", "a personal address gets the name once ownership is shown");
// The regression this argument exists to stop: fundraising@ is the RIGHT desk
// to write to and is not in ROLE_INBOX, so the old isRoleInbox gate would have
// handed it "Hi Richard," the moment pickEmail started preferring it.
eq(greet("We loved your work.", "Richard Carmon Purdy", "fundraising@purdys.com"), "Hi there,\n\nWe loved your work.", "a shared desk outside ROLE_INBOX still gets no first name");
eq(greet("We loved your work.", "Jason Potter", "jason.potter@acme.com"), "Hi there,\n\nWe loved your work.", "an unproven address is treated as shared");
eq(greet("We loved your work.", "Jason Potter", null), "Hi Jason,\n\nWe loved your work.", "no address on file behaves as before");
for (const e of ["customerservice@purdys.com", "consumerservices@naturespath.com", "customersupport@trailappliances.com", "freshslicecares@freshslice.com", "info@herbaland.ca", "hello@focaleng.com", "No-Reply@x.com"]) {
  eq(isRoleInbox(e), true, `${e} is a shared inbox`);
}
// Both real, and both worth greeting by name if a name ever lands: these are
// the addresses a sponsorship ask is SUPPOSED to reach.
for (const e of ["sponsorship@bctransit.com", "donations.canadaeast@mowi.com", "j.potter@acme.com", "", null]) {
  eq(isRoleInbox(e), false, `${JSON.stringify(e)} is not a shared inbox`);
}
eq(
  lc("We would love to partner.", [], "none").filter((x) => x.includes("shared inbox")),
  [],
  "no address on file adds no inbox warning"
);
eq(
  lint("We would love to partner.", { facts: FACTS, goal: GOAL, connection: "none", recentProjects: [], projectNames: PROJECT_NAMES, email: "customerservice@purdys.com" }),
  ["customerservice@purdys.com is a shared inbox, not a person. Worth finding a named contact first."],
  "a shared inbox warns Michael before he sends"
);

// ── logo tile ─────────────────────────────────────────────────────────────
// 27 of the 110 real leads have website: null -- nameMatchesDomain nulls it
// whenever the model attached someone else's domain -- so the monogram is a
// primary state on ~29% of cards. And 17 of the 83 real websites are deep URLs,
// which is the case a naive split gets wrong.
const G = (h: string) => `https://www.google.com/s2/favicons?domain=${h}&sz=128`;

eq(logoUrl("https://vancity.com"), G("vancity.com"), "bare host");
eq(logoUrl("https://www.rbs.ca/about-us/corporate-social-responsibility/"), G("rbs.ca"), "deep URL keeps only the host");
eq(logoUrl("https://csr.saveonfoods.com"), G("csr.saveonfoods.com"), "subdomain kept -- still their own site");
eq(logoUrl("westbridgesystems.ca/"), G("westbridgesystems.ca"), "scheme-less value from a manually added lead");
eq(logoUrl(null), null, "null website -> monogram, which is 25% of the board");
eq(logoUrl(""), null, "empty website -> monogram");
eq(logoUrl("not a url"), null, "unparseable -> monogram, never a broken request");
eq(logoUrl("https://localhost"), null, "no dot is not a company domain");
// The website column is stored unvalidated, so it holds
// whatever the model wrote. Each of these fell back to a monogram before.
eq(logoUrl("  https://vancity.com  "), G("vancity.com"), "padded value is trimmed, not treated as unparseable");
eq(logoUrl("HTTPS://vancity.com"), G("vancity.com"), "scheme match is case-insensitive");
eq(logoUrl("httpool.com"), G("httpool.com"), "a host merely starting with http is not a scheme");

// The standing "never link LinkedIn" rule, enforced at the one place that makes
// an outbound request per lead. Pinned against firecrawl's own ban list so the
// two cannot drift: anything it refuses to fetch, this refuses to illustrate.
for (const h of ["linkedin.com", "www.linkedin.com", "ca.linkedin.com", "linkedin.ca", "facebook.com", "instagram.com", "x.com", "twitter.com", "yelp.com", "crunchbase.com", "indeed.com", "glassdoor.com"]) {
  eq(isBannedHost(h) && logoUrl(`https://${h}`), null, `${h} is never a logo source`);
}
for (const h of ["binnie.com", "herbaland.ca", "linkedinsurance.com"]) {
  eq(logoUrl(`https://${h}`), G(h), `${h} is a real company site`);
}

eq(monogram("Vancity"), "V", "first letter");
eq(monogram("The Printing Edge"), "P", "leading The skipped -- T is a useless tile");
eq(monogram("  east van roasters"), "E", "trimmed and uppercased");
eq(monogram("18 Wheels Warehousing & Trucking"), "1", "a digit is a fine monogram");
eq(monogram(""), "?", "no name still renders a tile, never an empty box");

// setClause() is the allow-list every PATCH route builds its SQL from, so a
// column name reaching it from the request body is an injection. Interpolation
// is only safe while these hold.
{
  const EDITABLE = new Set(["name", "is_default"]);
  const { sets, values } = setClause(
    { name: "Cold open", is_default: true, "id = 1; drop table x --": "boom", role: "admin" },
    EDITABLE,
    { is_default: "::boolean" }
  );
  eq(sets, ["name = $1", "is_default = $2::boolean", "updated_at = now()"], "only allow-listed columns are interpolated");
  eq(values, ["Cold open", true], "values stay as $n parameters");

  const empty = setClause({ role: "admin" }, EDITABLE);
  eq(empty.sets, ["updated_at = now()"], "a body of nothing editable still writes a valid SET");
  eq(empty.values, [], "and binds nothing");
}


// ── agent run transcript ──────────────────────────────────────────────────
// The fold that used to live inside the agent page. It moved so a run could be
// owned by the (app) layout and survive navigating to the board; these pin the
// behaviour that move must not change.
type T = RunTurn<{ id: string }>;
const t0 = (): T[] => [newTurn<{ id: string }>("find sponsors in Burnaby")];
const last = (ts: T[]) => ts[ts.length - 1];

eq(last(applyEvent(t0(), { type: "status", step: "search", message: "Searching" })).steps,
   [{ step: "search", message: "Searching" }], "status appends a step");
eq(last(applyEvent(applyEvent(t0(), { type: "reasoning", text: "Look" }), { type: "reasoning", text: "ing" })).reasoning,
   "Looking", "reasoning tokens concatenate, never replace");
eq(last(applyEvent(applyEvent(t0(), { type: "answer", text: "We are " }), { type: "answer", text: "a club." })).answer,
   "We are a club.", "answer accumulates deltas");
// The answering branch emits `done` with no leads, which is the exact shape the
// agent page uses to render "No sponsors matched this one." An answer must not
// be able to land under that heading.
eq(last(applyEvent(applyEvent(t0(), { type: "answer", text: "Hi" }), { type: "done" })).leads, [],
   "an answered turn carries no leads");
eq(last(applyEvent(t0(), { type: "lead", lead: { id: "a" } })).leads, [{ id: "a" }], "lead appends");
eq(last(applyEvent(t0(), { type: "done" })).done, true, "done marks the turn finished");
eq(last(applyEvent(t0(), { type: "clarify", questions: ["Which industry?"] })).clarify, ["Which industry?"], "clarify carries the questions");

// An error must annotate the turn, not empty it: those leads are rows the agent
// already wrote to the board, so discarding them would show fewer leads than
// the board actually holds.
const withLead = applyEvent(t0(), { type: "lead", lead: { id: "a" } });
const errored = applyEvent(withLead, { type: "error", message: "Request failed (500)" });
eq(last(errored).leads, [{ id: "a" }], "an error keeps the leads already streamed");
eq(last(errored).error, "Request failed (500)", "and records the message");

// Only the newest turn is ever touched, so scrolling back shows each answer
// with the material it was built from.
const two = [...t0(), newTurn<{ id: string }>("second run")];
eq(applyEvent(two, { type: "lead", lead: { id: "b" } })[0].leads, [], "an earlier turn is never modified");

// Total by construction: the server is mid-run and cannot be recalled, so an
// unknown event or a lost transcript must not throw.
eq(applyEvent(t0(), { type: "nope" } as never), t0(), "an unknown event costs nothing");
eq(applyEvent([], { type: "done" }), [], "an event with no turn to land on is dropped, not thrown");

// The chunk boundary case. A reader that parsed everything it had and dropped
// the tail lost roughly one lead per run.
eq(takeLines('{"a":1}\n{"b":2}\n{"c":'), { lines: ['{"a":1}', '{"b":2}'], rest: '{"c":' }, "a split line is carried over, not parsed");
eq(takeLines('{"a":1}\n'), { lines: ['{"a":1}'], rest: "" }, "a clean boundary leaves no remainder");
eq(takeLines('{"a":1}\n\n\n{"b":2}\n'), { lines: ['{"a":1}', '{"b":2}'], rest: "" }, "blank keepalive lines are skipped");
eq(takeLines(""), { lines: [], rest: "" }, "an empty chunk is not a line");

// ── nextAction ────────────────────────────────────────────────────────────
// The follow-up nag is derived from stage + silence, so these thresholds are
// the whole rule set. NOW is fixed so the assertions do not drift with the day.
const NOW = Date.parse("2026-08-16T12:00:00Z");
const daysAgo = (n: number) => new Date(NOW - n * 86_400_000).toISOString();

eq(quietDaysFor({ status: "outreach_sent", last_activity_at: daysAgo(9) }, NOW), 9, "silence measured from last_activity_at");
eq(quietDaysFor({ status: "outreach_sent", updated_at: daysAgo(3) }, NOW), 3, "falls back to updated_at");
eq(quietDaysFor({ status: "outreach_sent", last_activity_at: daysAgo(9), updated_at: daysAgo(1) }, NOW), 9, "activity wins over updated_at when both are present");
// A lead that arrived from anywhere but the board GET has neither stamp. It
// must read as fresh, not as infinitely stale nagging on every card.
eq(quietDaysFor({ status: "outreach_sent" }, NOW), 0, "no timestamp reads as no silence");
eq(quietDaysFor({ status: "outreach_sent", updated_at: "not a date" }, NOW), 0, "an unparseable stamp reads as no silence");

eq(nextAction({ status: "outreach_sent", last_activity_at: daysAgo(8) }, NOW)?.kind, "followup", "outreach quiet 8d is due");
eq(nextAction({ status: "outreach_sent", last_activity_at: daysAgo(7) }, NOW)?.kind, "followup", "the threshold day itself is due");
eq(nextAction({ status: "outreach_sent", last_activity_at: daysAgo(2) }, NOW), null, "outreach quiet 2d is not");
eq(nextAction({ status: "in_conversation", last_activity_at: daysAgo(6) }, NOW)?.kind, "followup", "a live conversation goes stale sooner");
eq(nextAction({ status: "in_conversation", last_activity_at: daysAgo(4) }, NOW), null, "but not on day four");
eq(nextAction({ status: "closed_won", amount: null, last_activity_at: daysAgo(1) }, NOW)?.kind, "amount", "a win with no number is the one thing left to do");
eq(nextAction({ status: "closed_won", amount: 0, last_activity_at: daysAgo(400) }, NOW), null, "zero is a recorded amount, not a missing one");
eq(nextAction({ status: "closed_won", amount: 2500, last_activity_at: daysAgo(400) }, NOW), null, "a valued win is never nagged, however old");
// The 107 prospects are why: a chip on every card teaches the team to ignore
// chips, and their next action is already a button on the card.
eq(nextAction({ status: "prospects", last_activity_at: daysAgo(300) }, NOW), null, "prospects are never nagged");
eq(nextAction({ status: "researched", last_activity_at: daysAgo(300) }, NOW), null, "researched is never nagged");
eq(nextAction({ status: "closed_lost", last_activity_at: daysAgo(300) }, NOW), null, "a no is terminal");
eq(nextAction({ status: "outreach_sent", last_activity_at: daysAgo(11) }, NOW)?.label, "Follow up · quiet 11d", "the label carries the number");

// ── csv ───────────────────────────────────────────────────────────────────
// The export is the only copy of this board that survives the account it lives
// on, so the three characters that corrupt a sheet are the ones to pin.
eq(csvCell("Purdys"), "Purdys", "a plain value is not quoted");
eq(csvCell("Vancouver, BC"), '"Vancouver, BC"', "a comma forces quotes");
eq(csvCell('He said "yes"'), '"He said ""yes"""', "a quote is doubled and the field quoted");
eq(csvCell("line one\nline two"), '"line one\nline two"', "a newline forces quotes");
eq(csvCell(null), "", "null is an empty field, not the text null");
eq(csvCell(undefined), "", "so is undefined");
eq(csvCell(0), "0", "zero is a value, not a blank");
eq(csvCell(["food", "cash"]), "food; cash", "an array joins rather than becoming JSON");
eq(csvCell({ url: "https://x.dev" }), '"{""url"":""https://x.dev""}"', "an object falls back to quoted JSON");

eq(toCsv([{ a: 1, b: 2 }]), "a,b\r\n1,2\r\n", "header then row, CRLF per RFC 4180");
// A row missing an optional field must not drop that column for everybody.
eq(toCsv([{ a: 1 }, { a: 2, b: 3 }]), "a,b\r\n1,\r\n2,3\r\n", "columns are the union of all rows, not the first row");
eq(toCsv([{ a: 1, b: 2 }], ["b"]), "b\r\n2\r\n", "an explicit column list wins");
eq(toCsv([]), "\r\n", "no rows is a header-only document, not a crash");

// ── pickEmail: the complaint-desk demotion ────────────────────────────────
// These three arrays are verbatim what this app actually scraped, pulled from
// enactus_lead_activity meta. Every one of them picked the complaint desk while
// holding a better address, and the write path coalesces, so each wrong pick
// was permanent.
eq(
  pickEmail(["customerservice@purdys.com", "group@purdys.com", "groupsavings@purdys.com", "resumes@purdys.com", "sales@purdys.com", "fundraising@purdys.com", "business@purdys.com"]),
  "fundraising@purdys.com",
  "Purdys: the fundraising desk, not customer service"
);
eq(
  pickEmail(["customersupport@trailappliances.com", "jmarchetti@trailappliances.com", "careers@trailappliances.com"]),
  "jmarchetti@trailappliances.com",
  "Trail: a person, not the support queue"
);
eq(
  pickEmail(["consumerservices@naturespath.com", "rkovacs@naturespath.com", "tlindqvist@naturespath.com", "mokafor@naturespath.com", "wholesale@naturespath.com"]),
  "rkovacs@naturespath.com",
  "Nature's Path: a person, not consumer services"
);
// A complaint desk is still better than nothing.
eq(pickEmail(["customerservice@x.com"]), "customerservice@x.com", "the only address wins even if it is a complaint desk");

for (const e of ["customerservice@purdys.com", "customersupport@trailappliances.com", "consumerservices@naturespath.com", "freshslicecares@freshslice.com", "careers@x.com", "warranty@x.com"]) {
  eq(isComplaintInbox(e), true, `${e} is a complaint desk`);
}
// The addresses actually worth writing to must not be caught by the demotion.
for (const e of ["sponsorship@bctransit.com", "donations.canadaeast@mowi.com", "info@herbaland.ca", "fundraising@purdys.com", "hello@focaleng.com", "rkovacs@naturespath.com"]) {
  eq(isComplaintInbox(e), false, `${e} is a real target`);
}

// ── extractPeople: the dead-founder guard ─────────────────────────────────
// How "Richard Carmon Purdy, founder" got onto a card for a company founded in
// 1907, and from there onto a draft.
eq(extractPeople("Richard Carmon Purdy, founder, opened the first shop in 1907.", "purdys.com", "https://purdys.com/about"), [], "a name paired with an 1800s/1900s year is history, not staff");
eq(
  extractPeople("Maria Lopez, Owner since 2019", "acme.com", "https://acme.com/team").map((p) => p.name),
  ["Maria Lopez"],
  "a 2000s year is not company history"
);

// emailBelongsTo is what the greeting now trusts, so the forms it accepts are
// the forms that earn a first name.
eq(emailBelongsTo("jason.potter@acme.com", "Jason Potter"), true, "first.last");
eq(emailBelongsTo("jpotter@acme.com", "Jason Potter"), true, "flast");
eq(emailBelongsTo("customerservice@purdys.com", "Richard Carmon Purdy"), false, "a complaint desk belongs to nobody");
eq(emailBelongsTo("fundraising@purdys.com", "Richard Carmon Purdy"), false, "neither does a fundraising desk");

// ── table: the list view's filtering, sorting and facets ──────────────────
// Every row below is shaped like a real one off this board, including the two
// spellings of the same volunteer and the 92%-empty contact columns.
const ROWS = [
  { id: "1", company: "Purdys Chocolatier", status: "outreach_sent", industry: "Confectionery", location: "Vancouver, BC",
    contact_name: null, contact_email: "fundraising@purdys.com", owner_name: "Michael", created_by_name: "Michael",
    connection_type: "none", amount: null, created_at: "2026-08-01T00:00:00Z", why_fit: "gift boxes for the auction" },
  { id: "2", company: "Trail Appliances", status: "prospects", industry: "Retail", location: "Richmond, BC",
    contact_name: "J Marchetti", contact_email: "jmarchetti@trailappliances.com", owner_name: null, created_by_name: "michael",
    connection_type: "past_sponsor", amount: 4000, created_at: "2026-08-05T00:00:00Z", why_fit: "sponsored us in 2024" },
  { id: "3", company: "Nature's Path", status: "closed_won", industry: "Food Manufacturing", location: "Richmond, BC",
    contact_name: null, contact_email: null, owner_name: "Priya", created_by_name: "Priya",
    connection_type: "alum", amount: 900, created_at: "2026-08-03T00:00:00Z", why_fit: "SFU alum on the exec" },
];

// An empty selection is the filter being OFF. Read the other way round, clearing
// the last checkbox empties the table and looks like a database with no rows.
eq(filterLeads(ROWS, {}).length, 3, "no filters keeps everything");
eq(filterLeads(ROWS, { status: [] }).length, 3, "an empty status array is not a filter");
eq(filterLeads(ROWS, { status: ["prospects", "closed_won"] }).map((r) => r.id), ["2", "3"], "status is an OR across the selection");

// The reason personKey exists: 79 rows say "Michael" and 31 say "michael".
eq(personKey("  Michael "), "michael", "trimmed and folded");
eq(filterLeads(ROWS, { createdBy: ["michael"] }).map((r) => r.id), ["1", "2"], "one volunteer, two spellings, one filter");
eq(filterLeads(ROWS, { owner: [""] }).map((r) => r.id), ["2"], "the blank owner bucket is selectable");

// "No email yet" is the most useful filter on this board -- 101 of 110 rows.
eq(filterLeads(ROWS, { email: "missing" }).map((r) => r.id), ["3"], "missing means nothing to send to");
eq(filterLeads(ROWS, { email: "has" }).map((r) => r.id), ["1", "2"], "has means a usable address");
eq(filterLeads(ROWS, { email: "any" }).length, 3, "any is off");

// Search spans columns and ignores word order.
eq(matchesQuery(ROWS[0], "purdys chocolate"), false, "every word has to actually appear");
eq(matchesQuery(ROWS[0], "purdys vancouver"), true, "a query may span two columns");
eq(matchesQuery(ROWS[1], "2024 sponsored"), true, "word order does not matter");
eq(matchesQuery(ROWS[2], ""), true, "an empty query matches everything");
eq(filterLeads(ROWS, { q: "richmond" }).map((r) => r.id), ["2", "3"], "search is case-insensitive");

// due is injected, because next-action.ts owns the rule and needs a clock.
eq(filterLeads(ROWS, { due: true }, (r) => r.id === "1").map((r) => r.id), ["1"], "the overdue test is the caller's");
eq(filterLeads(ROWS, { due: true }).length, 0, "no predicate means nothing is overdue, not everything");

// Filters stack.
eq(filterLeads(ROWS, { q: "richmond", email: "has" }).map((r) => r.id), ["2"], "filters are ANDed together");

// ── sortLeads ─────────────────────────────────────────────────────────────
eq(sortLeads(ROWS, "company", 1).map((r) => r.id), ["3", "1", "2"], "company A→Z");
eq(sortLeads(ROWS, "company", -1).map((r) => r.id), ["2", "1", "3"], "company Z→A");
eq(sortLeads(ROWS, "amount", -1).map((r) => r.id), ["2", "3", "1"], "numbers compare numerically");

// Blanks last in BOTH directions. Reversing a column should bring the other end
// of the real data into view, not a screenful of dashes.
eq(sortLeads(ROWS, "amount", 1).map((r) => r.id), ["3", "2", "1"], "the null amount stays last ascending");
eq(sortLeads(ROWS, "contact_name", 1).map((r) => r.id)[2], "3", "a null contact sorts last");
eq(sortLeads(ROWS, "contact_name", -1).map((r) => r.id)[2], "3", "and stays last reversed");

// Status sorts down the pipeline, never alphabetically.
const RANK = { prospects: 0, researched: 1, outreach_sent: 2, in_conversation: 3, closed_won: 4, closed_lost: 5 };
eq(sortLeads(ROWS, "status", 1, RANK).map((r) => r.id), ["2", "1", "3"], "status follows the board order");
eq(sortLeads(ROWS, "status", -1, RANK).map((r) => r.id), ["3", "1", "2"], "and reverses cleanly");
eq(sortLeads(ROWS, "status", 1, { prospects: 0 }).map((r) => r.id)[0], "2", "a stage missing from the rank map sorts last");

// ISO timestamps have to compare as dates under numeric collation.
eq(sortLeads(ROWS, "created_at", -1).map((r) => r.id), ["2", "3", "1"], "newest first");

// Sorting must not mutate the array the table is rendering from.
sortLeads(ROWS, "company", 1);
eq(ROWS.map((r) => r.id), ["1", "2", "3"], "sortLeads returns a copy");

// ── facets ────────────────────────────────────────────────────────────────
const who = facets(ROWS, "created_by_name", "Unknown");
eq(who.length, 2, "two spellings of Michael are one entry");
eq(who[0], { key: "michael", label: "Michael", count: 2 }, "labelled with the majority spelling, counted together");
eq(facets(ROWS, "owner_name", "Unassigned").find((f) => f.key === "")?.label, "Unassigned", "the empty bucket is named, not dropped");
eq(facets(ROWS, "owner_name").find((f) => f.key === "")?.count, 1, "and counted");

// ── industryFacets / industryMatches ──────────────────────────────────────
// The real shape of this column: five spellings of coffee, one of grocery.
const IND = [
  { industry: "Coffee Roaster" },
  { industry: "Coffee Roaster & Retail" },
  { industry: "Coffee Roasting / Social Enterprise" },
  { industry: "Coffee" },
  { industry: "Grocery Retail" },
  { industry: "Food & Beverage (CPG)" },
  { industry: "Food Manufacturing / CPG" },
  { industry: "" },
];
const iw = industryFacets(IND);
eq(iw.find((f) => f.key === "coffee")?.count, 4, "four spellings of coffee collapse into one option");
eq(iw.find((f) => f.key === "food")?.count, 2, "food likewise");
eq(iw.find((f) => f.key === "cpg")?.count, 2, "an acronym inside brackets is a word");
eq(iw.some((f) => f.key === "retail"), true, "retail spans two different industry strings");
// min=2 by default, so the long tail of one-offs stays out of the dropdown --
// that tail is what made the whole-value version unusable.
eq(iw.some((f) => f.key === "enterprise"), false, "singletons are below the default threshold");
eq(industryFacets(IND, 1).some((f) => f.key === "enterprise"), true, "...and appear when min is lowered");
eq(iw.some((f) => f.key === "and"), false, "stopwords dropped");
eq(iw.some((f) => f.key === "amp"), false, "an HTML-escaped ampersand is not an industry");
eq(iw[0].count >= iw[iw.length - 1].count, true, "sorted by count, commonest first");
// One row must not vote twice for the same word or it outranks a genuinely
// more common one.
eq(industryFacets([{ industry: "Food Products / Food Manufacturing" }], 1).find((f) => f.key === "food")?.count,
  1, "a word repeated within one row counts once");

eq(filterLeads(IND, { industry: ["coffee"] }).length, 4, "selecting coffee selects all four");
eq(filterLeads(IND, { industry: ["coffee", "grocery"] }).length, 5, "two words OR together");
eq(filterLeads(IND, { industry: [] }).length, IND.length, "empty selection is still the filter being off");
eq(matchesQuery({ industry: "Coffee Roaster" }, "coffee"), true, "search box still reaches industry");
// Whole word, not substring: "cat" must not select "Catering".
eq(industryMatches({ industry: "Food Service, Contract Catering" }, "cat"), false, "no partial-word matches");
eq(industryMatches({ industry: "Food Service, Contract Catering" }, "catering"), true, "the whole word does match");


// ── parseAmount ───────────────────────────────────────────────────────────
// Money path, so it gets its own pins. The rule that matters: null means "not
// recorded" and must never become 0, or an unvalued win books as a $0 win and
// the pipeline total silently under-reports.
eq(parseAmount("1200"), 1200, "plain digits");
eq(parseAmount("$1,200"), 1200, "currency and thousands separators stripped");
eq(parseAmount("  1200 "), 1200, "surrounding space");
eq(parseAmount("0"), 0, "zero is a real answer when typed");
eq(parseAmount(""), null, "blank means not recorded");
eq(parseAmount("   "), null, "whitespace-only is blank, not Number(' ') === 0");
eq(parseAmount(null), null, "cancelled prompt");
eq(parseAmount(undefined), null, "no answer at all");
eq(parseAmount("$"), null, "a currency sign alone is not 0");
eq(parseAmount("1200.50"), null, "whole dollars only");
eq(parseAmount("-500"), null, "negative rejected");
eq(parseAmount("12ab"), null, "junk rejected");
// Inherited quirk, pinned rather than fixed: Number("1e3") is 1000 and both
// pages already accepted it. Changing it here would be a behaviour change
// smuggled into a de-duplication.
eq(parseAmount("1e3"), 1000, "exponent notation parses, as it always did");
eq(parseAmount("Infinity"), null, "...but Infinity is not an integer, so it still fails");
eq(amountQuestion("Purdys").includes("Purdys"), true, "the question names the company");


// ── scoreLead ─────────────────────────────────────────────────────────────
// These pin the ORDER the weights imply, not the exact numbers -- the numbers
// are meant to be tuned, the ordering is what the club's outreach history
// actually measured. If a weight edit inverts one of these, that edit is
// almost certainly wrong.
const cornerShop = {
  industry: "Restaurants",
  location: "Burnaby, British Columbia",
  employees: 12,
  connectionType: "none",
  contactName: "A Manager",
  contactRole: "Owner",
  contactEmail: "firstname.lastname@example.ca",
};
const nationalBank = {
  industry: "Banking",
  location: "Toronto, Ontario",
  employees: 40_000,
  connectionType: "none",
  contactName: "A Recruiter",
  contactRole: "Senior Campus Recruiter",
  contactEmail: "firstname.lastname@examplebank.com",
};
assert.ok(
  scoreLead(cornerShop).score > scoreLead(nationalBank).score,
  "a local storefront with a named owner must outrank a national bank with an HR contact"
);
checks++;

// The finding the whole rubric rests on: local alone is not enough. Fifteen
// local businesses contacted at info@ addresses converted zero times.
const localGeneric = { ...cornerShop, contactName: null, contactRole: null, contactEmail: "info@example.ca" };
assert.ok(
  scoreLead(cornerShop).score > scoreLead(localGeneric).score + 60,
  "a named contact at a local business must clear a generic inbox by a wide margin"
);
checks++;

// Absence of evidence is never evidence against. A 429 from Apollo looks
// exactly like a genuine no-record, so a missing headcount must not deduct.
eq(
  companyPoints({ industry: "Restaurants", employees: null }).score,
  companyPoints({ industry: "Restaurants" }).score,
  "an unknown headcount scores the same as an absent one"
);
eq(companyPoints({ employees: null }).score, 0, "nothing known scores zero, not negative");

// Wrong side of the transaction.
assert.ok(companyPoints({ industry: "higher education" }).score < 0, "universities receive, they do not sponsor");
checks++;
assert.ok(companyPoints({ industry: "government administration" }).score < 0, "government is not a sponsor");
checks++;
// ...but a museum is: two of them are confirmed sponsors, so the nonprofit
// pattern must not catch them.
assert.ok(companyPoints({ industry: "Museums" }).score > 0, "museums are confirmed sponsors, not wrong-side");
checks++;

// Email shape -- the strongest single feature that is knowable before sending.
eq(isGenericInbox("info@example.ca"), true, "info@ is a front desk");
eq(isGenericInbox("partnerships@example.ca"), true, "partnerships@ is a front desk");
eq(isGenericInbox("jane.doe@example.ca"), false, "a person is not a front desk");
eq(isPersonalEmail("jane.doe@example.ca"), true, "first.last@");
eq(isPersonalEmail("jane_doe@example.ca"), true, "first_last@");
eq(isPersonalEmail("louise@example.ca"), true, "a bare first name is still a person");
eq(isPersonalEmail("info@example.ca"), false, "generic is never personal");
eq(isPersonalEmail(null), false, "no address is not a personal address");
eq(isPersonalEmail("not-an-email"), false, "a string with no @ is not an address");

// The two-pass delta must be exact: scoring in one pass and scoring in two
// must agree, or clicking "Find contact" silently changes a lead's rank for
// reasons unrelated to the contact.
const withContact = { ...cornerShop };
const withoutContact = { ...cornerShop, contactName: null, contactRole: null, contactEmail: null };
eq(
  companyPoints(withoutContact).score + contactPoints(withoutContact).score,
  scoreLead(withoutContact).score,
  "halves sum to the whole (pass 1)"
);
eq(
  scoreLead(withoutContact).score + (contactPoints(withContact).score - contactPoints(withoutContact).score),
  scoreLead(withContact).score,
  "pass 1 + delta equals a single-pass score"
);

// The board sorts ascending, so a better lead needs a smaller number. Getting
// this backwards puts the best lead at the bottom, which is the bug this
// whole column was added to fix.
assert.ok(
  boardOrderFor(scoreLead(cornerShop).score) < boardOrderFor(scoreLead(nationalBank).score),
  "a better score must sort earlier on the board"
);
checks++;

eq(WEIGHTS.enterprise < 0 && WEIGHTS.genericInbox < 0 && WEIGHTS.hrContact < 0, true, "penalties are negative");
eq(WEIGHTS.localWithContact > 0 && WEIGHTS.priorRelationship > 0, true, "bonuses are positive");

// ── the outlet rules ──────────────────────────────────────────────────────
// Four of the ~20 confirmed sponsors are outlets of national brands (Popeyes,
// Old Spaghetti Factory, Browns Socialhouse, Safeway). Apollo resolves each to
// its parent domain and reports corporate headcount, so before these rules the
// rubric marked its own winners down by 40.
eq(isBranchAddress("vancouver@hiveclimbing.com"), true, "a mailbox named after a city is a branch");
eq(isBranchAddress("coquitlam-store@example.com"), true, "punctuation does not hide the place name");
eq(isBranchAddress("bc.portcoquitlam@example.ca"), true, "nor does a region prefix");
eq(isBranchAddress("brewerydistrict@example.com"), true, "neighbourhoods count too");
eq(isBranchAddress("jane.doe@example.ca"), false, "a person is not a branch");
eq(isBranchAddress("info@example.ca"), false, "a front desk is not a branch");
// The airline, not the municipality -- bare "delta" is deliberately excluded.
eq(isBranchAddress("delta@example.com"), false, "delta@ is far more likely to be the airline");

eq(namesLocalOutlet("Popeyes Burnaby/Coquitlam"), true, "a name carrying the neighbourhood is one shop");
eq(namesLocalOutlet("Oxygen Yoga & Fitness Kensington"), true, "...including neighbourhoods the location regex omits");
eq(namesLocalOutlet("Popeyes"), false, "the brand alone is not an outlet");
eq(namesLocalOutlet(null), false, "no name is not an outlet");

// A branch mailbox must be read as a shop, never as a first name. Before the
// ladder was ordered, isPersonalEmail scored "vancouver" as a person.
eq(
  contactPoints({ contactEmail: "vancouver@example.com" }).score,
  0,
  "a branch address scores nothing -- and above all is not counted as a person"
);
eq(isDecisionInbox("manager@example.com"), true, "manager@ is a decision maker");
eq(isDecisionInbox("gm@example.com"), true, "so is gm@");
eq(isDecisionInbox("info@example.com"), false, "a front desk is not a decision maker");
eq(isDecisionInbox("jane.doe@example.com"), false, "a named person is scored as a person, not an inbox");
eq(
  contactPoints({ contactEmail: "manager@example.com" }).score,
  WEIGHTS.decisionInbox,
  "manager@ is a decision maker, not a front desk and not a person"
);
eq(WEIGHTS.decisionInbox > WEIGHTS.genericInbox, true, "a manager beats a front desk");
// Four such addresses exist in three years of outreach, so there is no evidence
// either way and the two stay level. Demoting manager@ below a personal address
// marked a confirmed sponsor down by 10 for no measured reason.
eq(WEIGHTS.decisionInbox, WEIGHTS.personalEmail, "a manager's desk is not scored below a named person on n=4");

const franchise = { company: "Popeyes Burnaby/Coquitlam", industry: "Restaurants", employees: 50_000 };
const brand = { company: "Popeyes", industry: "Restaurants", employees: 50_000 };
assert.ok(
  companyPoints(franchise).score > companyPoints(brand).score,
  "a named local outlet must outrank the national brand it belongs to"
);
checks++;
eq(companyPoints(brand).score < 0, true, "the brand at corporate is still penalised");

// Promotional-products suppliers: Promosapien gave $522, the second largest
// contribution on record, and exactly one such company was ever contacted.
assert.ok(
  companyPoints({ description: "a promotional products and branded merchandise supplier" }).score > 0,
  "a promo-products supplier scores positive"
);
checks++;
// Apollo's industry is coarse and often missing, so the description has to be
// matched as well or the storefront bonus never fires on a thin record.
eq(
  companyPoints({ description: "an independent neighbourhood coffee roaster and cafe" }).score,
  WEIGHTS.storefront,
  "a storefront is recognised from its description alone"
);

// The delta must survive the new rules: contactPoints still depends only on
// location and the three contact fields, so pass 2 stays exact.
const outletP1 = { company: "Browns Socialhouse", industry: "Restaurants", employees: 5_000, contactEmail: null };
const outletP2 = { ...outletP1, contactEmail: "brewerydistrict@example.com" };
eq(
  scoreLead(outletP1).score + (contactPoints(outletP2).score - contactPoints(outletP1).score),
  scoreLead(outletP2).score,
  "pass 1 + delta still equals a single pass once a branch address arrives"
);
// The outlet exemption is a NAME rule, not a mailbox rule: it corrects Apollo
// attributing a parent company's headcount to one shop.
eq(
  scoreLead({ company: "Browns Socialhouse Brentwood", industry: "Restaurants", employees: 5_000 }).score >= 0,
  true,
  "a chain whose name carries the neighbourhood is no longer buried by its parent's headcount"
);

// ── budget: the $20 CAD monthly cap ──────────────────────────────────────
//
// The cap is the one number a volunteer cannot be allowed to overspend by
// accident, so every rule that could quietly disable it is pinned here.

// An unpriced model is charged at the MOST expensive rate known, never zero.
// Free-by-default would let a new model pin in llm.ts spend the month invisibly.
const dearest = Math.max(...Object.values(OPENROUTER_PRICES).map((p) => p.output));
eq(priceFor("some/model-nobody-priced").output, dearest, "an unpriced model is charged at the dearest known rate");
eq(priceFor("deepseek/deepseek-r1").output, 2.5, "R1 keeps its real OpenRouter output price");

// Cost is per MILLION tokens; getting the divisor wrong by 10^6 is the whole
// difference between stopping at $20 and stopping never.
eq(openRouterCostUsd("deepseek/deepseek-r1", 1_000_000, 0), 0.7, "a million input tokens of R1 costs its input price");
eq(openRouterCostUsd("deepseek/deepseek-r1", 0, 1_000_000), 2.5, "a million output tokens of R1 costs its output price");
eq(openRouterCostUsd("deepseek/deepseek-r1", -5, -5), 0, "negative token counts cannot credit the ledger");

// Exa bills per request with ten results included, not per result.
eq(exaSearchCostUsd(6), EXA_SEARCH_USD, "a six-result search is the flat request price");
eq(exaSearchCostUsd(10), EXA_SEARCH_USD, "the tenth result is still included");
eq(exaSearchCostUsd(12) > EXA_SEARCH_USD, true, "results past the tenth cost extra");

// The environment may SET the cap, never remove it. A typo in .env.local must
// not turn the budget off.
for (const bad of ["0", "-5", "not-a-number", "", "  ", "Infinity"]) {
  process.env.API_BUDGET_CAD = bad;
  eq(capCad(), DEFAULT_CAP_CAD, `API_BUDGET_CAD="${bad}" falls back to the default cap`);
}
process.env.API_BUDGET_CAD = "35";
eq(capCad(), 35, "a valid API_BUDGET_CAD is honoured");
delete process.env.API_BUDGET_CAD;
eq(capCad(), DEFAULT_CAP_CAD, "the cap returns to the default when unset");

// The stop is >=, not >: spending exactly the cap is spent.
eq(overBudget({ spentUsd: 10, capUsd: 10, month: "2026-08" }), true, "spending exactly the cap is over budget");
eq(overBudget({ spentUsd: 9.99, capUsd: 10, month: "2026-08" }), false, "just under the cap still runs");

// A run that stops must say the number, the month and the knob.
const stopMsg = budgetStopMessage({ spentUsd: 20, capUsd: 14.26, month: "2026-08" }, new Date("2026-08-21T12:00:00Z"));
eq(/\$20\.00 CAD/.test(stopMsg), true, "the stop message names the cap");
eq(/August 2026/.test(stopMsg), true, "the stop message names the billing month");
eq(/API_BUDGET_CAD/.test(stopMsg), true, "the stop message names the knob that raises it");

eq(tokensFromChars(0), 0, "no characters is no tokens");
eq(tokensFromChars(-100), 0, "a negative char count cannot credit the estimate");
eq(tokensFromChars(4), 1, "four characters is one token");
eq(toCad(10) > 10, true, "CAD is the larger number");

// Billing month is the club's own timezone: a run at 11pm on the 31st in
// Vancouver counts against the month the student thinks it does, not UTC's.
eq(billingMonth(new Date("2026-09-01T05:00:00Z")), "2026-08", "late-evening Vancouver on the 31st bills to August");
eq(billingMonth(new Date("2026-09-01T08:00:00Z")), "2026-09", "after midnight Vancouver bills to September");

// ── a lone lead is still a lead ──────────────────────────────────────────
//
// A chunk whose candidate pool holds one company is asked for one lead, and a
// model answering that sometimes returns the object instead of a list of one.
// Both recovery paths used to read that as "no leads" and drop it silently.
const oneLead = { company: "Solo Cafe", why_fit: "independent storefront" };
eq(pluck({ leads: oneLead }, "leads")?.length, 1, "a lone lead object under the key reads as a list of one");
eq(pluck({ leads: [oneLead] }, "leads")?.length, 1, "a list of one still reads as a list of one");
eq(salvageObjects(JSON.stringify(oneLead)).length, 1, "a bare lone object is salvaged");
eq(salvageObjects("```json\n" + JSON.stringify(oneLead) + "\n```").length, 1, "a fenced lone object is salvaged");

// The non-regressions that matter more than the fix. An empty array is a parse
// SUCCESS, and agent.ts relies on pluck returning [] rather than null so it does
// not fall through to salvage and pick up whatever sibling object follows.
eq(pluck({ leads: [] }, "leads")?.length, 0, "an empty lead array stays an empty array, not null");
eq(salvageObjects('{"leads":[]}').length, 0, "an empty wrapped array salvages nothing");
eq(salvageObjects(`[${JSON.stringify(oneLead)},${JSON.stringify(oneLead)}]`).length, 2, "a bare array still salvages every element");
eq(
  salvageObjects(`{"leads":[${JSON.stringify(oneLead)},${JSON.stringify(oneLead)},{"company":"Cut`).length,
  2,
  "a truncated wrapped array still salvages the finished leads"
);


// ── scoreboard: whose work, and which week ───────────────────────────────
//
// The board is in Burnaby and the database is in UTC, so an email sent at
// 7pm Pacific on a Sunday is stamped Monday UTC. Bucketed naively it lands in
// the wrong week -- the one thing a scoreboard must never get wrong, because
// the person who did the work is the one who notices.
eq(civilDate("2026-08-24T02:30:00Z"), "2026-08-23", "a Sunday evening in Vancouver is still Sunday");
eq(civilDate("2026-08-23T18:00:00Z"), "2026-08-23", "a Sunday morning UTC is the same Sunday");
// January, when Vancouver is on standard time and the offset is an hour wider.
eq(civilDate("2026-01-05T07:30:00Z"), "2026-01-04", "PST, not PDT, at the turn of the year");

// Monday starts the week, so Sunday belongs to the Monday six days behind it
// rather than the one arriving in the morning.
eq(weekStartOf("2026-08-17"), "2026-08-17", "a Monday is its own week start");
eq(weekStartOf("2026-08-23"), "2026-08-17", "Sunday closes the week that began six days earlier");
eq(weekStartOf("2026-08-24"), "2026-08-24", "the next Monday opens a new week");
eq(weekStartOf("2026-01-01"), "2025-12-29", "a week may start in the previous year");
eq(monthOf("2026-08-23"), "2026-08", "month key is the first seven characters");

// The login box takes free text, and the live database already holds "michael"
// (13 rows) and "Michael" (1). Grouped by the raw string that is two people
// with the work split between them.
eq(actorKey(" Michael "), "michael", "case and space are noise in a name");
eq(actorKey("michael"), actorKey("MICHAEL"), "the same person, however they typed it");
eq(actorKey(null), "", "a missing name is not a person");
eq(actorKey("Michael G") === actorKey("Michael"), false, "different names stay different people");

const wk = (d: string, actor: string, kind: ScoreEvent["kind"] = "email"): ScoreEvent =>
  ({ actor, kind, at: `${d}T19:00:00Z` });
const SB_NOW = "2026-08-20T19:00:00Z"; // a Thursday; week of Aug 17, month of Aug

const sb = buildScoreboard(
  [
    wk("2026-08-18", "michael"),
    wk("2026-08-19", "Michael"),
    wk("2026-08-19", "michael", "reply"),
    wk("2026-08-03", "michael"),          // earlier in the same month
    wk("2026-07-30", "michael"),          // last month
    wk("2026-08-18", "Priya", "contact"),
    wk("2026-08-18", "priya", "dm"),
  ],
  SB_NOW
);
eq(sb.weekStart, "2026-08-17", "the scoreboard reports the week it bucketed into");
eq(sb.monthKey, "2026-08", "and the month");
eq(sb.members.length, 2, "two spellings of one name are one member");

const mike = sb.members.find((m) => m.key === "michael")!;
eq(mike.name, "michael", "display name is the spelling used most often");
eq(mike.all.emails, 4, "all-time counts every email regardless of week");
eq(mike.month.emails, 3, "the July send is outside this month");
eq(mike.week.emails, 2, "and only two landed in this week");
eq(mike.all.replies, 1, "replies are counted apart from sends");
eq(mike.replyRate, 0.25, "reply rate is replies over messages sent");

const priya = sb.members.find((m) => m.key === "priya")!;
eq(sent(priya.all), 1, "a DM is a message sent");
eq(priya.all.emails, 0, "but it is not an email");
eq(priya.all.contacts, 1, "hand-added contacts are their own count");
eq(priya.replyRate, 0, "nothing has come back yet, which is a rate, not unknown");

eq(sb.team.emails, 4, "team totals sum the members");
eq(sb.team.dms, 1, "across both channels");

// Attribution is the whole point, so work with no name on it is counted for the
// team and given to nobody.
const orphan = buildScoreboard([{ actor: "  ", kind: "email", at: "2026-08-18T19:00:00Z" }], SB_NOW);
eq(orphan.members.length, 0, "a blank name does not create a member");
eq(orphan.team.emails, 1, "but the team total still sees the work");
eq(buildScoreboard([{ actor: "michael", kind: "email", at: null }], SB_NOW).team.emails, 0, "an undated event cannot be placed and is dropped");

// Achievements are all-time facts about work, so they must not appear on an
// empty board and must not be handed to the wrong person.
eq(mike.achievements.includes("first-send"), true, "the earliest sender holds First Send");
eq(priya.achievements.includes("first-send"), false, "and nobody else does");
eq(mike.achievements.includes("first-reply"), true, "one reply earns First Reply");
eq(priya.achievements.includes("first-reply"), false, "zero replies does not");
eq(mike.achievements.includes("sent-10"), false, "four sends is not ten");
eq(
  buildScoreboard(
    Array.from({ length: 10 }, () => wk("2026-08-18", "michael")),
    SB_NOW
  ).members[0].achievements.includes("sent-10"),
  true,
  "ten is"
);
eq(buildScoreboard([], SB_NOW).members.length, 0, "an empty board has no members and no badges");
eq(buildScoreboard([], SB_NOW).team.wins, 0, "and no phantom wins");

// Ranking is by this week first: the scoreboard's job is to show what is
// happening now, not to freeze last term's leader at the top forever.
const ranked = buildScoreboard(
  [wk("2026-07-01", "Old"), wk("2026-07-02", "Old"), wk("2026-07-03", "Old"), wk("2026-08-18", "New")],
  SB_NOW
);
eq(ranked.members[0].key, "new", "this week outranks a bigger all-time total");


// ── the Slack announcement ───────────────────────────────────────────────
//
// This goes to the whole club, so it must never say something the database
// does not know. The two failure modes that matter are naming the wrong person
// and printing a number that was never entered.
const win = { company: "Bloom Bakery", owner: "Priya", amount: null, wonType: "in_kind", what: "200 pastries for the launch" };
ok(winMessage(win).includes("Priya"), "the announcement names who landed it");
ok(winMessage(win).includes("Bloom Bakery"), "and the sponsor");
ok(winMessage(win).includes("200 pastries"), "an in-kind win says what was given");
ok(winMessage(win).includes("in-kind"), "and calls it in-kind");
ok(!winMessage(win).includes("$"), "an in-kind win never prints a dollar figure");
ok(
  !winMessage({ ...win, what: null }).includes("undefined"),
  "a win with nothing written about it still reads as a sentence"
);
ok(winMessage({ ...win, owner: null }).includes("the External team"), "an unowned win credits the team, not nobody");
ok(winMessage({ ...win, owner: "   " }).includes("the External team"), "and a whitespace name is no name");
eq(
  winMessage({ ...win, wonType: "monetary", amount: 2500 }).includes("$2,500 CAD"),
  true,
  "a monetary win prints the amount that was actually entered"
);
ok(
  !winMessage({ ...win, wonType: "monetary", amount: null }).includes("$"),
  "and prints no amount when none was"
);
// Slack's mrkdwn eats raw angle brackets as link syntax.
ok(!winMessage({ ...win, company: "<script>" }).includes("<script>"), "company names are escaped, not interpreted");

// The amount question already tells people to leave it blank for in-kind, which
// is why a blank cannot mean in-kind on its own -- it also means "not settled".
ok(amountQuestion("Bloom").includes("blank"), "the amount question offers a way out");
ok(inKindQuestion("Bloom").includes("Bloom"), "the follow-up names the company being asked about");
ok(inKindQuestion("Bloom").toLowerCase().includes("cancel"), "and says what cancelling means");

// boardLines -- the board as prompt text. A stage the query returned nothing for
// must still state "0 leads": an absent line reads to the model as missing data,
// which is what made "have we closed any sponsors?" refuse on a board whose
// honest answer was "none yet".
const STAGES = [{ id: "prospects", label: "Prospects" }, { id: "closed_won", label: "Closed / Won" }];
eq(boardLines(STAGES, []), ["- Prospects: 0 leads", "- Closed / Won: 0 leads"],
   "every stage reports, even when the query returned no rows at all");
eq(boardLines(STAGES, [{ status: "prospects", n: 2, total: 0, companies: "A, B" }]),
   ["- Prospects: 2 leads (A, B)", "- Closed / Won: 0 leads"],
   "a stage missing from the rows still states zero");
eq(boardLines(STAGES, [{ status: "closed_won", n: 1, total: 1500, companies: "A" }])[1],
   "- Closed / Won: 1 lead, $1,500 total (A)", "money and singular agreement");
eq(boardLines(STAGES, [{ status: "prospects", n: 3, total: 0, companies: "AAA, BBB, CCC" }], 5)[0],
   "- Prospects: 3 leads (AAA, )", "the company list is clipped, the count never is");
eq(boardLines(STAGES, [{ status: "prospects", n: 1, total: 0 }])[0],
   "- Prospects: 1 lead ()", "a null company list does not throw");

// ── intent fallback ─────────────────────────────────────────────────────────
// Only reached when the planner call itself fails, so the bar is: never send a
// real search request to the answer branch, and never spend Exa credit on
// "thanks". Everything it cannot positively identify as small talk searches.
for (const greeting of ["hi", "Hey!", "hello there", "thanks", "Thank you!", "thx", "cheers", "ok", "got it", "never mind", "bye", "good morning", "sounds good", ""]) {
  ok(looksConversational(greeting), `"${greeting}" is small talk, not a search`);
}
// Adjectives that are small talk ALONE and ordinary openers in front of a
// request. These were all silently declined -- the guard against refusing to
// search was itself refusing to search.
for (const adjectiveLed of [
  "great gyms near SFU",
  "nice coffee shops in Burnaby",
  "perfect bakeries Langley",
  "cool climbing gyms Burnaby",
  "ok escape rooms Vancouver",
  "awesome yoga studios",
]) {
  ok(!looksConversational(adjectiveLed), `"${adjectiveLed}" is a search, not a pleasantry`);
}
// The same words alone are still small talk.
for (const bare of ["great", "great!", "ok", "cool.", "nice", "perfect!", "got it", "sounds good"]) {
  ok(looksConversational(bare), `"${bare}" on its own is still small talk`);
}

for (const request of [
  "coffee shops burnaby",
  "credit unions and banks in the Lower Mainland with community grant programs",
  "20 more",
  "same thing for Richmond",
  "hey can you find me 10 bakeries in Burnaby",
  "thanks, now find climbing gyms near SFU as well",
  "escape rooms",
  "gyms",
]) {
  ok(!looksConversational(request), `"${request}" must still run a search`);
}

// ── targeting policy ────────────────────────────────────────────────────────
// One file now states each rule twice on purpose -- once as prose for the
// model, once as a pattern for the code -- and the whole point of putting them
// side by side is that the two halves cannot drift. These assertions are what
// enforces that, so they check the PAIRS, not each half alone.

// The museum carve-out. This is the drift that actually happened: the prompts
// carved museums out of "non-profits that raise money" and the regex never did,
// so a -50 penalty was landing on two confirmed past sponsors.
ok(HARD_EXCLUSIONS.includes("IMPORTANT CARVE-OUT"), "the museum carve-out is still stated to the model");
ok(!WRONG_SIDE.test("museums and institutions"), "museums are not on the wrong side of the transaction");
ok(STOREFRONT.test("museums and institutions"), "museums are consumer-facing");
ok(WRONG_SIDE.test("higher education"), "universities still receive rather than give");
ok(WRONG_SIDE.test("non-profit organization management"), "fundraising non-profits are still excluded");

// Every prompt that ships has to carry the rules it is responsible for.
for (const mode of ["sponsor", "sales"] as const) {
  ok(planPrompt(mode).length > 400, `planPrompt(${mode}) is not empty`);
  ok(analystSystemPrompt(mode).length > 400, `analystSystemPrompt(${mode}) is not empty`);
}
ok(planPrompt("sponsor").includes("NEVER target other student clubs"),
   "the planner is still told not to search for student clubs");
ok(planPrompt("sponsor").includes("SPECIFIC LOCAL BRANCH"),
   "the planner is still told to target the branch, not head office");
ok(analystSystemPrompt("sponsor").includes("HARD EXCLUSIONS"),
   "the analyst still gets the exclusion list");
ok(analystSystemPrompt("sponsor").includes("RANK BY WHO CAN SAY YES"),
   "the analyst still gets the ranking rule");
ok(!planPrompt("sales").includes("HARD EXCLUSIONS"),
   "sales mode does not inherit the sponsor exclusions");

// The two wrong-side rules differ ON PURPOSE, and the difference is the thing
// worth pinning: WRONG_SIDE is a -50 scoring penalty matched against Apollo's
// structured industry only; raisesOwnFunds only softens an ask, so it can
// afford to match the company NAME and to catch what WRONG_SIDE leaves alone.
ok(raisesOwnFunds("Burnaby Arts Council", null), "a council raises its own funds");
ok(raisesOwnFunds("Vancouver Heritage Society", null), "so does a society");
ok(raisesOwnFunds("Acme Widgets", "non-profit organization management"), "industry counts too");
ok(!WRONG_SIDE.test("Burnaby Arts Council"), "but WRONG_SIDE does not score a council down on its name");
ok(!raisesOwnFunds("Aster Cafe", "restaurants"), "an ordinary business may still be asked for money");
ok(!raisesOwnFunds(null, null), "an unknown lead is not assumed to be fundraising");

// The promotional-supplier shape is named in the prose and scored in the code.
ok(planPrompt("sponsor").includes("Promotional-products"), "promo suppliers are still named to the planner");
ok(PROMO_SUPPLIER.test("promotional products and branded apparel"), "promo suppliers are still scored");

// The club itself, and the membership bodies it would have to pay to join.
for (const own of ["Simon Fraser University", "SFU Recreation", "sfu", " Simon Fraser Student Society"]) {
  ok(isOwnOrganisation(own), `"${own}" is the club's own university, not a sponsor`);
}
for (const other of ["Simone's Bakery", "Safeway", "SFUEL Energy Drinks"]) {
  ok(!isOwnOrganisation(other), `"${other}" is a real prospect`);
}
for (const body of ["Burnaby Board of Trade", "Greater Vancouver Chamber of Commerce", "Hastings North Business Improvement Association"]) {
  ok(isMembershipName(body), `"${body}" is a membership body Enactus would pay to join`);
}
ok(!isMembershipName("Trade Winds Coffee"), "a trading name is not a trade association");

// ── per-chunk reasoning ─────────────────────────────────────────────────────
// The bug this replaces: every chunk was handed trace.slice(0, 3000), so the
// chunk holding candidates 10-12 read an argument about candidates 1-3.
const NAMES = ["Aster Cafe", "Bellweather Books", "Cinder Climbing", "Drift Yoga", "Ember Bakery", "Fathom Escape"];
const TRACE = [
  "Working through the shortlist against the club's actual asks.",
  "[1] Aster Cafe -- owner-operated, names the owner on the about page. Strong.",
  "[2] Bellweather Books -- independent, student customers, plausible voucher.",
  "[3] Cinder Climbing -- day passes are exactly the $25-300 shape.",
  "[4] Drift Yoga -- a free class costs them little and wins a regular.",
  "[5] Ember Bakery -- no named contact anywhere on the site.",
  "[6] Fathom Escape -- escape rooms have converted before.",
  "Overall the first three are the strongest.",
].join("\n\n");

const chunk1 = reasoningFor(TRACE, { names: NAMES, first: 0, count: 3, maxChars: 3000 });
const chunk2 = reasoningFor(TRACE, { names: NAMES, first: 3, count: 3, maxChars: 3000 });
ok(chunk1.includes("Aster Cafe") && chunk1.includes("Cinder Climbing"), "chunk 1 gets its own candidates");
ok(!chunk1.includes("Drift Yoga"), "chunk 1 is not handed chunk 2's candidates");
ok(chunk2.includes("Drift Yoga") && chunk2.includes("Fathom Escape"), "chunk 2 gets its own candidates");
ok(!chunk2.includes("Aster Cafe"), "chunk 2 is no longer reading about candidate [1]");
ok(chunk2.includes("Overall the first three"), "general blocks still reach every chunk");
ok(chunk1.indexOf("Aster Cafe") < chunk1.indexOf("Working through"),
   "a chunk's own reasoning is laid down before the general preamble");

// Attribution by name, for the blocks where R1 drops the marker after the
// first mention -- which it does constantly.
const NAMED = "Aster Cafe looks best of the lot.\n\nDrift Yoga would need a manager's approval.";
ok(reasoningFor(NAMED, { names: NAMES, first: 0, count: 3, maxChars: 3000 }).includes("Aster Cafe looks best"),
   "a block with no [n] marker is still attributed by company name");
ok(!reasoningFor(NAMED, { names: NAMES, first: 0, count: 3, maxChars: 3000 }).includes("Drift Yoga"),
   "and is not given to the chunk that does not own it");

// Degrade exactly to the old behaviour when R1 never reached these candidates,
// which is what happens whenever the reasoning budget aborts mid-trace.
const SHORT = "[1] Aster Cafe -- strong.\n\n[2] Bellweather Books -- strong.";
eq(reasoningFor(SHORT, { names: NAMES, first: 3, count: 3, maxChars: 3000 }), SHORT,
   "a chunk R1 never reached falls back to the head of the trace");
eq(reasoningFor("", { names: NAMES, first: 0, count: 3, maxChars: 3000 }), "", "an empty trace stays empty");
eq(reasoningFor(TRACE, { names: NAMES.slice(0, 2), first: 0, count: 3, maxChars: 3000 }), TRACE,
   "a run small enough to be one chunk is not sliced at all");
ok(reasoningFor(TRACE, { names: NAMES, first: 0, count: 3, maxChars: 60 }).length <= 60,
   "the character cap is honoured");

// ── funnel shaping ──────────────────────────────────────────────────────────
// The pool is cut to roughly twice the requested lead count before any model
// sees it, so order here decides what is CONSIDERED, not merely what ranks
// well. Concatenation would hand the whole pool to whichever group is first.
eq(interleave([[1, 3, 5], [2, 4, 6]]), [1, 2, 3, 4, 5, 6], "two even groups alternate");
eq(interleave([["a"], ["b", "c", "d"]]), ["a", "b", "c", "d"], "a short group does not stall the rest");
eq(interleave([[], [1, 2]]), [1, 2], "an empty group does not waste its turn");
eq(interleave([]), [], "no groups is not an error");
eq(interleave([[1, 2]]), [1, 2], "one group passes through unchanged");

// The property that matters: a channel returning far fewer rows still gets an
// even share of the cut, which is the whole reason Places is interleaved rather
// than concatenated after Exa.
const fewPlaces = ["p1", "p2"];
const manyExa = Array.from({ length: 20 }, (_, i) => `e${i + 1}`);
const cut = interleave([fewPlaces, manyExa]).slice(0, 8);
eq(cut.filter((x) => x.startsWith("p")).length, 2, "both Places rows survive a cut Exa would have flooded");

// The cut is fixed, so an even share is a REALLOCATION, not a widening: with
// both channels live, Exa reaches the model with half of what it used to.
const exaOnlyCut = interleave([[], manyExa]).slice(0, 12);
const bothCut = interleave([fewPlaces.concat(manyExa.map((e) => "p" + e)), manyExa]).slice(0, 12);
eq(exaOnlyCut.filter((x) => x.startsWith("e")).length, 12, "with no Places rows, Exa fills the whole cut");
eq(bothCut.filter((x) => x.startsWith("e")).length, 6, "with Places live, Exa gets half of it");

eq(partition([1, 2, 3, 4], (n) => n % 2 === 0), [[2, 4], [1, 3]], "partition keeps order inside each half");
eq(partition([], () => true), [[], []], "partition of nothing is two empty halves");

// /contents is billed per page with no per-request component -- it runs no
// search. A run that enriches nothing must cost nothing.
eq(exaContentsCostUsd(0), 0, "enriching no pages is free");
eq(exaContentsCostUsd(12), 12 * EXA_CONTENTS_PAGE_USD, "contents is charged per page");
// Not free, and not cheaper than a search per page: a 10-result search bundles
// its pages for $0.007, while ten /contents pages are $0.010. That is why
// enrichment runs AFTER the pool is cut rather than over everything found.
ok(exaContentsCostUsd(10) > exaSearchCostUsd(10), "ten enriched pages cost more than a ten-result search");
ok(exaContentsCostUsd(12) < 2 * exaSearchCostUsd(25), "a cut-sized enrichment stays under two wide searches");

// ── run trace ───────────────────────────────────────────────────────────────
const t = newTrace({ targetCount: 10, askedFor: 10 });
eq(t.delivered, 0, "a new trace has delivered nothing");
eq(t.dropped, {}, "a new trace has dropped nothing");

// Degradations are deduplicated: they happen once per chunk, not once per run,
// and a trace repeating one sentence four times is harder to read.
note(t, "Apollo unreachable");
note(t, "Apollo unreachable");
note(t, "ledger unwritable");
eq(t.notes, ["Apollo unreachable", "ledger unwritable"], "notes are recorded once each");

// Null, not the run's total. A run that spent $0.40 and delivered nothing has
// no cost per lead, and reporting $0.40 would make it the cheapest run of the
// month in any average taken over this field.
eq(costPerLead(0.4, 0), null, "a run that delivered nothing has no cost per lead");
eq(costPerLead(0.4, 0), null, "and not its total cost either");
eq(costPerLead(0.5, 10), 0.05, "cost per lead divides");
eq(costPerLead(0, 10), 0, "a free run costs nothing per lead");

t.delivered = 4;
t.found = 40;
t.alreadyKnown = 9;
t.candidates = ["a.ca", "b.ca"];
t.truncated = true;
const summary = traceSummary(t, 0.25);
ok(summary.includes("4/10 leads"), "the summary states delivered against target");
ok(summary.includes("40 found"), "the summary states what discovery returned");
ok(summary.includes("9 already known"), "the summary states the board overlap");
ok(summary.includes("$0.2500"), "the summary states the cost");
ok(summary.includes("$0.0625/lead"), "the summary states the cost per lead");
ok(summary.includes("truncated"), "the summary says when structuring was cut short");
ok(summary.includes("Apollo unreachable"), "the summary carries the degradations");
ok(!traceSummary(newTrace({ targetCount: 5, askedFor: null }), 0.1).includes("/lead"),
   "a run with no leads reports no per-lead figure");

// ── resumable runs ──────────────────────────────────────────────────────────
// Biased towards continuing inline: a handoff costs a round trip and a cold
// start, so it has to buy the analysis a budget worth spending.
ok(!shouldHandOff(45_000, 30_000), "plenty of clock left means run straight on");
ok(shouldHandOff(9_000, 30_000), "nine seconds is not enough to reason in");
ok(shouldHandOff(0, 30_000), "a spent budget always hands off");
ok(!shouldHandOff(30_000, 30_000), "exactly enough is enough");

// A state written by a different build is discarded, never half-read: the cost
// of refusing a resume is a repeated search, the cost of guessing at one is a
// run that reasons over the wrong candidates.
const goodState = { v: RESUME_VERSION, phase: "analysis", input: { candidates: [{}] }, trace: {}, costUsd: 0.1 };
ok(isResumable(goodState), "a state from this build resumes");
ok(!isResumable({ ...goodState, v: RESUME_VERSION + 1 }), "a newer state is refused");
ok(!isResumable({ ...goodState, v: RESUME_VERSION - 1 }), "an older state is refused");
ok(!isResumable({ ...goodState, input: null }), "a state with no input is refused");
ok(!isResumable(null), "no state at all is refused");
ok(!isResumable("{}"), "a string is not a state");
ok(isResumable({ ...goodState, phase: "contacts" }), "the contacts phase resumes too");
ok(!isResumable({ ...goodState, phase: "reasoning" }), "an unknown phase is refused");
ok(!isResumable({ ...goodState, phase: undefined }), "a state with no phase is refused");

// A handoff must not close the transcript: the run is still going, in the
// invocation the client is about to start. Marking it done here would end the
// turn over a run that has produced no leads yet.
const midRun = applyRunEvent([newTurn<string>("cafes in burnaby")], {
  type: "continue",
  runId: "r1",
  message: "picking up with a fresh budget",
});
eq(midRun[0].done, false, "a handoff does not end the turn");
eq(midRun[0].steps.at(-1)?.step, "continue", "a handoff shows as a step in the transcript");
eq(midRun[0].error, "", "a handoff is not an error");

// ── contact phase ───────────────────────────────────────────────────────────
// Firecrawl bills in credits and what a credit costs depends on the plan, which
// this code cannot know. Unpriced is counted, never guessed at: a cap enforced
// against a total that silently excludes a provider is worse than one that
// admits the gap, and the run says so out loud when it happens.
eq(firecrawlCreditUsd(undefined), null, "an unset price is unknown, not zero");
eq(firecrawlCreditUsd(""), null, "an empty price is unknown");
eq(firecrawlCreditUsd("not a number"), null, "an unparseable price is unknown");
eq(firecrawlCreditUsd("-1"), null, "a negative price is unknown");
eq(firecrawlCreditUsd("0.002"), 0.002, "a set price is used");
eq(firecrawlCreditUsd("0"), 0, "an explicit zero is a price, not an absence");

eq(firecrawlLookupCostUsd(5, null), 0, "an unpriced provider adds nothing to the cap");
eq(firecrawlLookupCostUsd(5, 0.002), 5 * FIRECRAWL_CREDITS_PER_LOOKUP * 0.002, "lookups are priced per credit");
eq(firecrawlLookupCostUsd(0, 0.002), 0, "no lookups cost nothing");

// The transcript must show what the board shows once a contact is found.
type CardForUpdate = { id: string; contact_name: string | null };
const beforeContact = applyRunEvent([newTurn<CardForUpdate>("cafes")], {
  type: "lead",
  lead: { id: "L1", contact_name: null },
});
const afterContact = applyRunEvent(beforeContact, {
  type: "lead_update",
  lead: { id: "L1", contact_name: "Dana Okafor" },
});
eq(afterContact[0].leads.length, 1, "an update replaces the card rather than adding a second one");
eq(afterContact[0].leads[0].contact_name, "Dana Okafor", "and carries the contact that was found");
const unknownUpdate = applyRunEvent(beforeContact, {
  type: "lead_update",
  lead: { id: "L2", contact_name: "Sam Rivera" },
});
eq(unknownUpdate[0].leads.length, 2, "a lead the turn never saw is shown rather than dropped");

// ── company identity ────────────────────────────────────────────────────────
// Every case below is an incident recorded in this codebase's own comments.

// "Xenon Pharmaceuticals Inc." and "Xenon Pharmaceuticals" arrived as two cards
// in one Burnaby run. Same company, two volunteers about to email it.
eq(entityKey("Xenon Pharmaceuticals Inc."), entityKey("Xenon Pharmaceuticals"),
   "a legal suffix is not a different company");
eq(entityKey("Nature's Path"), entityKey("Natures Path"), "an apostrophe is not a different company");
eq(entityKey("Purdys Chocolatier "), entityKey("purdys chocolatier"),
   "case and trailing space are not a different company");
eq(entityKey("Otter Co-Op"), entityKey("Otter Co Op"), "punctuation is not a different company");

// And the case the old exact index gets WRONG in the other direction. score.ts
// pays a bonus for a name that carries a neighbourhood precisely because these
// are two prospects with two managers, either of whom can say yes.
ok(entityKey("Popeyes Burnaby") !== entityKey("Popeyes Coquitlam"),
   "two outlets of one brand are two prospects");
ok(entityKey("Oxygen Yoga & Fitness Kensington") !== entityKey("Oxygen Yoga & Fitness Brentwood"),
   "two studios of one brand are two prospects");
eq(entityKey("Popeyes Burnaby"), entityKey("Popeyes", "Burnaby, BC"),
   "the branch is the same whether the name or the location says so");

// "Grosvenor" and "Grosvenor (Burnaby FC)" were four cards for two companies.
// The bracketed qualifier names the outlet, so it belongs in the key.
eq(entityKey("Grosvenor (Burnaby FC)"), entityKey("Grosvenor Burnaby"),
   "a bracketed neighbourhood identifies the same outlet as a plain one");

// The name wins over the location column: Apollo resolves a franchise to its
// parent, so location often holds a head office this row is not.
eq(entityKey("Popeyes Coquitlam", "Burnaby, BC"), entityKey("Popeyes Coquitlam"),
   "a name that names its outlet is not overridden by a head-office location");

eq(localityOf("Browns Socialhouse Lougheed"), "lougheed", "a locality inside a name is found");
eq(localityOf("New West Coffee"), "newwest", "spacing in a locality does not matter");
eq(localityOf("Aster Bakery"), "", "a name with no locality has none");
eq(localityOf(null), "", "no text has no locality");
eq(baseNameOf("The Old Spaghetti Factory Ltd."), "the old spaghetti factory", "legal suffixes are dropped");

// A name that is nothing but a locality must not reduce to an empty key that
// collides with every other such name.
ok(entityKey("Vancouver") !== "", "a name that is only a place still has a key");
ok(entityKey("Vancouver") !== entityKey("Richmond"), "and is not the same as another place");

// A shared domain settles identity outright, whatever the model called them.
ok(sameCompany(
     { company: "Aster Cafe", domain: "astercafe.ca" },
     { company: "Aster Coffee Roasters", domain: "astercafe.ca" }),
   "one website is one company");
ok(!sameCompany({ company: "Aster Cafe" }, { company: "Bellweather Books" }),
   "different companies stay different");

// ── one person, one spelling ────────────────────────────────────────────────
// The live board held "michael" and "Michael" as two people. The scoreboard was
// repaired by grouping case-insensitively, which fixes the totals and not the
// cause: the owner filter and every "created by" line still show whichever
// spelling was typed that day.
const TEAM = ["Michael", "Priya Raman", "Sam"];
eq(canonicalName("michael", TEAM), "Michael", "a known name keeps the team's spelling");
eq(canonicalName("MICHAEL", TEAM), "Michael", "however it was typed");
eq(canonicalName("  Michael  ", TEAM), "Michael", "surrounding space is not a different person");
eq(canonicalName("priya  raman", TEAM), "Priya Raman", "a doubled space is not a different person");
eq(canonicalName("Michael", []), "Michael", "with no history, the typed name stands");

// Exact, case aside, and nothing more. A club with two Michaels is not
// unusual, and silently merging two volunteers' work is worse than two
// spellings of one.
eq(canonicalName("Mike", TEAM), "Mike", "a nickname is NOT assumed to be the same person");
eq(canonicalName("Michael G", TEAM), "Michael G", "a name with a surname is NOT merged into one without");
eq(canonicalName("Michaela", TEAM), "Michaela", "a longer name that starts the same is a different person");

// "Sam Okonkwo" and "Sam" are different keys and therefore different people --
// deliberately, per the rule above. Where two KNOWN entries do share a key, the
// board has both spellings already and the most recent one wins, because
// `known` arrives most-recent-first.
eq(canonicalName("sam", ["Sam Okonkwo", "Sam"]), "Sam",
   "a surname is a different key, so the bare name matches the bare name");
eq(canonicalName("SAM", ["Sam", "sam"]), "Sam", "the most recent of two known spellings wins");
eq(canonicalName("sam", ["sam", "Sam"]), "sam", "and it is genuinely the most recent, not the tidiest");

eq(canonicalName("", TEAM), "", "an empty name stays empty for the caller to default");
eq(canonicalName("   ", TEAM), "", "whitespace only is empty too");
eq(canonicalName("x".repeat(60), []).length, 40, "a long name is still capped");
eq(nameKey("  Priya   Raman "), "priya raman", "the comparison form ignores case and spacing");
eq(nameKey(null), "", "no name has an empty key");

console.log(`selfcheck: ${checks} assertions passed`);
