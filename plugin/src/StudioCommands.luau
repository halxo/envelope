--!strict

local ChangeHistoryService = game:GetService("ChangeHistoryService")
local InsertService = game:GetService("InsertService")
local Lighting = game:GetService("Lighting")

local SnapshotCollector = require(script.Parent:WaitForChild("SnapshotCollector"))
local WorldMapCommands = require(script.Parent:WaitForChild("WorldMapCommands"))
local IntegrityVerifier = require(script.Parent:WaitForChild("IntegrityVerifier"))

local StudioCommands = {}

local PROTECTED_PATHS: { [string]: boolean } = {
	Workspace = true,
	["Workspace.Terrain"] = true,
	["Workspace.Camera"] = true,
	Lighting = true,
	ReplicatedStorage = true,
	ServerScriptService = true,
	ServerStorage = true,
	StarterGui = true,
	StarterPack = true,
	StarterPlayer = true,
}

local function resolvePath(pathStr: string): Instance?
	if pathStr == "" or pathStr == "game" then
		return game
	end
	local segments = string.split(pathStr, ".")
	local current: Instance = game
	for i, seg in ipairs(segments) do
		if i == 1 then
			local ok, svc = pcall(function()
				return game:GetService(seg)
			end)
			if ok and svc then
				current = svc
			else
				local found = current:FindFirstChild(seg)
				if not found then
					return nil
				end
				current = found
			end
		else
			local found = current:FindFirstChild(seg)
			if not found then
				return nil
			end
			current = found
		end
	end
	return current
end

local function ensureParentPath(pathStr: string): Instance
	local existing = resolvePath(pathStr)
	if existing then
		return existing
	end
	local segments = string.split(pathStr, ".")
	local current: Instance = game
	for i, seg in ipairs(segments) do
		if i == 1 then
			current = game:GetService(seg)
		else
			local child = current:FindFirstChild(seg)
			if not child then
				local folder = Instance.new("Folder")
				folder.Name = seg
				folder.Parent = current
				child = folder
			end
			current = child
		end
	end
	return current
end

local function withUndoRecording(actionName: string, fn: () -> any): any
	local recording: string? = nil
	local okBegin, recId = pcall(function()
		return ChangeHistoryService:TryBeginRecording("Envelope_" .. actionName, "Envelope: " .. actionName)
	end)
	if okBegin and typeof(recId) == "string" then
		recording = recId
	end

	local okRun, result = pcall(fn)
	if recording then
		local op = if okRun
			then Enum.FinishRecordingOperation.Commit
			else Enum.FinishRecordingOperation.Cancel
		pcall(function()
			ChangeHistoryService:FinishRecording(recording, op)
		end)
	end

	if not okRun then
		error(result)
	end
	return result
end

local function coercePropertyValue(target: Instance, propName: string, rawVal: any): any
	local okCur, current = pcall(function()
		return (target :: any)[propName]
	end)
	if not okCur then
		return rawVal
	end
	local curType = typeof(current)

	if curType == "Vector3" and typeof(rawVal) == "table" and #rawVal >= 3 then
		return Vector3.new(tonumber(rawVal[1]) or 0, tonumber(rawVal[2]) or 0, tonumber(rawVal[3]) or 0)
	elseif curType == "Color3" and typeof(rawVal) == "table" and #rawVal >= 3 then
		local r = tonumber(rawVal[1]) or 0
		local g = tonumber(rawVal[2]) or 0
		local b = tonumber(rawVal[3]) or 0
		if r > 1 or g > 1 or b > 1 then
			return Color3.fromRGB(r, g, b)
		end
		return Color3.new(r, g, b)
	elseif curType == "UDim2" and typeof(rawVal) == "table" and #rawVal >= 4 then
		return UDim2.new(
			tonumber(rawVal[1]) or 0,
			tonumber(rawVal[2]) or 0,
			tonumber(rawVal[3]) or 0,
			tonumber(rawVal[4]) or 0
		)
	elseif curType == "Vector2" and typeof(rawVal) == "table" and #rawVal >= 2 then
		return Vector2.new(tonumber(rawVal[1]) or 0, tonumber(rawVal[2]) or 0)
	elseif curType == "CFrame" and typeof(rawVal) == "table" then
		if rawVal.position then
			local p = rawVal.position
			local cf = CFrame.new(tonumber(p[1]) or 0, tonumber(p[2]) or 0, tonumber(p[3]) or 0)
			if rawVal.rotationDeg then
				local r = rawVal.rotationDeg
				cf *= CFrame.Angles(
					math.rad(tonumber(r[1]) or 0),
					math.rad(tonumber(r[2]) or 0),
					math.rad(tonumber(r[3]) or 0)
				)
			end
			return cf
		elseif #rawVal >= 3 then
			return CFrame.new(tonumber(rawVal[1]) or 0, tonumber(rawVal[2]) or 0, tonumber(rawVal[3]) or 0)
		end
	elseif curType == "EnumItem" and typeof(rawVal) == "string" then
		local clean = string.gsub(rawVal, "^Enum%.[^%.]+%.", "")
		local enumType = (current :: EnumItem).EnumType
		local okEnum, item = pcall(function()
			return (enumType :: any)[clean]
		end)
		if okEnum and item then
			return item
		end
	end

	return rawVal
