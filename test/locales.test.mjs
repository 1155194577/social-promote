import assert from "node:assert/strict";
import test from "node:test";
import { languageNames, resolveLocale, translator } from "../app/locales/index.ts";
import en from "../app/locales/en.json" with { type: "json" };
import zhHK from "../app/locales/zh-HK.json" with { type: "json" };
import zhCN from "../app/locales/zh-CN.json" with { type: "json" };

test("a valid saved choice overrides browser preferences", () => {
  assert.equal(resolveLocale("en", ["zh-HK"]), "en");
  assert.equal(resolveLocale("zh-HK", ["zh-CN", "en-US"]), "zh-HK");
  assert.equal(resolveLocale("invalid", ["zh-CN", "en-US"]), "zh-CN");
});

test("browser preferences resolve in order and respect Chinese script and region", () => {
  for (const tag of ["zh-HK", "zh-tw", "zh-MO", "zh-Hant", "zh-Hant-CN"]) {
    assert.equal(resolveLocale(null, ["fr-FR", tag, "en-US"]), "zh-HK", tag);
  }
  for (const tag of ["zh", "zh-CN", "zh-SG", "zh-Hans", "zh-Hans-HK"]) {
    assert.equal(resolveLocale(null, ["fr-FR", tag, "en-US"]), "zh-CN", tag);
  }
  assert.equal(resolveLocale(null, ["en-GB", "zh-HK"]), "en");
  assert.equal(resolveLocale(null, ["fr-FR"]), "en");
  assert.equal(resolveLocale(null, []), "en");
});

test("every available language supplies the same messages and placeholders", () => {
  const catalogs = { en, "zh-HK": zhHK, "zh-CN": zhCN };
  const tokens = (message) => [...message.matchAll(/\{\w+\}/g)].map(([token]) => token).sort();
  assert.deepEqual(Object.keys(catalogs), Object.keys(languageNames));
  for (const [locale, catalog] of Object.entries(catalogs)) {
    assert.deepEqual(Object.keys(catalog).sort(), Object.keys(en).sort(), locale);
    for (const [key, message] of Object.entries(catalog)) {
      assert.ok(message.trim(), `${locale}: ${key}`);
      assert.deepEqual(tokens(message), tokens(en[key]), `${locale}: ${key}`);
    }
  }
});

test("translated messages interpolate variable content without modifying it", () => {
  assert.equal(translator("en")("landing.joinWithCredits", { count: 37 }), "Join the free beta — 37 credits");
  assert.equal(translator("zh-HK")("landing.joinWithCredits", { count: 37 }), "免費加入測試版 — 獲得 37 點額度");
  assert.equal(translator("zh-CN")("share.video", { title: "My product {title}" }), "My product {title} 宣传视频");
});

test("the tutorial menu interpolates the localized workspace destination", () => {
  const t = translator("zh-HK");
  assert.equal(t("tutorial.menu", { destination: t("nav.campaigns") }), "工作區選單 › 推廣活動");
});
