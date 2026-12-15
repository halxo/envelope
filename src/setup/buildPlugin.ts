import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { PROJECT_ROOT } from "../core/config.ts";

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function wrapCdata(source: string): string {
  // Safely escape any literal "]]>" sequence inside CDATA
  return `<![CDATA[${source.replace(/\]\]>/g, "]]]]><![CDATA[>")}]]>`;
}

function nextReferent(): string {
  return `RBX${crypto.randomBytes(12).toString("hex").toUpperCase()}`;
}

function buildModuleScriptXml(name: string, source: string, indent: string): string {
  return [
    `${indent}<Item class="ModuleScript" referent="${nextReferent()}">`,
    `${indent}  <Properties>`,
    `${indent}    <string name="Name">${escapeXml(name)}</string>`,
    `${indent}    <ProtectedString name="Source">${wrapCdata(source)}</ProtectedString>`,
    `${indent}  </Properties>`,
    `${indent}</Item>`,
  ].join("\n");
}

function buildDirectoryChildrenXml(dirPath: string, indent: string, skipInitServer: boolean): string[] {
  const items: string[] = [];
  const entries = fs.readdirSync(dirPath, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  );

  for (const entry of entries) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      const childXml = buildDirectoryChildrenXml(full, `${indent}  `, false);
      items.push(
        [
          `${indent}<Item class="Folder" referent="${nextReferent()}">`,
          `${indent}  <Properties>`,
          `${indent}    <string name="Name">${escapeXml(entry.name)}</string>`,
          `${indent}  </Properties>`,
          ...childXml,
          `${indent}</Item>`,
        ].join("\n"),
      );
    } else if (entry.isFile() && entry.name.endsWith(".luau")) {
      if (skipInitServer && entry.name === "init.server.luau") continue;
      const modName = entry.name.replace(/\.luau$/, "");
      const source = fs.readFileSync(full, "utf8");
      items.push(buildModuleScriptXml(modName, source, indent));
    }
  }

  return items;
}

/**
 * Zero-dependency bundler that compiles modular `plugin/src/` Luau files
 * into a drop-in Roblox Studio XML plugin (`dist/Envelope.rbxmx`), mirroring
 * the exact hierarchy produced by Rojo (`plugin/default.project.json`).
 */
export function buildRobloxPluginRbxmx(options?: {
  srcDir?: string;
  outFile?: string;
}): { outFile: string; bytes: number; moduleCount: number } {
  const srcDir = options?.srcDir ?? path.join(PROJECT_ROOT, "plugin", "src");
  const outFile = options?.outFile ?? path.join(PROJECT_ROOT, "dist", "Envelope.rbxmx");

  const initServerPath = path.join(srcDir, "init.server.luau");
  if (!fs.existsSync(initServerPath)) {
    throw new Error(`Missing plugin entrypoint: ${initServerPath}`);
  }

  const initSource = fs.readFileSync(initServerPath, "utf8");
  const childXml = buildDirectoryChildrenXml(srcDir, "    ", true);

  const xml = [
    `<roblox xmlns:xmime="http://www.w3.org/2005/05/xmlmime" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="http://www.roblox.com/roblox.xsd" version="4">`,
    `  <External>null</External>`,
    `  <External>nil</External>`,
    `  <Item class="Script" referent="${nextReferent()}">`,
    `    <Properties>`,
    `      <string name="Name">EnvelopePlugin</string>`,
    `      <ProtectedString name="Source">${wrapCdata(initSource)}</ProtectedString>`,
    `    </Properties>`,
    ...childXml,
    `  </Item>`,
    `</roblox>`,
    "",
  ].join("\n");

  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, xml, "utf8");

  const moduleCount = (xml.match(/class="ModuleScript"/g) ?? []).length;
  return {
    outFile,
    bytes: Buffer.byteLength(xml, "utf8"),
    moduleCount,
  };
}
