--!strict

local Lighting = game:GetService("Lighting")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local ServerScriptService = game:GetService("ServerScriptService")
local ServerStorage = game:GetService("ServerStorage")
local SoundService = game:GetService("SoundService")
local StarterGui = game:GetService("StarterGui")
local StarterPack = game:GetService("StarterPack")
local StarterPlayer = game:GetService("StarterPlayer")

local SnapshotCollector = require(script.Parent:WaitForChild("SnapshotCollector"))
local WorldMapCommands = require(script.Parent:WaitForChild("WorldMapCommands"))

local IntegrityVerifier = {}

local RUNTIME_KNOWN_NAMES: { [string]: boolean } = {
	PlayerGui = true,
	Backpack = true,
	Character = true,
	Humanoid = true,
	HumanoidRootPart = true,
	Head = true,
	Torso = true,
	UpperTorso = true,
	LowerTorso = true,
	Animator = true,
	leaderstats = true,
	CurrentCamera = true,
	PlayerScripts = true,
	StarterGear = true,
	EnvelopeZoneBannerGui = true,
	EnvelopeObjectiveGui = true,
	EnvelopeJuiceGui = true,
	EnvelopeRoundStatus = true,
}

local SCAN_SERVICES: { Instance } = {
	workspace,
	ReplicatedStorage,
	ServerScriptService,
	ServerStorage,
	StarterGui,
	StarterPack,
	StarterPlayer,
	Lighting,
	SoundService,
}

local function normalizeAssetStem(name: string): string
	return string.gsub(name, "_ImportPlaceholder$", "")
end

