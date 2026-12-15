import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { PROJECT_ROOT } from "../src/core/config.ts";
import { VaultManager } from "../src/vault/vaultManager.ts";

const VAULT_ROOT = path.join(PROJECT_ROOT, "vault");

test("VaultManager lists all 5 built-in Visual Style Vaults with valid online reference manifests", () => {
  const vault = new VaultManager(VAULT_ROOT);
  const styles = vault.listStyles();
  const ids = styles.map((s) => s.id).sort();

  assert.deepEqual(ids, [
    "cartoony",
    "low-poly",
    "medium-realism",
    "realistic-pbr",
    "retro-classic-roblox",
  ]);

  for (const style of styles) {
    assert.ok(style.referenceCount >= 3, `${style.id} should ship with at least 3 curated references`);
    const doc = vault.loadActiveStyle(style.id);
    assert.ok(doc.notes["overview"], `${style.id} missing overview.md`);
    assert.ok(doc.notes["blender-modeling"], `${style.id} missing blender-modeling.md`);
    assert.ok(doc.notes["materials-palette"], `${style.id} missing materials-palette.md`);
    assert.ok(doc.notes["roblox-lighting"], `${style.id} missing roblox-lighting.md`);
    assert.ok(doc.notes["critique-rubric"], `${style.id} missing critique-rubric.md`);
    assert.ok(doc.notes["anti-patterns"], `${style.id} missing anti-patterns.md`);
    assert.ok(doc.lightingPreset && typeof doc.lightingPreset.Technology === "string");

    for (const ref of doc.references) {
      assert.ok(ref.url.startsWith("https://"), `Reference ${ref.id} must have https URL`);
      assert.ok(ref.caption.length > 20, `Reference ${ref.id} needs descriptive caption`);
    }
  }
});

test("VaultManager loads ONLY the requested active style vault without leaking inactive styles", () => {
  const vault = new VaultManager(VAULT_ROOT);
  const lowPolyPrompt = vault.formatStyleForPrompt("low-poly");

  assert.ok(lowPolyPrompt.includes("ACTIVE VISUAL STYLE VAULT: Low Poly Stylized"));
  assert.ok(!lowPolyPrompt.includes("ACTIVE VISUAL STYLE VAULT: Realistic PBR"));
  assert.ok(!lowPolyPrompt.includes("Retro Classic Roblox (2008–2014 Studded Brick)"));
});

test("VaultManager searches and lazily reads shared atomic engineering notes", () => {
  const vault = new VaultManager(VAULT_ROOT);
  const allNotes = vault.listAtomicNotes();
  assert.ok(allNotes.length >= 11, `Expected >=11 atomic notes, got ${allNotes.length}`);

  const matches = vault.searchAtomicNotes("studs axes", "blender-to-roblox");
  assert.ok(matches.length >= 1);
  assert.equal(matches[0]?.id, "blender-to-roblox/scale-and-axes");

  const full = vault.readAtomicNote("blender-to-roblox/scale-and-axes");
  assert.ok(full.content.includes("0.28 meters"));

  // Ensure path traversal is blocked
  assert.throws(() => vault.readAtomicNote("../../package.json"));
});
