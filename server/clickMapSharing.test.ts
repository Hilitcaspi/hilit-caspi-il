import { describe, expect, it } from "vitest";
import { emptyClickMap } from "../shared/clickMap";
import { buildClickMapMessages, clickMapWhatsAppPhone, clickMapWhatsAppUrl } from "../shared/clickMapSharing";
const url = `https://hilitcaspi.com/click-map#${"a".repeat(64)}`;
const base = { firstName: "שם בדיקה", url, document: null, preparation: null };
describe("Click Map share messages", () => {
  it("asks only unanswered preparation questions", () => {
    const result = buildClickMapMessages({ ...base, preparation: { relationship: "עניתי", essentials: "   " } });
    expect(result.beforeWhatsApp).not.toContain("איזו זוגיות חשוב לך לבנות עכשיו?");
    expect(result.beforeWhatsApp).toContain("אילו שני דברים חיוניים");
    expect(result.beforeWhatsApp).not.toContain("כמה מפגשים בשבוע");
    expect(result.beforeWhatsApp).toContain(url);
  });
  it("acknowledges preparation that is already complete", () => {
    const result = buildClickMapMessages({ ...base, preparation: { relationship: "א", knowMe: "ב", changed: "ג", essentials: "ד" } });
    expect(result.beforeWhatsApp).toContain("תשובות ההכנה כבר נשמרו");
    expect(result.beforeWhatsApp).not.toContain("1.");
  });
  it("uses published open questions after the meeting, never pre-meeting questions", () => {
    const result = buildClickMapMessages({ ...base, document: { ...emptyClickMap(), openQuestions: ["איזה מרחק מעשי לך?", ""] } });
    expect(result.afterWhatsApp).toContain("1. איזה מרחק מעשי לך?");
    expect(result.afterWhatsApp).not.toContain("לקראת הפגישה");
    expect(result.afterWhatsApp).not.toContain("מה השתנה מאז");
    expect(result.afterWhatsApp).toContain("התוספות נשמרות לצד המפה");
  });
  it("includes the real DNA name supplied by the profile projection", () => {
    const result = buildClickMapMessages({ ...base, profileContext: { facts: [], knownAnswers: {}, dna: { code: "anchor", label: "העוגן היציב", subtitle: "יציבות" } } });
    expect(result.beforeWhatsApp).toContain("העוגן היציב");
    expect(result.beforeSms).toContain(url);
    expect(result.beforeSms).not.toContain("העוגן");
  });
  it.each(["https://evil.example/#"+"a".repeat(64), url+"?utm_source=wa", "https://hilitcaspi.com/click-map?token="+"a".repeat(64), url.toUpperCase()])("rejects unsafe share URL %s", value => {
    expect(() => buildClickMapMessages({ ...base, url: value })).toThrow();
  });
});
describe("WhatsApp addressed links", () => {
  it.each([["050-123-4567", "972501234567"], ["+972 (50) 123 4567", "972501234567"], ["00972501234567", "972501234567"], ["501234567", "972501234567"], ["+1 202 555 0123", "12025550123"]])("normalizes %s", (phone, expected) => expect(clickMapWhatsAppPhone(phone)).toBe(expected));
  it.each([null, undefined, "", "0501234567 / 0521234567", "05012345670521234567", "9720501234567", "1+2025550123", "55555", "hello"])('uses chooser for absent/invalid/ambiguous phone %s', phone => expect(clickMapWhatsAppPhone(phone)).toBeNull());
  it("encodes text exactly, preserving the fragment inside the message", () => {
    const message = "שלום\n"+url;
    const result = new URL(clickMapWhatsAppUrl("0501234567", message));
    expect(result.pathname).toBe("/972501234567");
    expect(result.searchParams.get("text")).toBe(message);
    expect(result.hash).toBe("");
    expect(new URL(clickMapWhatsAppUrl(null, message)).pathname).toBe("/");
  });
});
