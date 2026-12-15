import assert from "node:assert/strict";
import test from "node:test";
import { CLICK_MAP_QUESTIONS, emptyClickMap } from "./clickMap";
import { buildClickMapMessages, clickMapWhatsAppUrl } from "./clickMapSharing";

const url = `https://hilitcaspi.com/click-map#${"a".repeat(64)}`;
const input = { firstName: "שם בדיקה", url, document: null, preparation: null };

test("before maps use preparation copy in both WhatsApp choices without claiming a completed meeting", () => {
  const messages = buildClickMapMessages({
    ...input,
    document: {
      ...emptyClickMap(),
      phase: "before",
      openQuestions: ["SYNTHETIC_AFTER_ONLY"],
    },
    preparation: { lookingFor: "SYNTHETIC_SAVED_YES" },
    profileContext: {
      facts: [],
      dna: { code: "anchor", label: "SYNTHETIC_DNA", subtitle: "" },
      knownAnswers: {},
    },
  });
  assert.equal(messages.afterWhatsApp, messages.beforeWhatsApp);
  assert.ok(messages.beforeWhatsApp.includes("לקראת הפגישה שלנו"));
  assert.ok(messages.beforeWhatsApp.includes("SYNTHETIC_DNA"));
  assert.ok(messages.beforeWhatsApp.includes("מה לא · מה לא מתאים לי"));
  assert.ok(!messages.beforeWhatsApp.includes("מה כן · מה חשוב לי למצוא"));
  for (const phrase of [
    "זה הסיכום מהפגישה שלנו",
    "התרשמות מהפגישה",
    "SYNTHETIC_AFTER_ONLY",
    "אישור סופי",
    "נבנה יחד",
  ])
    assert.ok(!messages.beforeWhatsApp.includes(phrase), phrase);
  assert.ok(messages.beforeSms.includes("לפני הפגישה שלנו"));
  assert.equal(
    new URL(clickMapWhatsAppUrl(null, messages.afterWhatsApp)).searchParams.get(
      "text"
    ),
    messages.beforeWhatsApp
  );
});

test("only unanswered current before questions are shared and question count is data driven", () => {
  const before = CLICK_MAP_QUESTIONS.filter(q => q.phase === "before");
  const complete = Object.fromEntries(before.map(q => [q.id, "עניתי"]));
  const done = buildClickMapMessages({ ...input, preparation: complete });
  assert.ok(done.beforeWhatsApp.includes("תשובות ההכנה כבר נשמרו"));
  assert.ok(!done.beforeWhatsApp.includes("1."));
  const partial = buildClickMapMessages({
    ...input,
    preparation: { ...complete, notForMe: "   " },
  });
  assert.ok(partial.beforeWhatsApp.includes("1. מה לא · מה לא מתאים לי"));
  assert.ok(!partial.beforeWhatsApp.includes("2."));
  for (const question of CLICK_MAP_QUESTIONS.filter(q => q.phase === "meeting"))
    assert.ok(!partial.beforeWhatsApp.includes(question.title), question.id);
});

test("legacy absent phase and explicit after preserve summary and finalization sharing", () => {
  for (const phase of [undefined, "after"] as const) {
    const document = {
      ...emptyClickMap(),
      ...(phase ? { phase } : {}),
      openQuestions: ["SYNTHETIC_OPEN", " "],
    };
    const messages = buildClickMapMessages({ ...input, document });
    assert.ok(messages.afterWhatsApp.includes("זה הסיכום מהפגישה שלנו"));
    assert.ok(messages.afterWhatsApp.includes("1. SYNTHETIC_OPEN"));
    assert.ok(!messages.afterWhatsApp.includes("2."));
    assert.ok(messages.afterWhatsApp.includes("אישור סופי שהמפה מדויקת לך"));
    assert.ok(!messages.afterWhatsApp.includes("לקראת הפגישה"));
    assert.ok(messages.afterWhatsApp.endsWith(url));
  }
});

test("unsafe bearer URLs remain rejected", () => {
  for (const unsafe of [
    url + "?utm_source=test",
    url.replace("hilitcaspi.com", "evil.test"),
    "https://hilitcaspi.com/click-map?token=" + "a".repeat(64),
  ])
    assert.throws(() => buildClickMapMessages({ ...input, url: unsafe }));
});
