import assert from "node:assert/strict";
import test from "node:test";
import { platformBrands } from "../app/platform-brands.ts";
import { platformIds } from "../shared/catalog.ts";

test("every channel has a brand color and a distinct icon", () => {
  assert.deepEqual(Object.keys(platformBrands).sort(), [...platformIds].sort());
  for (const [id, brand] of Object.entries(platformBrands)) {
    assert.match(brand.hex, /^[\da-f]{6}$/i, id);
    if (id === "linkedin") assert.equal(brand.hex, "0A66C2");
    else if ("monogram" in brand) assert.match(brand.monogram, /^\w{1,2}$/, id);
    else assert.match(brand.path, /^M/i, id);
  }
  const icons = Object.values(platformBrands).flatMap((brand) => brand.path ?? brand.monogram ?? []);
  assert.equal(new Set(icons).size, platformIds.length - 1);
});
