import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { buildRobloxPluginRbxmx } from "../src/setup/buildPlugin.ts";

test("buildRobloxPluginRbxmx compiles modular Luau plugin into valid drop-in .rbxmx XML", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "envelope-plugin-"));
  try {
    const outFile = path.join(tmp, "Envelope.rbxmx");
    const result = buildRobloxPluginRbxmx({ outFile });

    assert.ok(fs.existsSync(outFile));
    assert.ok(result.bytes > 10_000, "Bundled plugin XML should contain full Luau sources");
    assert.equal(result.moduleCount, 11, "Expected 6 core ModuleScripts + 5 ui ModuleScripts");

    const xml = fs.readFileSync(outFile, "utf8");
    assert.ok(xml.startsWith("<roblox "));
    assert.ok(xml.trimEnd().endsWith("</roblox>"));
    assert.ok(xml.includes(`<string name="Name">EnvelopePlugin</string>`));
    assert.ok(xml.includes(`<string name="Name">PromptTab</string>`));
    assert.ok(xml.includes(`<string name="Name">CritiqueTab</string>`));
    assert.ok(xml.includes(`<string name="Name">VaultTab</string>`));
    assert.ok(xml.includes(`<string name="Name">SettingsTab</string>`));
    assert.ok(xml.includes(`<string name="Name">StudioCommands</string>`));
    assert.ok(xml.includes(`<string name="Name">WorldMapCommands</string>`));
    assert.ok(xml.includes(`<string name="Name">IntegrityVerifier</string>`));
    assert.ok(xml.includes(`<string name="Name">SnapshotCollector</string>`));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
