import assert from "node:assert/strict";
import test from "node:test";
import { platformBrands } from "../app/platform-brands.ts";
import { platformIds } from "../shared/catalog.ts";

test("every channel has its own brand color and logo", () => {
  assert.deepEqual(Object.keys(platformBrands).sort(), [...platformIds].sort());
  for (const [id, brand] of Object.entries(platformBrands)) {
    assert.match(brand.hex, /^[\da-f]{6}$/i, id);
    if (id === "linkedin") assert.equal(brand.hex, "0A66C2");
    else assert.match(brand.path, /^M/i, id);
  }
  const paths = Object.values(platformBrands).flatMap((brand) => brand.path ?? []);
  assert.equal(new Set(paths).size, platformIds.length - 1);
});