function IntegrityVerifier.verify(payload: { [string]: any }): any
	local existingNames: { [string]: boolean } = {}
	local scripts: { LuaSourceContainer } = {}
	local remoteCount = 0
	local screenGuiCount = 0

	local errorsList: { any } = {}
	local warningsList: { any } = {}

	-- 1. Index every existing instance name across all game services
	for _, svc in ipairs(SCAN_SERVICES) do
		existingNames[svc.Name] = true
		for _, desc in ipairs(svc:GetDescendants()) do
			existingNames[desc.Name] = true
			existingNames[normalizeAssetStem(desc.Name)] = true
			local attrAsset = desc:GetAttribute("EnvelopeAssetName")
			if typeof(attrAsset) == "string" and #attrAsset > 0 then
				existingNames[attrAsset] = true
			end
			local attrAnchor = desc:GetAttribute("EnvelopeAnchorId")
			if typeof(attrAnchor) == "string" and #attrAnchor > 0 then
				existingNames[attrAnchor] = true
			end

			if desc:IsA("LuaSourceContainer") then
				table.insert(scripts, desc)
			elseif desc:IsA("RemoteEvent") or desc:IsA("RemoteFunction") then
				remoteCount += 1
			elseif desc:IsA("ScreenGui") then
				screenGuiCount += 1
				-- Check top-level Frames for pure-offset sizing that clips on smaller screens
				for _, child in ipairs(desc:GetChildren()) do
					if child:IsA("GuiObject") then
						local sz = child.Size
						if sz.X.Scale == 0 and sz.Y.Scale == 0 and (sz.X.Offset > 450 or sz.Y.Offset > 350) then
							table.insert(warningsList, {
								code = "PIXEL_ONLY_UI",
								target = SnapshotCollector.getInstancePath(child),
								message = "Large GuiObject uses pure Offset sizing ("
									.. tostring(sz.X.Offset)
									.. "x"
									.. tostring(sz.Y.Offset)
									.. "px) with 0 Scale; may clip on mobile/smaller viewports.",
							})
						end
					end
				end
			end
		end
	end

	-- 2. Compile EVERY script using Roblox Studio's authoritative Luau compiler (loadstring)
	--    and cross-check WaitForChild references + placeholder rbxassetid://0 strings
	local compiledOk = 0
	local compileErrors = 0

	for _, sc in ipairs(scripts) do
		local scPath = SnapshotCollector.getInstancePath(sc)
		local src: string = (sc :: any).Source or ""
		if #string.gsub(src, "%s+", "") == 0 then
			table.insert(warningsList, {
				code = "EMPTY_SCRIPT",
				target = scPath,
				message = "Script is completely empty.",
			})
			continue
		end

		local fn, compileErr = loadstring(src)
		if not fn then
			compileErrors += 1
			table.insert(errorsList, {
				code = "LUAU_COMPILE_ERROR",
				target = scPath,
				message = tostring(compileErr),
			})
		else
			compiledOk += 1
		end

		-- Check placeholder asset IDs outside comments
		for line in string.gmatch(src, "[^\r\n]+") do
			local trimmed = string.match(line, "^%s*(.-)%s*$") or ""
			if string.sub(trimmed, 1, 2) ~= "--" then
				if
					string.find(trimmed, "rbxassetid://0", 1, true)
					or string.find(trimmed, "rbxassetid://123456", 1, true)
				then
					-- Skip intentional guard comparisons like `~= "rbxassetid://0"`
					if not string.find(trimmed, "~=", 1, true) and not string.find(trimmed, "==", 1, true) then
						table.insert(warningsList, {
							code = "PLACEHOLDER_ASSET_ID",
							target = scPath,
							message = "Contains placeholder rbxassetid://0 or 123456: " .. string.sub(trimmed, 1, 90),
						})
					end
				end

				-- Check static WaitForChild("LiteralName") references against indexed DataModel
				for childName in string.gmatch(trimmed, 'WaitForChild%(%s*["\']([%w_%-%s]+)["\']%s*[,%)]') do
					if not existingNames[childName] and not RUNTIME_KNOWN_NAMES[childName] then
						local isCriticalRuntime = string.find(trimmed, "ReplicatedStorage", 1, true) ~= nil
							or string.find(trimmed, "EnvelopeRuntime", 1, true) ~= nil
							or string.find(trimmed, "Remotes", 1, true) ~= nil
						local entry = {
							code = "MISSING_WAITFORCHILD_TARGET",
							target = scPath,
							missingName = childName,
							message = 'Calls WaitForChild("'
								.. childName
								.. '") but no instance named "'
								.. childName
								.. '" was found in the place (risk of infinite yield!).',
						}
						if isCriticalRuntime then
							table.insert(errorsList, entry)
						else
							table.insert(warningsList, entry)
						end
					end
				end
			end
		end
	end

	-- 3. Combine with live spatial map audit (floating objects, void checks, spawn ground, sparse zones)
	local mapAudit = WorldMapCommands.auditMap(payload)
	if mapAudit.spawnGroundOk == false then
		table.insert(errorsList, {
			code = "SPAWN_NO_GROUND",
			target = "EnvelopeSpawnLocation",
			message = "No solid floor or Terrain detected beneath SpawnLocation — players will fall into the void!",
		})
	end
	if (mapAudit.noFloorCount or 0) > 0 then
		table.insert(errorsList, {
			code = "OBJECTS_OVER_VOID",
			target = tostring(mapAudit.worldName),
			message = tostring(mapAudit.noFloorCount) .. " object(s) have no floor or Terrain underneath them.",
		})
	end
	if (mapAudit.floatingCount or 0) > 0 then
		table.insert(warningsList, {
			code = "FLOATING_OBJECTS",
			target = tostring(mapAudit.worldName),
			message = tostring(mapAudit.floatingCount) .. " object(s) are floating > 0.75 studs above the floor/terrain.",
		})
	end
	if typeof(mapAudit.sparseZones) == "table" and #mapAudit.sparseZones > 0 then
		table.insert(warningsList, {
			code = "SPARSE_DEAD_ZONES",
			target = tostring(mapAudit.worldName),
			message = tostring(#mapAudit.sparseZones) .. " large playable zone(s) have fewer than 2 models/props.",
		})
	end

	-- 4. Compute Ship-Readiness Score (0-100)
	local penalty = compileErrors * 22
		+ math.max(0, #errorsList - compileErrors) * 12
		+ math.min(28, #warningsList * 3)
	local score = math.clamp(100 - penalty, 0, 100)
	local verdict = if #errorsList == 0 and score >= 85
		then "ship_ready"
		elseif #errorsList == 0 then "minor_polish"
		else "needs_fixes"

	return {
		shipReadinessScore = score,
		verdict = verdict,
		scriptsChecked = #scripts,
		compiledOk = compiledOk,
		compileErrors = compileErrors,
		remoteCount = remoteCount,
		screenGuiCount = screenGuiCount,
		errorCount = #errorsList,
		warningCount = #warningsList,
		errors = errorsList,
		warnings = warningsList,
		mapAudit = mapAudit,
	}
end

return IntegrityVerifier