end

local function applyPropertiesAndAttributes(inst: Instance, properties: any?, attributes: any?)
	if typeof(properties) == "table" then
		for k, v in pairs(properties) do
			local coerced = coercePropertyValue(inst, k, v)
			local okSet, errSet = pcall(function()
				(inst :: any)[k] = coerced
			end)
			if not okSet then
				warn("[Envelope] Failed setting property " .. tostring(k) .. ": " .. tostring(errSet))
			end
		end
	end
	if typeof(attributes) == "table" then
		for k, v in pairs(attributes) do
			pcall(function()
				inst:SetAttribute(tostring(k), v)
			end)
		end
	end
end

function StudioCommands.execute(
	cmdType: string,
	payload: { [string]: any },
	context: { activeStyleId: string, recentLogs: { any } }
): any
	if cmdType == "get_snapshot" then
		return SnapshotCollector.collect(context.activeStyleId, context.recentLogs)

	elseif cmdType == "get_output_logs" then
		local limit = tonumber(payload.limit) or 50
		local total = #context.recentLogs
		local out = {}
		for i = math.max(1, total - limit + 1), total do
			table.insert(out, context.recentLogs[i])
		end
		return { logs = out, totalBuffered = total }

	elseif cmdType == "search_instances" then
		local rootPath = if typeof(payload.rootPath) == "string" then payload.rootPath else "game"
		local root = resolvePath(rootPath)
		if not root then
			error("Root path not found: " .. rootPath)
		end
		local nameNeedle = if typeof(payload.nameContains) == "string"
			then string.lower(payload.nameContains)
			else nil
		local classFilter = if typeof(payload.className) == "string" then payload.className else nil
		local limit = tonumber(payload.limit) or 50
		local matches = {}

		for _, desc in ipairs(root:GetDescendants()) do
			if #matches >= limit then
				break
			end
			local okName = not nameNeedle or string.find(string.lower(desc.Name), nameNeedle, 1, true) ~= nil
			local okClass = not classFilter or desc.ClassName == classFilter or desc:IsA(classFilter)
			if okName and okClass then
				table.insert(matches, {
					name = desc.Name,
					className = desc.ClassName,
					path = SnapshotCollector.getInstancePath(desc),
				})
			end
		end
		return { matches = matches }

	elseif cmdType == "create_instance" then
		return withUndoRecording("CreateInstance", function()
			local className = tostring(payload.className)
			local parentPath = tostring(payload.parentPath or "Workspace")
			local parent = ensureParentPath(parentPath)
			local inst = Instance.new(className)
			if typeof(payload.name) == "string" and #payload.name > 0 then
				inst.Name = payload.name
			end
			applyPropertiesAndAttributes(inst, payload.properties, payload.attributes)
			inst.Parent = parent
			return {
				created = true,
				path = SnapshotCollector.getInstancePath(inst),
				className = inst.ClassName,
			}
		end)

	elseif cmdType == "set_properties" then
		return withUndoRecording("SetProperties", function()
			local pathStr = tostring(payload.path)
			local target = resolvePath(pathStr)
			if not target then
				error("Instance not found: " .. pathStr)
			end
			applyPropertiesAndAttributes(target, payload.properties, payload.attributes)
			return { updated = true, path = SnapshotCollector.getInstancePath(target) }
		end)

	elseif cmdType == "delete_instance" then
		return withUndoRecording("DeleteInstance", function()
			local pathStr = tostring(payload.path)
			if PROTECTED_PATHS[pathStr] then
				error("Refusing to delete protected Roblox service/object: " .. pathStr)
			end
			local target = resolvePath(pathStr)
			if not target then
				error("Instance not found: " .. pathStr)
			end
			target.Parent = nil
			return { deleted = true, path = pathStr }
		end)

	elseif cmdType == "read_script" then
		local pathStr = tostring(payload.path)
		local target = resolvePath(pathStr)
		if not target or not target:IsA("LuaSourceContainer") then
			error("Script not found at path: " .. pathStr)
		end
		return {
			path = SnapshotCollector.getInstancePath(target),
			className = target.ClassName,
			source = (target :: any).Source,
		}

	elseif cmdType == "write_script" then
		return withUndoRecording("WriteScript", function()
			local pathStr = tostring(payload.path)
			local source = tostring(payload.source or "")
			local target = resolvePath(pathStr)

			if not target then
				local segments = string.split(pathStr, ".")
				local scriptName = table.remove(segments) or "NewScript"
				local parentPath = table.concat(segments, ".")
				local parent = ensureParentPath(parentPath)
				local className = if typeof(payload.className) == "string"
					then payload.className
					else "ModuleScript"
				local created = Instance.new(className)
				created.Name = scriptName
				created.Parent = parent
				target = created
			end

			if not target or not target:IsA("LuaSourceContainer") then
				error("Target is not a script: " .. pathStr)
			end

			(target :: any).Source = source
			return {
				written = true,
				path = SnapshotCollector.getInstancePath(target),
				className = target.ClassName,
				length = #source,
			}
		end)

	elseif cmdType == "patch_script" then
		return withUndoRecording("PatchScript", function()
			local pathStr = tostring(payload.path)
			local targetStr = tostring(payload.target or "")
			local replacement = tostring(payload.replacement or "")
			local inst = resolvePath(pathStr)
			if not inst or not inst:IsA("LuaSourceContainer") then
				error("Script not found: " .. pathStr)
			end
			local currentSource: string = (inst :: any).Source
			local startIdx, endIdx = string.find(currentSource, targetStr, 1, true)
			if not startIdx or not endIdx then
				error("Target snippet not found inside " .. pathStr)
			end
			local updated = string.sub(currentSource, 1, startIdx - 1)
				.. replacement
				.. string.sub(currentSource, endIdx + 1)
			;(inst :: any).Source = updated
			return { patched = true, path = pathStr, length = #updated }
		end)

	elseif cmdType == "apply_lighting_preset" then
		return withUndoRecording("ApplyStyleLighting", function()
			local preset = payload.preset
			if typeof(preset) ~= "table" then
				error("Missing lighting preset payload")
			end
			local directProps: { [string]: any } = {}
			for k, v in pairs(preset) do
				-- Lighting.Technology requires RobloxScriptSecurity in Studio plugins; skip safely
				if k ~= "Atmosphere" and k ~= "ColorCorrection" and k ~= "Bloom" and k ~= "Technology" then
					directProps[k] = v
				end
			end
			applyPropertiesAndAttributes(Lighting, directProps, nil)

			if typeof(preset.Atmosphere) == "table" then
				local atm = Lighting:FindFirstChildOfClass("Atmosphere") or Instance.new("Atmosphere")
				atm.Name = "EnvelopeAtmosphere"
				applyPropertiesAndAttributes(atm, preset.Atmosphere, nil)
				atm.Parent = Lighting
			end
			if typeof(preset.ColorCorrection) == "table" then
				local cc = Lighting:FindFirstChild("EnvelopeColorCorrection")
					or Lighting:FindFirstChildOfClass("ColorCorrectionEffect")
					or Instance.new("ColorCorrectionEffect")
				cc.Name = "EnvelopeColorCorrection"
				applyPropertiesAndAttributes(cc, preset.ColorCorrection, nil)
				cc.Parent = Lighting
			end
			if typeof(preset.Bloom) == "table" then
				local bloom = Lighting:FindFirstChild("EnvelopeBloom")
					or Lighting:FindFirstChildOfClass("BloomEffect")
					or Instance.new("BloomEffect")
				bloom.Name = "EnvelopeBloom"
				applyPropertiesAndAttributes(bloom, preset.Bloom, nil)
				bloom.Parent = Lighting
			end
			return { applied = true, styleId = payload.styleId }
		end)

	elseif cmdType == "insert_roblox_asset" then
		return withUndoRecording("InsertBlenderAsset", function()
			local assetIdNum = tonumber(payload.assetId)
			if not assetIdNum then
				error("Invalid numeric Roblox assetId: " .. tostring(payload.assetId))
			end
			local container = InsertService:LoadAsset(assetIdNum)
			local parent = ensureParentPath(tostring(payload.parentPath or "Workspace"))
			local model = container:GetChildren()[1] or container
			if typeof(payload.name) == "string" and #payload.name > 0 then
				model.Name = payload.name
			end
			local pos = payload.position
			if typeof(pos) == "table" and #pos >= 3 then
				local targetCf = CFrame.new(tonumber(pos[1]) or 0, tonumber(pos[2]) or 0, tonumber(pos[3]) or 0)
				local rot = payload.rotationDeg
				if typeof(rot) == "table" and #rot >= 3 then
					targetCf *= CFrame.Angles(
						math.rad(tonumber(rot[1]) or 0),
						math.rad(tonumber(rot[2]) or 0),
						math.rad(tonumber(rot[3]) or 0)
					)
				end
				if model:IsA("PVInstance") then
					model:PivotTo(targetCf)
				end
			end
			if typeof(payload.anchorId) == "string" and #payload.anchorId > 0 then
				model:SetAttribute("EnvelopeAnchorId", payload.anchorId)
			end
			if typeof(payload.articulationJson) == "string" and #payload.articulationJson > 0 then
				model:SetAttribute("EnvelopeArticulationJson", payload.articulationJson)
			end
			model.Parent = parent
			if model ~= container then
				container:Destroy()
			end
			return {
				inserted = true,
				path = SnapshotCollector.getInstancePath(model),
				assetId = assetIdNum,
			}
		end)

	elseif cmdType == "place_staging_placeholder" then
		return withUndoRecording("PlaceStagingPlaceholder", function()
			local parent = ensureParentPath(tostring(payload.parentPath or "Workspace"))
			local part = Instance.new("Part")
			part.Name = tostring(payload.name or "StagedBlenderAsset") .. "_ImportPlaceholder"
			part.Anchored = true
			part.CanCollide = false
			part.Transparency = 0.55
			part.Material = Enum.Material.Neon
			part.Color = Color3.fromRGB(99, 102, 241)

			local sz = payload.sizeStuds
			local sx = if typeof(sz) == "table" then math.max(1, tonumber(sz[1]) or 4) else 4
			local sy = if typeof(sz) == "table" then math.max(1, tonumber(sz[3]) or 4) else 4
			local szDepth = if typeof(sz) == "table" then math.max(1, tonumber(sz[2]) or 4) else 4
			part.Size = Vector3.new(sx, sy, szDepth)

			local pos = payload.position
			local px = if typeof(pos) == "table" then (tonumber(pos[1]) or 0) else 0
			local py = if typeof(pos) == "table" then (tonumber(pos[2]) or 0) else 0
			local pz = if typeof(pos) == "table" then (tonumber(pos[3]) or 0) else 0
			local cf = CFrame.new(px, py + sy * 0.5, pz)
			local rot = payload.rotationDeg
			if typeof(rot) == "table" and #rot >= 3 then
				cf *= CFrame.Angles(
					math.rad(tonumber(rot[1]) or 0),
					math.rad(tonumber(rot[2]) or 0),
					math.rad(tonumber(rot[3]) or 0)
				)
			end
			part.CFrame = cf

			part:SetAttribute("EnvelopeStagedFile", tostring(payload.localFilePath or ""))
			part:SetAttribute("EnvelopeAssetName", tostring(payload.name or ""))
			if typeof(payload.role) == "string" and #payload.role > 0 then
				part:SetAttribute("EnvelopeRole", payload.role)
			end
			if typeof(payload.anchorId) == "string" and #payload.anchorId > 0 then
				part:SetAttribute("EnvelopeAnchorId", payload.anchorId)
			end
			if typeof(payload.articulationJson) == "string" and #payload.articulationJson > 0 then
				part:SetAttribute("EnvelopeArticulationJson", payload.articulationJson)
			end

			local bb = Instance.new("BillboardGui")
			bb.Name = "EnvelopePlaceholderLabel"
			bb.Size = UDim2.fromOffset(220, 44)
			bb.StudsOffset = Vector3.new(0, sy * 0.5 + 1.5, 0)
			bb.AlwaysOnTop = true
			bb.Parent = part

			local lbl = Instance.new("TextLabel")
			lbl.Size = UDim2.fromScale(1, 1)
			lbl.BackgroundColor3 = Color3.fromRGB(23, 28, 38)
			lbl.BackgroundTransparency = 0.15
			lbl.TextColor3 = Color3.fromRGB(232, 237, 247)
			lbl.TextScaled = true
			lbl.Font = Enum.Font.GothamBold
			lbl.Text = "Import 3D Mesh: " .. tostring(payload.name)
			lbl.Parent = bb

			part.Parent = parent
			return {
				placeholderCreated = true,
				path = SnapshotCollector.getInstancePath(part),
				localFilePath = payload.localFilePath,
			}
		end)

	elseif cmdType == "scaffold_world_anchors" then
		return withUndoRecording("ScaffoldWorldAnchors", function()
			local worldName = tostring(payload.worldName or "GameWorld")
			local worldFolder = workspace:FindFirstChild(worldName)
			if not worldFolder then
				local f = Instance.new("Folder")
				f.Name = worldName
				f.Parent = workspace
				worldFolder = f
			end

			local anchorsFolder = worldFolder:FindFirstChild("WorldAnchors")
			if anchorsFolder then
				anchorsFolder:Destroy()
			end
			local newAnchors = Instance.new("Folder")
			newAnchors.Name = "WorldAnchors"
			newAnchors.Parent = worldFolder

			-- Place & orient SpawnLocation facing lookAtStuds
			local spawnSpec = payload.spawnPoint
			local spawnPath = ""
			if typeof(spawnSpec) == "table" and typeof(spawnSpec.positionStuds) == "table" then
				local sp = spawnSpec.positionStuds
				local la = spawnSpec.lookAtStuds
				local spawnPos = Vector3.new(tonumber(sp[1]) or 0, (tonumber(sp[2]) or 0) + 0.5, tonumber(sp[3]) or 0)
				local lookPos = if typeof(la) == "table"
					then Vector3.new(tonumber(la[1]) or 0, spawnPos.Y, tonumber(la[3]) or -10)
					else spawnPos + Vector3.new(0, 0, -10)

				local spawnInst = workspace:FindFirstChild("EnvelopeSpawnLocation")
					or workspace:FindFirstChildOfClass("SpawnLocation")
					or Instance.new("SpawnLocation")
				spawnInst.Name = "EnvelopeSpawnLocation"
				spawnInst.Anchored = true
				spawnInst.Size = Vector3.new(6, 1, 6)
				spawnInst.Transparency = 0.85
				spawnInst.CanCollide = false
				if (lookPos - spawnPos).Magnitude > 0.1 then
					spawnInst.CFrame = CFrame.lookAt(spawnPos, lookPos)
				else
					spawnInst.CFrame = CFrame.new(spawnPos)
				end
				spawnInst.Parent = worldFolder
				spawnPath = SnapshotCollector.getInstancePath(spawnInst)
			end

			local createdAnchors = 0
			if typeof(payload.anchors) == "table" then
				for _, anchor in ipairs(payload.anchors) do
					if typeof(anchor) == "table" and typeof(anchor.positionStuds) == "table" then
						local p = anchor.positionStuds
						local marker = Instance.new("Part")
						marker.Name = tostring(anchor.id or ("Anchor_" .. tostring(createdAnchors + 1)))
						marker.Anchored = true
						marker.CanCollide = false
						marker.CanQuery = false
						marker.CanTouch = false
						marker.Transparency = 1
						marker.Size = Vector3.new(0.5, 0.5, 0.5)
						local cf = CFrame.new(tonumber(p[1]) or 0, tonumber(p[2]) or 0, tonumber(p[3]) or 0)
						if typeof(anchor.rotationDeg) == "table" and #anchor.rotationDeg >= 3 then
							cf *= CFrame.Angles(
								math.rad(tonumber(anchor.rotationDeg[1]) or 0),
								math.rad(tonumber(anchor.rotationDeg[2]) or 0),
								math.rad(tonumber(anchor.rotationDeg[3]) or 0)
							)
						end
						marker.CFrame = cf
						marker:SetAttribute("RoomId", tostring(anchor.roomId or ""))
						marker:SetAttribute("Surface", tostring(anchor.surface or "floor"))
						marker:SetAttribute("ExpectedAssetName", tostring(anchor.expectedAssetName or ""))
						marker.Parent = newAnchors
						createdAnchors += 1
					end
				end
			end

			return {
				scaffolded = true,
				worldPath = SnapshotCollector.getInstancePath(worldFolder),
				spawnPath = spawnPath,
				anchorCount = createdAnchors,
			}
		end)

	elseif cmdType == "spawn_vfx_preset" then
		return withUndoRecording("SpawnVfxPreset", function()
			local preset = tostring(payload.preset or "dust_motes")
			local scale = math.max(0.2, tonumber(payload.scale) or 1)
			local startEnabled = if payload.enabled ~= nil then payload.enabled == true else true

			local customColor: Color3? = nil
			if typeof(payload.colorRgb) == "table" and #payload.colorRgb >= 3 then
				customColor = Color3.fromRGB(
					tonumber(payload.colorRgb[1]) or 255,
					tonumber(payload.colorRgb[2]) or 255,
					tonumber(payload.colorRgb[3]) or 255
				)
			end

			local host: BasePart? = nil
			if typeof(payload.targetPath) == "string" and #payload.targetPath > 0 then
				local targetInst = resolvePath(payload.targetPath)
				if targetInst then
					if targetInst:IsA("BasePart") then
						host = targetInst
					elseif targetInst:IsA("Model") then
						host = targetInst.PrimaryPart or targetInst:FindFirstChildWhichIsA("BasePart", true)
					else
						host = targetInst:FindFirstChildWhichIsA("BasePart", true)
					end
				end
			end

			if not host then
				local parent = ensureParentPath(tostring(payload.parentPath or "Workspace"))
				local p = Instance.new("Part")
				p.Name = tostring(payload.name or ("Vfx_" .. preset))
				p.Anchored = true
				p.CanCollide = false
				p.CanQuery = false
				p.CanTouch = false
				p.Transparency = 1
				p.Size = Vector3.new(1, 1, 1)
				local pos = payload.position
				if typeof(pos) == "table" and #pos >= 3 then
					p.Position = Vector3.new(tonumber(pos[1]) or 0, tonumber(pos[2]) or 0, tonumber(pos[3]) or 0)
				end
				p:SetAttribute("EnvelopeVfxPreset", preset)
				if typeof(payload.anchorId) == "string" and #payload.anchorId > 0 then
					p:SetAttribute("EnvelopeAnchorId", payload.anchorId)
				end
				p.Parent = parent
				host = p
			end

			local att = Instance.new("Attachment")
			att.Name = tostring(payload.name or ("EnvelopeVfx_" .. preset))
			att.Parent = host

			if preset == "sparks" then
				local pe = Instance.new("ParticleEmitter")
				pe.Color = ColorSequence.new(customColor or Color3.fromRGB(255, 196, 82), Color3.fromRGB(255, 88, 24))
				pe.Size = NumberSequence.new({ NumberSequenceKeypoint.new(0, 0.14 * scale), NumberSequenceKeypoint.new(1, 0) })
				pe.Lifetime = NumberRange.new(0.25, 0.65)
				pe.Rate = 28
				pe.Speed = NumberRange.new(8 * scale, 18 * scale)
				pe.SpreadAngle = Vector2.new(55, 55)
				pe.Acceleration = Vector3.new(0, -28, 0)
				pe.LightEmission = 1
				pe.Enabled = startEnabled
				pe.Parent = att

				local pl = Instance.new("PointLight")
				pl.Color = customColor or Color3.fromRGB(255, 175, 70)
				pl.Brightness = 1.6
				pl.Range = 9 * scale
				pl.Enabled = startEnabled
				pl.Parent = att
			elseif preset == "steam_vent" then
				local pe = Instance.new("ParticleEmitter")
				pe.Color = ColorSequence.new(customColor or Color3.fromRGB(228, 234, 240))
				pe.Size = NumberSequence.new({ NumberSequenceKeypoint.new(0, 0.45 * scale), NumberSequenceKeypoint.new(1, 2.2 * scale) })
				pe.Transparency = NumberSequence.new({
					NumberSequenceKeypoint.new(0, 0.45),
					NumberSequenceKeypoint.new(0.65, 0.72),
					NumberSequenceKeypoint.new(1, 1),
				})
				pe.Lifetime = NumberRange.new(1.1, 2.0)
				pe.Rate = 18
				pe.Speed = NumberRange.new(4 * scale, 8 * scale)
				pe.SpreadAngle = Vector2.new(18, 18)
				pe.Drag = 2.2
				pe.Enabled = startEnabled
				pe.Parent = att
			elseif preset == "smoke_plume" then
				local pe = Instance.new("ParticleEmitter")
				pe.Color = ColorSequence.new(customColor or Color3.fromRGB(54, 58, 64), Color3.fromRGB(28, 30, 34))
				pe.Size = NumberSequence.new({ NumberSequenceKeypoint.new(0, 0.7 * scale), NumberSequenceKeypoint.new(1, 3.4 * scale) })
				pe.Transparency = NumberSequence.new({
					NumberSequenceKeypoint.new(0, 0.35),
					NumberSequenceKeypoint.new(0.7, 0.65),
					NumberSequenceKeypoint.new(1, 1),
				})
				pe.Lifetime = NumberRange.new(2.2, 3.8)
				pe.Rate = 12
				pe.Speed = NumberRange.new(2 * scale, 4.5 * scale)
				pe.SpreadAngle = Vector2.new(24, 24)
				pe.Enabled = startEnabled
				pe.Parent = att
			elseif preset == "energy_glow" then
				local c = customColor or Color3.fromRGB(56, 214, 255)
				local pe = Instance.new("ParticleEmitter")
				pe.Color = ColorSequence.new(c, Color3.fromRGB(190, 245, 255))
				pe.Size = NumberSequence.new({
					NumberSequenceKeypoint.new(0, 0.15 * scale),
					NumberSequenceKeypoint.new(0.5, 0.4 * scale),
					NumberSequenceKeypoint.new(1, 0),
				})
				pe.Transparency = NumberSequence.new({ NumberSequenceKeypoint.new(0, 0.2), NumberSequenceKeypoint.new(1, 1) })
				pe.Lifetime = NumberRange.new(1.2, 2.4)
				pe.Rate = 22
				pe.Speed = NumberRange.new(0.8 * scale, 2.2 * scale)
				pe.SpreadAngle = Vector2.new(180, 180)
				pe.LightEmission = 1
				pe.Enabled = startEnabled
				pe.Parent = att

				local pl = Instance.new("PointLight")
				pl.Color = c
				pl.Brightness = 2.6
				pl.Range = 18 * scale
				pl.Shadows = true
				pl.Enabled = startEnabled
				pl.Parent = att
			elseif preset == "fire_burst" then
				local pe = Instance.new("ParticleEmitter")
				pe.Color = ColorSequence.new({
					ColorSequenceKeypoint.new(0, Color3.fromRGB(255, 240, 140)),
					ColorSequenceKeypoint.new(0.45, customColor or Color3.fromRGB(255, 115, 24)),
					ColorSequenceKeypoint.new(1, Color3.fromRGB(90, 20, 10)),
				})
				pe.Size = NumberSequence.new({ NumberSequenceKeypoint.new(0, 0.7 * scale), NumberSequenceKeypoint.new(1, 0.15 * scale) })
				pe.Lifetime = NumberRange.new(0.45, 0.9)
				pe.Rate = 32
				pe.Speed = NumberRange.new(4 * scale, 9 * scale)
				pe.SpreadAngle = Vector2.new(22, 22)
				pe.LightEmission = 1
				pe.Enabled = startEnabled
				pe.Parent = att

				local pl = Instance.new("PointLight")
				pl.Color = Color3.fromRGB(255, 130, 42)
				pl.Brightness = 2.4
				pl.Range = 16 * scale
				pl.Enabled = startEnabled
				pl.Parent = att
			elseif preset == "warning_strobe" then
				local pl = Instance.new("PointLight")
				pl.Name = "WarningStrobeLight"
				pl.Color = customColor or Color3.fromRGB(255, 36, 30)
				pl.Brightness = 3.2
				pl.Range = 22 * scale
				pl.Shadows = true
				pl.Enabled = startEnabled
				pl.Parent = att
			else
				-- dust_motes default
				local pe = Instance.new("ParticleEmitter")
				pe.Color = ColorSequence.new(customColor or Color3.fromRGB(230, 232, 224))
				pe.Size = NumberSequence.new(0.05 * scale)
				pe.Transparency = NumberSequence.new({
					NumberSequenceKeypoint.new(0, 1),
					NumberSequenceKeypoint.new(0.3, 0.65),
					NumberSequenceKeypoint.new(0.7, 0.65),
					NumberSequenceKeypoint.new(1, 1),
				})
				pe.Lifetime = NumberRange.new(4.0, 7.5)
				pe.Rate = 8
				pe.Speed = NumberRange.new(0.15, 0.45)
				pe.SpreadAngle = Vector2.new(180, 180)
				pe.Enabled = startEnabled
				pe.Parent = att
			end

			return {
				spawned = true,
				preset = preset,
				path = SnapshotCollector.getInstancePath(att),
				hostPath = SnapshotCollector.getInstancePath(host :: Instance),
			}
		end)

	elseif cmdType == "autoswap_imported_meshes" then
		return withUndoRecording("AutoSwapImportedMeshes", function()
			local function normalizeName(raw: string): string
				local stripped = string.gsub(raw, "%.glb$", "")
				stripped = string.gsub(stripped, "%.fbx$", "")
				stripped = string.gsub(stripped, "_ImportPlaceholder$", "")
				stripped = string.gsub(stripped, "[%s_%-%./]+", "")
				return string.lower(stripped)
			end

			-- 1. Collect all Envelope _ImportPlaceholder parts in Workspace
			local placeholders: { BasePart } = {}
			for _, desc in ipairs(workspace:GetDescendants()) do
				if desc:IsA("BasePart") then
					local attrName = desc:GetAttribute("EnvelopeAssetName")
					local isSwapped = desc:GetAttribute("EnvelopeAutoSwapped") == true
					if
						not isSwapped
						and (
							(typeof(attrName) == "string" and #attrName > 0 and string.sub(desc.Name, -18) == "_ImportPlaceholder")
							or string.sub(desc.Name, -18) == "_ImportPlaceholder"
						)
					then
						table.insert(placeholders, desc)
					end
				end
			end

			if #placeholders == 0 then
				return {
					swappedCount = 0,
					swapped = {},
					pendingPlaceholders = {},
					message = "No _ImportPlaceholder boxes found in Workspace.",
				}
			end

			local placeholderSet: { [Instance]: boolean } = {}
			for _, ph in ipairs(placeholders) do
				placeholderSet[ph] = true
			end

			-- 2. Index candidate imported Models / MeshParts in Workspace AND reusable already-swapped templates
			local rawCandidatesByKey: { [string]: { PVInstance } } = {}
			local templateByKey: { [string]: PVInstance } = {}

			local function indexCandidate(inst: Instance)
				if placeholderSet[inst] then
					return
				end
				if inst:IsA("Model") or inst:IsA("MeshPart") then
					local rawAttr = inst:GetAttribute("EnvelopeAssetName")
					local sourceName = if typeof(rawAttr) == "string" and #rawAttr > 0 then rawAttr else inst.Name
					local key = normalizeName(sourceName)
					if #key == 0 then
						return
					end
					if inst:GetAttribute("EnvelopeAutoSwapped") == true then
						if not templateByKey[key] then
							templateByKey[key] = inst :: PVInstance
						end
					else
						if not rawCandidatesByKey[key] then
							rawCandidatesByKey[key] = {}
						end
						table.insert(rawCandidatesByKey[key], inst :: PVInstance)
					end
				end
			end

			for _, child in ipairs(workspace:GetChildren()) do
				indexCandidate(child)
				if child:IsA("Folder") and child.Name ~= "WorldAnchors" then
					for _, sub in ipairs(child:GetChildren()) do
						indexCandidate(sub)
						if sub:IsA("Folder") then
							for _, leaf in ipairs(sub:GetChildren()) do
								indexCandidate(leaf)
							end
						end
					end
				end
			end

			local usedRawCandidates: { [Instance]: boolean } = {}
			local swapped: { any } = {}
			local pending: { any } = {}

			for _, ph in ipairs(placeholders) do
				local rawAssetName = ph:GetAttribute("EnvelopeAssetName")
				local assetName = if typeof(rawAssetName) == "string" and #rawAssetName > 0
					then rawAssetName
					else string.gsub(ph.Name, "_ImportPlaceholder$", "")
				local customInstName = ph:GetAttribute("EnvelopeInstanceName")
				local finalName = if typeof(customInstName) == "string" and #customInstName > 0
					then customInstName
					else assetName
				local instScale = tonumber(ph:GetAttribute("EnvelopeInstanceScale")) or 1
				local key = normalizeName(assetName)
				local matches = rawCandidatesByKey[key]

				local chosen: PVInstance? = nil
				local wasCloned = false

				-- Prefer an unused raw imported mesh first
				if matches then
					for _, cand in ipairs(matches) do
						if not usedRawCandidates[cand] and not cand:IsDescendantOf(ph) then
							chosen = cand
							usedRawCandidates[cand] = true
							if not templateByKey[key] then
								templateByKey[key] = cand
							end
							break
						end
					end
				end

				-- 1-to-Many Modular Kit Instancing: clone template for remaining copies!
				if not chosen and templateByKey[key] then
					chosen = templateByKey[key]:Clone() :: PVInstance
					wasCloned = true
				end

				if not chosen then
					table.insert(pending, {
						assetName = assetName,
						placeholderPath = SnapshotCollector.getInstancePath(ph),
						stagedFile = ph:GetAttribute("EnvelopeStagedFile"),
					})
				else
					local targetParent = ph.Parent or workspace

					local function stabilizePart(bp: BasePart)
						bp.Anchored = true
					end
					if chosen:IsA("BasePart") then
						stabilizePart(chosen)
					else
						for _, d in ipairs(chosen:GetDescendants()) do
							if d:IsA("BasePart") then
								stabilizePart(d)
							end
						end
					end

					-- Apply per-instance scale factor before floor-flush alignment
					if math.abs(instScale - 1) >= 0.001 then
						local clampedScale = math.clamp(instScale, 0.1, 10)
						if chosen:IsA("Model") then
							pcall(function()
								chosen:ScaleTo(chosen:GetScale() * clampedScale)
							end)
						elseif chosen:IsA("BasePart") then
							chosen.Size *= clampedScale
						end
					end

					-- Exact floor-flush CFrame & rotation alignment using placeholder bottom-center!
					local targetBottomCf = ph.CFrame * CFrame.new(0, -ph.Size.Y * 0.5, 0)
					if chosen:IsA("Model") then
						local bbCf, bbSize = chosen:GetBoundingBox()
						local currentPivot = chosen:GetPivot()
						local currentBottomY = bbCf.Position.Y - bbSize.Y * 0.5
						local pivotAboveBottom = currentPivot.Position.Y - currentBottomY
						chosen:PivotTo(targetBottomCf * CFrame.new(0, pivotAboveBottom, 0))
					elseif chosen:IsA("BasePart") then
						chosen.CFrame = targetBottomCf * CFrame.new(0, chosen.Size.Y * 0.5, 0)
					end

					chosen.Name = finalName
					chosen.Parent = targetParent

					-- Transfer all Envelope metadata attributes
					for attrKey, attrVal in pairs(ph:GetAttributes()) do
						pcall(function()
							chosen:SetAttribute(attrKey, attrVal)
						end)
					end
					chosen:SetAttribute("EnvelopeAssetName", assetName)
					chosen:SetAttribute("EnvelopeAutoSwapped", true)

					-- Preserve any VFX Attachments / Lights / ProximityPrompts attached to the placeholder
					local hostPart: BasePart? = if chosen:IsA("BasePart")
						then chosen
						else (chosen :: Model).PrimaryPart or chosen:FindFirstChildWhichIsA("BasePart", true)
					if hostPart then
						for _, child in ipairs(ph:GetChildren()) do
							if child.Name ~= "EnvelopePlaceholderLabel" and not child:IsA("BillboardGui") then
								child.Parent = hostPart
							end
						end
					end

					local oldPath = SnapshotCollector.getInstancePath(ph)
					ph.Parent = nil

					table.insert(swapped, {
						assetName = assetName,
						instanceName = finalName,
						clonedFromTemplate = wasCloned,
						newPath = SnapshotCollector.getInstancePath(chosen),
						replacedPlaceholder = oldPath,
						anchorId = chosen:GetAttribute("EnvelopeAnchorId"),
					})
				end
			end

			return {
				swappedCount = #swapped,
				pendingCount = #pending,
				swapped = swapped,
				pendingPlaceholders = pending,
			}
		end)

	elseif cmdType == "generate_terrain" then
		return withUndoRecording("GenerateTerrain", function()
			return WorldMapCommands.generateTerrain(payload)
		end)

	elseif cmdType == "build_paths" then
		return withUndoRecording("BuildMapPaths", function()
			return WorldMapCommands.buildPaths(payload, ensureParentPath)
		end)

	elseif cmdType == "place_asset_instances" then
		return withUndoRecording("PlaceAssetInstances", function()
			return WorldMapCommands.placeAssetInstances(payload, ensureParentPath)
		end)

	elseif cmdType == "scatter_zone" then
		return withUndoRecording("ScatterZone", function()
			return WorldMapCommands.scatterZone(payload, ensureParentPath)
		end)

	elseif cmdType == "audit_map" then
		return WorldMapCommands.auditMap(payload)

	elseif cmdType == "verify_game_integrity" then
		return IntegrityVerifier.verify(payload)

	elseif cmdType == "run_luau" then
		local code = tostring(payload.code or "")
		local fn, compileErr = loadstring(code)
		if not fn then
			error("Luau compile error: " .. tostring(compileErr))
		end
		local okExec, res = pcall(fn)
		if not okExec then
			error("Luau runtime error: " .. tostring(res))
		end
		return { ok = true, returnValue = tostring(res) }

	elseif cmdType == "run_playtest" then
		return {
			ok = true,
			note = "Studio plugin Edit-mode sandbox cannot click Play Solo programmatically without Studio TestService harness; returning latest Output logs.",
			logs = context.recentLogs,
		}
	end

	error("Unknown Studio command type: " .. tostring(cmdType))
end

return StudioCommands
