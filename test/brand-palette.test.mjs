import assert from "node:assert/strict";
import test from "node:test";
import { parsePalette } from "../app/brand-palette.ts";

test("palette input supports ASCII and Chinese separators", () => {
  assert.deepEqual(
    parsePalette("， #112233，#445566、#778899, #AaBbCc　#DDEEFF 、"),
    ["#112233", "#445566", "#778899", "#AaBbCc", "#DDEEFF"],
  );
  assert.deepEqual(parsePalette("，、 , "), []);
});

test("palette parsing preserves invalid colors for validation", () => {
  assert.deepEqual(parsePalette("#112233、bad"), ["#112233", "bad"]);
});
