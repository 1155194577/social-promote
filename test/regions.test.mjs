import assert from "node:assert/strict";
import test from "node:test";
import { copyPlatformIds, defaultPlatformIds } from "../shared/catalog.ts";
import { tones } from "../shared/onboarding.ts";
import { getRegionPreset, matchRegionPreset, regionPresetIds, regionPresets } from "../shared/regions.ts";

test("all target market presets resolve to complete settings and map coordinates", () => {
  assert.deepEqual(regionPresetIds, ["hk", "cn", "tw", "sea", "central_asia", "jp_kr", "us", "uk", "de", "fr", "es", "it", "nl_nordics"]);
  const coordinates = new Set();
  for (const id of regionPresetIds) {
    const preset = getRegionPreset(id);
    assert.equal(preset, regionPresets[id]);
    assert.ok(preset.name && preset.language && preset.guidance, id);
    assert.ok(Object.hasOwn(tones, preset.tone), id);
    assert.doesNotThrow(() => new Intl.DateTimeFormat("en", { timeZone: preset.timezone }), id);
    assert.ok(preset.postingWindows.length >= 2 && preset.postingWindows.every((window) => /^\d{2}:\d{2}–\d{2}:\d{2} \S+$/u.test(window)), id);
    assert.ok(preset.platforms.length > 0 && preset.platforms.every((platform) => copyPlatformIds.includes(platform)), id);
    assert.equal(new Set(preset.platforms).size, preset.platforms.length, id);
    assert.ok(preset.mapX > 0 && preset.mapX < 720 && preset.mapY > 0 && preset.mapY < 284, id);
    coordinates.add(`${preset.mapX},${preset.mapY}`);
  }
  assert.equal(coordinates.size, regionPresetIds.length);
  assert.deepEqual(getRegionPreset("cn").platforms, ["xiaohongshu", "wechat"]);
  assert.equal(getRegionPreset("central_asia").platforms[0], "telegram");
});

test("DACH and Central Asia include country-specific guidance and channels without changing global generation", () => {
  const dach = getRegionPreset("de");
  const centralAsia = getRegionPreset("central_asia");
  assert.deepEqual(dach.platforms.filter((id) => !defaultPlatformIds.includes(id)), ["xing", "kleinanzeigen", "willhaben", "ricardo", "tutti"]);
  assert.deepEqual(centralAsia.platforms.filter((id) => !defaultPlatformIds.includes(id)), ["vk", "olx_kz", "olx_uz", "kaspi", "uzum", "2gis"]);
  assert.deepEqual(defaultPlatformIds, ["x", "linkedin", "threads", "instagram", "facebook", "youtube", "tiktok", "reddit", "discord", "xiaohongshu", "wechat", "whatsapp", "carousell", "telegram", "substack"]);
  assert.match(dach.guidance, /Kleinanzeigen.*Germany.*willhaben.*Austria.*Ricardo.*Switzerland/);
  assert.match(dach.guidance, /Impressum.*cold email.*opt-in.*GDPR.*UWG/);
  assert.match(centralAsia.guidance, /Russian.*Kazakh.*Uzbek/);
  assert.match(centralAsia.guidance, /OLX\.kz and Kaspi\.kz.*Kazakhstan.*OLX\.uz and Uzum.*Uzbekistan.*2GIS/);
});

test("empty and unknown regions do not resolve, including inherited keys", () => {
  for (const id of ["", undefined, null, "eu", "constructor", "__proto__"]) assert.equal(getRegionPreset(id), undefined);
});

test("onboarding regions match preset IDs or display names, ignoring case and surrounding spaces", () => {
  for (const id of regionPresetIds) {
    assert.equal(matchRegionPreset(id.toUpperCase()), id);
    assert.equal(matchRegionPreset(` ${regionPresets[id].name.toUpperCase()} `), id);
  }
  for (const value of [undefined, "", "  ", "Global / Custom", "Hong Kong, Taiwan", "constructor"]) {
    assert.equal(matchRegionPreset(value), undefined);
  }
});
