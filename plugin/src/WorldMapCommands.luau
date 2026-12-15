--!strict

local ServerStorage = game:GetService("ServerStorage")
local SnapshotCollector = require(script.Parent:WaitForChild("SnapshotCollector"))

local WorldMapCommands = {}

local function parseMaterial(name: any, fallback: Enum.Material): Enum.Material
	if typeof(name) == "string" and #name > 0 then
		local clean = string.gsub(name, "^Enum%.Material%.", "")
		local ok, mat = pcall(function()
			return (Enum.Material :: any)[clean]
		end)
		if ok and typeof(mat) == "EnumItem" then
			return mat :: Enum.Material
		end
	end
	return fallback
end

local function normalizeAssetKey(raw: string): string
	local stripped = string.gsub(raw, "%.glb$", "")
	stripped = string.gsub(stripped, "%.fbx$", "")
	stripped = string.gsub(stripped, "_ImportPlaceholder$", "")
	stripped = string.gsub(stripped, "[%s_%-%./]+", "")
	return string.lower(stripped)
end

local function smoothstep(edge0: number, edge1: number, x: number): number
	if edge1 <= edge0 then
		return if x >= edge1 then 1 else 0
	end
	local t = math.clamp((x - edge0) / (edge1 - edge0), 0, 1)
	return t * t * (3 - 2 * t)
end

local function stabilizeAndAnchor(inst: Instance)
	if inst:IsA("BasePart") then
		inst.Anchored = true
	else
		for _, d in ipairs(inst:GetDescendants()) do
			if d:IsA("BasePart") then
				d.Anchored = true
			end
		end
	end
end

local function scalePVInstance(inst: PVInstance, scaleFactor: number)
	if math.abs(scaleFactor - 1) < 0.001 then
		return
	end
	local clamped = math.clamp(scaleFactor, 0.1, 10)
	if inst:IsA("Model") then
		pcall(function()
			inst:ScaleTo(inst:GetScale() * clamped)
		end)
	elseif inst:IsA("BasePart") then
		inst.Size *= clamped
	end
end

local function alignBottomFlush(inst: PVInstance, targetBottomCf: CFrame)
	if inst:IsA("Model") then
		local bbCf, bbSize = inst:GetBoundingBox()
		local currentPivot = inst:GetPivot()
		local currentBottomY = bbCf.Position.Y - bbSize.Y * 0.5
		local pivotAboveBottom = currentPivot.Position.Y - currentBottomY
		inst:PivotTo(targetBottomCf * CFrame.new(0, pivotAboveBottom, 0))
	elseif inst:IsA("BasePart") then
		inst.CFrame = targetBottomCf * CFrame.new(0, inst.Size.Y * 0.5, 0)
	end
end

local function findTemplateForAsset(assetName: string): PVInstance?
	local key = normalizeAssetKey(assetName)
	if #key == 0 then
		return nil
	end

	local function checkContainer(container: Instance?): PVInstance?
		if not container then
			return nil
		end
		for _, desc in ipairs(container:GetDescendants()) do
			if desc:IsA("Model") or desc:IsA("MeshPart") then
				local isPlaceholder = string.sub(desc.Name, -18) == "_ImportPlaceholder"
					or (desc:IsA("BasePart") and desc:GetAttribute("EnvelopeStagedFile") ~= nil and desc:GetAttribute("EnvelopeAutoSwapped") ~= true)
				if not isPlaceholder then
					local attrName = desc:GetAttribute("EnvelopeAssetName")
					local candidateName = if typeof(attrName) == "string" and #attrName > 0 then attrName else desc.Name
					if normalizeAssetKey(candidateName) == key then
						return desc :: PVInstance
					end
				end
			end
		end
		return nil
	end

	local templatesFolder = ServerStorage:FindFirstChild("EnvelopeAssetTemplates")
	local fromTemplates = checkContainer(templatesFolder)
	if fromTemplates then
		return fromTemplates
	end
	return checkContainer(workspace)
end

local function raycastGroundY(x: number, approxY: number, z: number, ignoreList: { Instance }): (number?, Vector3?)
	local params = RaycastParams.new()
	params.FilterType = Enum.RaycastFilterType.Exclude
	params.FilterDescendantsInstances = ignoreList
	params.IgnoreWater = false

	local origin = Vector3.new(x, approxY + 90, z)
	local result = workspace:Raycast(origin, Vector3.new(0, -240, 0), params)
	if result then
		return result.Position.Y, result.Normal
	end
	return nil, nil
end

local function createInstancePlaceholder(params: {
	assetName: string,
	instanceName: string,
	localFilePath: string,
	role: string,
	sizeStuds: { number },
	bottomCf: CFrame,
	scale: number,
	zoneId: string?,
	showLabel: boolean,
	parent: Instance,
}): BasePart
	local sz = params.sizeStuds
	local sx = math.max(0.8, (tonumber(sz[1]) or 4) * params.scale)
	local szDepth = math.max(0.8, (tonumber(sz[2]) or 4) * params.scale)
	local sy = math.max(0.8, (tonumber(sz[3]) or 4) * params.scale)

	local part = Instance.new("Part")
	part.Name = params.instanceName .. "_ImportPlaceholder"
	part.Anchored = true
	part.CanCollide = false
	part.Transparency = 0.55
	part.Material = Enum.Material.Neon
	part.Color = if params.role == "dressing"
		then Color3.fromRGB(52, 211, 153)
		elseif params.role == "environment" then Color3.fromRGB(245, 158, 11)
		else Color3.fromRGB(99, 102, 241)
	part.Size = Vector3.new(sx, sy, szDepth)
	part.CFrame = params.bottomCf * CFrame.new(0, sy * 0.5, 0)

	part:SetAttribute("EnvelopeAssetName", params.assetName)
	part:SetAttribute("EnvelopeInstanceName", params.instanceName)
	part:SetAttribute("EnvelopeInstanceScale", params.scale)
	part:SetAttribute("EnvelopeStagedFile", params.localFilePath)
	part:SetAttribute("EnvelopeRole", params.role)
	if params.zoneId and #params.zoneId > 0 then
		part:SetAttribute("EnvelopeZoneId", params.zoneId)
	end

	if params.showLabel then
		local bb = Instance.new("BillboardGui")
		bb.Name = "EnvelopePlaceholderLabel"
		bb.Size = UDim2.fromOffset(200, 38)
		bb.StudsOffset = Vector3.new(0, sy * 0.5 + 1.4, 0)
		bb.AlwaysOnTop = true
		bb.Parent = part

		local lbl = Instance.new("TextLabel")
		lbl.Size = UDim2.fromScale(1, 1)
		lbl.BackgroundColor3 = Color3.fromRGB(23, 28, 38)
		lbl.BackgroundTransparency = 0.2
		lbl.TextColor3 = Color3.fromRGB(232, 237, 247)
		lbl.TextScaled = true
		lbl.Font = Enum.Font.GothamBold
		lbl.Text = "Kit: " .. params.assetName
		lbl.Parent = bb
	end

	part.Parent = params.parent
	return part
end

function WorldMapCommands.generateTerrain(payload: { [string]: any }): any
	local terrain = workspace.Terrain
	local biome = tostring(payload.biome or "rolling_hills")
	local sizeArr = if typeof(payload.sizeStuds) == "table" then payload.sizeStuds else { 320, 320 }
	local widthX = math.clamp(tonumber(sizeArr[1]) or 320, 48, 1024)
	local depthZ = math.clamp(tonumber(sizeArr[2]) or 320, 48, 1024)

	local centerArr = if typeof(payload.centerStuds) == "table" then payload.centerStuds else { 0, 0, 0 }
	local cx = tonumber(centerArr[1]) or 0
	local baseY = tonumber(payload.baseElevationStuds) or (tonumber(centerArr[2]) or 0)
	local cz = tonumber(centerArr[3]) or 0

	local maxRelief = if biome == "flat_grounds"
		then 0
		else math.clamp(tonumber(payload.maxReliefStuds) or 22, 0, 96)
	local waterLevel: number? = if payload.waterLevelStuds ~= nil
		then tonumber(payload.waterLevelStuds)
		elseif biome == "coastal_island" then baseY - 4
		else nil
	local perimeterWall = math.clamp(tonumber(payload.perimeterWallHeightStuds) or 0, 0, 80)
	local seed = tonumber(payload.seed) or 1337
	local clearExisting = if payload.clearExisting ~= nil then payload.clearExisting == true else true
	local removeBaseplate = if payload.removeBaseplate ~= nil then payload.removeBaseplate == true else true

	if clearExisting then
		terrain:Clear()
	end
	if removeBaseplate then
		local bp = workspace:FindFirstChild("Baseplate")
		if bp and bp:IsA("BasePart") then
			bp.Parent = nil
		end
	end

	-- Normalize flat building pads
	type PadInfo = {
		minX: number,
		maxX: number,
		minZ: number,
		maxZ: number,
		y: number,
		material: Enum.Material,
		blendDist: number,
	}
	local pads: { PadInfo } = {}
	if typeof(payload.pads) == "table" then
		for _, p in ipairs(payload.pads) do
			if typeof(p) == "table" and typeof(p.centerStuds) == "table" and typeof(p.sizeStuds) == "table" then
				local pc = p.centerStuds
				local ps = p.sizeStuds
				local margin = tonumber(p.marginStuds) or 3
				local hw = (tonumber(ps[1]) or 16) * 0.5 + margin
				local hd = (tonumber(ps[2]) or 16) * 0.5 + margin
				local px = tonumber(pc[1]) or 0
				local py = tonumber(pc[2]) or baseY
				local pz = tonumber(pc[3]) or 0
				table.insert(pads, {
					minX = px - hw,
					maxX = px + hw,
					minZ = pz - hd,
					maxZ = pz + hd,
					y = py,
					material = parseMaterial(p.padMaterial, Enum.Material.Concrete),
					blendDist = 14,
				})
			end
		end
	end

	local seedX = (seed % 997) * 0.371
	local seedZ = (math.floor(seed / 7) % 991) * 0.519
	local halfW = widthX * 0.5
	local halfD = depthZ * 0.5

	local function sampleHeightAndMaterial(wx: number, wz: number): (number, Enum.Material)
		local nx = (wx - cx) / math.max(halfW, 1)
		local nz = (wz - cz) / math.max(halfD, 1)
		local edgeDist = math.max(math.abs(nx), math.abs(nz))

		local h = baseY
		if maxRelief > 0 then
			local n1 = math.noise(wx * 0.008 + seedX, wz * 0.008 + seedZ)
			local n2 = math.noise(wx * 0.022 - seedZ, wz * 0.022 + seedX) * 0.45
			local combined = n1 + n2
			if biome == "coastal_island" then
				local radial = math.sqrt(nx * nx + nz * nz)
				local islandMask = 1 - smoothstep(0.58, 1.0, radial)
				h = (waterLevel or (baseY - 4)) - 10 + (14 + (combined * 0.5 + 0.5) * maxRelief) * islandMask
			elseif biome == "canyon_basin" then
				local rim = smoothstep(0.55, 0.95, edgeDist)
				h = baseY + combined * (maxRelief * 0.35) + rim * math.max(maxRelief, 24)
			elseif biome == "industrial_valley" then
				local rim = smoothstep(0.62, 0.96, edgeDist)
				h = baseY + combined * (maxRelief * 0.25) + rim * math.max(maxRelief * 0.85, 18)
			else
				h = baseY + combined * (maxRelief * 0.65)
			end
		end

		if perimeterWall > 0 then
			local wallBlend = smoothstep(0.76, 0.97, edgeDist)
			local ridgeNoise = (math.noise(wx * 0.03 + seedX, wz * 0.03 - seedZ) * 0.3 + 0.85)
			h += wallBlend * perimeterWall * ridgeNoise
		end

		-- Biome surface material
		local surfMat = Enum.Material.Grass
		if biome == "industrial_valley" then
			surfMat = if h > baseY + 10 then Enum.Material.Slate else Enum.Material.Ground
		elseif biome == "canyon_basin" then
			surfMat = if h > baseY + 8 then Enum.Material.Rock else Enum.Material.Sandstone
		elseif biome == "snowy_highlands" then
			surfMat = if h > baseY + 16 then Enum.Material.Rock else Enum.Material.Snow
		elseif biome == "coastal_island" then
			local wl = waterLevel or (baseY - 4)
			if h <= wl + 3.5 then
				surfMat = Enum.Material.Sand
			elseif h > baseY + 18 then
				surfMat = Enum.Material.Rock
			else
				surfMat = Enum.Material.Grass
			end
		elseif biome == "rolling_hills" then
			surfMat = if h > baseY + 16 then Enum.Material.Rock else Enum.Material.Grass
		else
			surfMat = Enum.Material.Grass
		end

		-- Smoothly flatten terrain flush to every declared building/zone pad
		local padWeightBest = 0
		for _, pad in ipairs(pads) do
			local dx = if wx < pad.minX then pad.minX - wx elseif wx > pad.maxX then wx - pad.maxX else 0
			local dz = if wz < pad.minZ then pad.minZ - wz elseif wz > pad.maxZ then wz - pad.maxZ else 0
			local dist = math.sqrt(dx * dx + dz * dz)
			if dist < pad.blendDist then
				local w = 1 - smoothstep(0, pad.blendDist, dist)
				h = h * (1 - w) + pad.y * w
				if dist <= 1.5 and w >= padWeightBest then
					padWeightBest = w
					surfMat = pad.material
				end
			end
		end

		return h, surfMat
	end

	-- Write terrain in fast 128-stud (32-voxel) chunks using Terrain:WriteVoxels
	local res = 4
	local minWorldX = math.floor((cx - halfW) / res) * res
	local maxWorldX = math.ceil((cx + halfW) / res) * res
	local minWorldZ = math.floor((cz - halfD) / res) * res
	local maxWorldZ = math.ceil((cz + halfD) / res) * res

	local minWorldY = math.floor((baseY - 24) / res) * res
	if waterLevel and waterLevel - 16 < minWorldY then
		minWorldY = math.floor((waterLevel - 16) / res) * res
	end
	local maxWorldY = math.ceil((baseY + maxRelief + perimeterWall + 16) / res) * res

	local chunkSpan = 128
	local chunksWritten = 0
	local totalVoxels = 0

	for tileX = minWorldX, maxWorldX - res, chunkSpan do
		local tileEndX = math.min(maxWorldX, tileX + chunkSpan)
		local sizeX = math.max(1, math.round((tileEndX - tileX) / res))
		for tileZ = minWorldZ, maxWorldZ - res, chunkSpan do
			local tileEndZ = math.min(maxWorldZ, tileZ + chunkSpan)
			local sizeZ = math.max(1, math.round((tileEndZ - tileZ) / res))
			local sizeY = math.max(1, math.round((maxWorldY - minWorldY) / res))

			local materials = table.create(sizeX)
			local occupancy = table.create(sizeX)

			for ix = 1, sizeX do
				local wx = tileX + (ix - 0.5) * res
				local matCol = table.create(sizeY)
				local occCol = table.create(sizeY)
				materials[ix] = matCol
				occupancy[ix] = occCol

				for iy = 1, sizeY do
					matCol[iy] = table.create(sizeZ, Enum.Material.Air)
					occCol[iy] = table.create(sizeZ, 0)
				end

				for iz = 1, sizeZ do
					local wz = tileZ + (iz - 0.5) * res
					local surfaceY, surfMat = sampleHeightAndMaterial(wx, wz)

					for iy = 1, sizeY do
						local vyBottom = minWorldY + (iy - 1) * res
						local vyTop = vyBottom + res
						if surfaceY >= vyTop then
							occCol[iy][iz] = 1
							matCol[iy][iz] = if surfaceY - vyTop < res * 1.5
								then surfMat
								else Enum.Material.Rock
						elseif surfaceY > vyBottom then
							occCol[iy][iz] = math.clamp((surfaceY - vyBottom) / res, 0.05, 1)
							matCol[iy][iz] = surfMat
						elseif waterLevel and waterLevel > vyBottom then
							occCol[iy][iz] = math.clamp((waterLevel - vyBottom) / res, 0.1, 1)
							matCol[iy][iz] = Enum.Material.Water
						end
					end
				end
			end

			local region = Region3.new(
				Vector3.new(tileX, minWorldY, tileZ),
				Vector3.new(tileEndX, maxWorldY, tileEndZ)
			):ExpandToGrid(res)
			terrain:WriteVoxels(region, res, materials, occupancy)
			chunksWritten += 1
			totalVoxels += sizeX * sizeY * sizeZ
		end
	end

	return {
		generated = true,
		biome = biome,
		sizeStuds = { widthX, depthZ },
		padsCarved = #pads,
		waterLevelStuds = waterLevel,
		chunksWritten = chunksWritten,
		totalVoxels = totalVoxels,
	}
end

function WorldMapCommands.buildPaths(payload: { [string]: any }, ensureParentPath: (string) -> Instance): any
	local terrain = workspace.Terrain
	local worldName = tostring(payload.worldName or "GameWorld")
	local pathsFolder = ensureParentPath("Workspace." .. worldName .. ".MapPaths")
	local connections = if typeof(payload.connections) == "table" then payload.connections else {}

	local segmentsBuilt = 0
	local terrainPaintedSegments = 0

	for _, conn in ipairs(connections) do
		if typeof(conn) == "table" and typeof(conn.waypointsStuds) == "table" and #conn.waypointsStuds >= 2 then
			local kind = tostring(conn.kind or "path")
			local connId = tostring(conn.id or ("Path_" .. tostring(segmentsBuilt + 1)))
			local width = math.max(4.5, tonumber(conn.widthStuds) or 8)
			local useTerrainPaint = if conn.useTerrainPaint ~= nil
				then conn.useTerrainPaint == true
				else (kind == "road" or kind == "path")
			local defaultMat = if kind == "road"
				then Enum.Material.Asphalt
				elseif kind == "bridge" then Enum.Material.WoodPlanks
				elseif kind == "stairs" or kind == "ramp" or kind == "corridor" then Enum.Material.Concrete
				else Enum.Material.Cobblestone
			local mat = parseMaterial(conn.surfaceMaterial, defaultMat)

			local pts = conn.waypointsStuds
			for i = 1, #pts - 1 do
				local aRaw = pts[i]
				local bRaw = pts[i + 1]
				if typeof(aRaw) == "table" and typeof(bRaw) == "table" then
					local p1 = Vector3.new(tonumber(aRaw[1]) or 0, tonumber(aRaw[2]) or 0, tonumber(aRaw[3]) or 0)
					local p2 = Vector3.new(tonumber(bRaw[1]) or 0, tonumber(bRaw[2]) or 0, tonumber(bRaw[3]) or 0)
					local delta = p2 - p1
					local len = delta.Magnitude
					if len > 0.5 then
						local mid = (p1 + p2) * 0.5
						local cf = CFrame.lookAt(mid, p2)

						if useTerrainPaint then
							-- Fill solid road/trail bed into Terrain and carve clear headroom above it
							terrain:FillBlock(cf * CFrame.new(0, -1.5, 0), Vector3.new(width, 3, len + 2), mat)
							terrain:FillBlock(cf * CFrame.new(0, 6.5, 0), Vector3.new(width + 2, 11, len + 2), Enum.Material.Air)
							terrainPaintedSegments += 1
						else
							-- Clean structural deck for bridges, ramps, stairs, or explicit raised walkways
							local deck = Instance.new("Part")
							deck.Name = connId .. "_Seg_" .. tostring(i)
							deck.Anchored = true
							deck.Material = mat
							deck.Color = if mat == Enum.Material.Asphalt
								then Color3.fromRGB(58, 62, 68)
								elseif mat == Enum.Material.WoodPlanks then Color3.fromRGB(122, 88, 58)
								else Color3.fromRGB(128, 132, 136)
							deck.Size = Vector3.new(width, 1.2, len + 0.6)
							deck.CFrame = cf * CFrame.new(0, -0.6, 0)
							deck:SetAttribute("EnvelopeConnectionId", connId)
							deck:SetAttribute("EnvelopeConnectionKind", kind)
							deck.Parent = pathsFolder
						end
						segmentsBuilt += 1
					end
				end
			end
		end
	end

	return {
		built = true,
		pathsFolder = SnapshotCollector.getInstancePath(pathsFolder),
		segmentsBuilt = segmentsBuilt,
		terrainPaintedSegments = terrainPaintedSegments,
	}
end

function WorldMapCommands.placeAssetInstances(
	payload: { [string]: any },
	ensureParentPath: (string) -> Instance
): any
	local assetName = tostring(payload.assetName or "KitAsset")
	local parentPath = tostring(payload.parentPath or ("Workspace.Instances." .. assetName))
	local parent = ensureParentPath(parentPath)
	local localFilePath = tostring(payload.localFilePath or "")
	local role = tostring(payload.role or "dressing")
	local sizeStuds = if typeof(payload.sizeStuds) == "table" then payload.sizeStuds else { 4, 4, 4 }
	local snapToGround = payload.snapToGround == true
	local instances = if typeof(payload.instances) == "table" then payload.instances else {}

	local template = findTemplateForAsset(assetName)
	local usedRealMesh = template ~= nil
	local placedPaths: { string } = {}
	local ignoreList: { Instance } = { parent }

	for idx, spec in ipairs(instances) do
		if typeof(spec) == "table" and typeof(spec.position) == "table" then
			local pos = spec.position
			local px = tonumber(pos[1]) or 0
			local py = tonumber(pos[2]) or 0
			local pz = tonumber(pos[3]) or 0

			if snapToGround then
				local groundY = raycastGroundY(px, py, pz, ignoreList)
				if groundY ~= nil then
					py = groundY
				end
			end

			local rot = spec.rotationDeg
			local cf = CFrame.new(px, py, pz)
			if typeof(rot) == "table" and #rot >= 3 then
				cf *= CFrame.Angles(
					math.rad(tonumber(rot[1]) or 0),
					math.rad(tonumber(rot[2]) or 0),
					math.rad(tonumber(rot[3]) or 0)
				)
			end

			local scale = tonumber(spec.scale) or 1
			local instName = if typeof(spec.name) == "string" and #spec.name > 0
				then spec.name
				else assetName .. "_" .. tostring(idx)
			local zoneId = if typeof(spec.zoneId) == "string" then spec.zoneId else nil

			if template then
				local clone = template:Clone() :: PVInstance
				clone.Name = instName
				stabilizeAndAnchor(clone)
				scalePVInstance(clone, scale)
				alignBottomFlush(clone, cf)
				clone:SetAttribute("EnvelopeAssetName", assetName)
				clone:SetAttribute("EnvelopeInstanceName", instName)
				clone:SetAttribute("EnvelopeInstanceScale", scale)
				clone:SetAttribute("EnvelopeAutoSwapped", true)
				if zoneId and #zoneId > 0 then
					clone:SetAttribute("EnvelopeZoneId", zoneId)
				end
				clone.Parent = parent
				table.insert(placedPaths, SnapshotCollector.getInstancePath(clone))
			else
				local ph = createInstancePlaceholder({
					assetName = assetName,
					instanceName = instName,
					localFilePath = localFilePath,
					role = role,
					sizeStuds = sizeStuds,
					bottomCf = cf,
					scale = scale,
					zoneId = zoneId,
					showLabel = idx == 1,
					parent = parent,
				})
				table.insert(placedPaths, SnapshotCollector.getInstancePath(ph))
			end
		end
	end

	return {
		placedCount = #placedPaths,
		usedRealMesh = usedRealMesh,
		assetName = assetName,
		parentPath = SnapshotCollector.getInstancePath(parent),
		samplePaths = { placedPaths[1], placedPaths[2], placedPaths[3] },
	}
end

function WorldMapCommands.scatterZone(
	payload: { [string]: any },
	ensureParentPath: (string) -> Instance
): any
	local assetName = tostring(payload.assetName or "ScatterProp")
	local zoneId = tostring(payload.zoneId or "zone")
	local parentPath = tostring(payload.parentPath or ("Workspace.Scatter." .. zoneId .. "_" .. assetName))
	local parent = ensureParentPath(parentPath)
	local localFilePath = tostring(payload.localFilePath or "")
	local role = tostring(payload.role or "dressing")
	local sizeStuds = if typeof(payload.sizeStuds) == "table" then payload.sizeStuds else { 4, 4, 4 }

	local zc = if typeof(payload.zoneCenterStuds) == "table" then payload.zoneCenterStuds else { 0, 0, 0 }
	local zs = if typeof(payload.zoneSizeStuds) == "table" then payload.zoneSizeStuds else { 60, 60, 20 }
	local cx = tonumber(zc[1]) or 0
	local cy = tonumber(zc[2]) or 0
	local cz = tonumber(zc[3]) or 0
	local halfW = math.max(4, (tonumber(zs[1]) or 60) * 0.5 - 2)
	local halfD = math.max(4, (tonumber(zs[2]) or 60) * 0.5 - 2)

	local count = math.clamp(tonumber(payload.count) or 15, 1, 150)
	local minSpacing = math.max(1.5, tonumber(payload.minSpacingStuds) or 6)
	local randomYaw = if payload.randomYaw ~= nil then payload.randomYaw == true else true
	local minScale = math.clamp(tonumber(payload.minScale) or 0.85, 0.25, 4)
	local maxScale = math.clamp(tonumber(payload.maxScale) or 1.2, minScale, 5)
	local maxSlopeDeg = math.clamp(tonumber(payload.maxSlopeDeg) or 35, 5, 80)
	local snapToGround = if payload.snapToGround ~= nil then payload.snapToGround == true else true
	local rng = Random.new(tonumber(payload.seed) or 4242)

	type ExclusionBox = { minX: number, maxX: number, minZ: number, maxZ: number }
	local exclusions: { ExclusionBox } = {}
	if typeof(payload.exclusionZones) == "table" then
		for _, ex in ipairs(payload.exclusionZones) do
			if typeof(ex) == "table" and typeof(ex.centerStuds) == "table" and typeof(ex.sizeStuds) == "table" then
				local ec = ex.centerStuds
				local es = ex.sizeStuds
				local margin = tonumber(ex.marginStuds) or 3
				local hw = (tonumber(es[1]) or 8) * 0.5 + margin
				local hd = (tonumber(es[2]) or 8) * 0.5 + margin
				local exX = tonumber(ec[1]) or 0
				local exZ = tonumber(ec[3]) or 0
				table.insert(exclusions, {
					minX = exX - hw,
					maxX = exX + hw,
					minZ = exZ - hd,
					maxZ = exZ + hd,
				})
			end
		end
	end

	local function isExcluded(x: number, z: number): boolean
		for _, box in ipairs(exclusions) do
			if x >= box.minX and x <= box.maxX and z >= box.minZ and z <= box.maxZ then
				return true
			end
		end
		return false
	end

	local template = findTemplateForAsset(assetName)
	local placedCoords: { Vector3 } = {}
	local ignoreList: { Instance } = { parent }
	local maxAttempts = count * 14
	local attempts = 0

	while #placedCoords < count and attempts < maxAttempts do
		attempts += 1
		local px = cx + rng:NextNumber(-halfW, halfW)
		local pz = cz + rng:NextNumber(-halfD, halfD)
		if not isExcluded(px, pz) then
			local tooClose = false
			for _, prev in ipairs(placedCoords) do
				local dist = math.sqrt((px - prev.X) ^ 2 + (pz - prev.Z) ^ 2)
				if dist < minSpacing then
					tooClose = true
					break
				end
			end

			if not tooClose then
				local py = cy
				local slopeOk = true
				if snapToGround then
					local hitY, hitNorm = raycastGroundY(px, cy, pz, ignoreList)
					if hitY ~= nil then
						py = hitY
						if hitNorm then
							local slopeDeg = math.deg(math.acos(math.clamp(hitNorm.Y, -1, 1)))
							if slopeDeg > maxSlopeDeg then
								slopeOk = false
							end
						end
					end
				end

				if slopeOk then
					local idx = #placedCoords + 1
					local yaw = if randomYaw then rng:NextNumber(0, 360) else 0
					local scale = rng:NextNumber(minScale, maxScale)
					local cf = CFrame.new(px, py, pz) * CFrame.Angles(0, math.rad(yaw), 0)
					local instName = assetName .. "_" .. zoneId .. "_" .. tostring(idx)

					if template then
						local clone = template:Clone() :: PVInstance
						clone.Name = instName
						stabilizeAndAnchor(clone)
						scalePVInstance(clone, scale)
						alignBottomFlush(clone, cf)
						clone:SetAttribute("EnvelopeAssetName", assetName)
						clone:SetAttribute("EnvelopeInstanceName", instName)
						clone:SetAttribute("EnvelopeInstanceScale", scale)
						clone:SetAttribute("EnvelopeZoneId", zoneId)
						clone:SetAttribute("EnvelopeAutoSwapped", true)
						clone.Parent = parent
					else
						createInstancePlaceholder({
							assetName = assetName,
							instanceName = instName,
							localFilePath = localFilePath,
							role = role,
							sizeStuds = sizeStuds,
							bottomCf = cf,
							scale = scale,
							zoneId = zoneId,
							showLabel = idx == 1,
							parent = parent,
						})
					end
					table.insert(placedCoords, Vector3.new(px, py, pz))
				end
			end
		end
	end

	return {
		scatteredCount = #placedCoords,
		requestedCount = count,
		attempts = attempts,
		usedRealMesh = template ~= nil,
		assetName = assetName,
		zoneId = zoneId,
		parentPath = SnapshotCollector.getInstancePath(parent),
	}
end

function WorldMapCommands.auditMap(payload: { [string]: any }): any
	local worldName = tostring(payload.worldName or "GameWorld")
	local worldFolder = workspace:FindFirstChild(worldName)
	local rooms = if typeof(payload.rooms) == "table" then payload.rooms else {}

	local floatingObjects: { any } = {}
	local noFloorObjects: { any } = {}
	local realMeshCount = 0
	local placeholderCount = 0

	type ZoneCounter = {
		id: string,
		name: string,
		minX: number,
		maxX: number,
		minZ: number,
		maxZ: number,
		areaStuds2: number,
		assetCount: number,
	}
	local zoneCounters: { ZoneCounter } = {}
	for _, r in ipairs(rooms) do
		if typeof(r) == "table" and typeof(r.centerStuds) == "table" and typeof(r.sizeStuds) == "table" then
			local rc = r.centerStuds
			local rs = r.sizeStuds
			local w = tonumber(rs[1]) or 16
			local d = tonumber(rs[2]) or 16
			local rx = tonumber(rc[1]) or 0
			local rz = tonumber(rc[3]) or 0
			table.insert(zoneCounters, {
				id = tostring(r.id or ""),
				name = tostring(r.name or ""),
				minX = rx - w * 0.5,
				maxX = rx + w * 0.5,
				minZ = rz - d * 0.5,
				maxZ = rz + d * 0.5,
				areaStuds2 = w * d,
				assetCount = 0,
			})
		end
	end

	local anchorsFolder = if worldFolder then worldFolder:FindFirstChild("WorldAnchors") else nil

	local function auditObject(obj: PVInstance)
		local isPlaceholder = string.sub(obj.Name, -18) == "_ImportPlaceholder"
			or (obj:IsA("BasePart") and obj:GetAttribute("EnvelopeStagedFile") ~= nil and obj:GetAttribute("EnvelopeAutoSwapped") ~= true)
		if isPlaceholder then
			placeholderCount += 1
		else
			realMeshCount += 1
		end

		local bbCf: CFrame
		local bbSize: Vector3
		if obj:IsA("Model") then
			bbCf, bbSize = obj:GetBoundingBox()
		else
			local bp = obj :: BasePart
			bbCf = bp.CFrame
			bbSize = bp.Size
		end

		local pos = bbCf.Position
		for _, zc in ipairs(zoneCounters) do
			if pos.X >= zc.minX and pos.X <= zc.maxX and pos.Z >= zc.minZ and pos.Z <= zc.maxZ then
				zc.assetCount += 1
			end
		end

		local role = tostring(obj:GetAttribute("EnvelopeRole") or "")
		if role == "environment" or obj.Name == "EnvelopeSpawnLocation" then
			return
		end

		local bottomY = pos.Y - bbSize.Y * 0.5
		local params = RaycastParams.new()
		params.FilterType = Enum.RaycastFilterType.Exclude
		local exclude: { Instance } = { obj }
		if anchorsFolder then
			table.insert(exclude, anchorsFolder)
		end
		params.FilterDescendantsInstances = exclude

		local rayOrigin = Vector3.new(pos.X, bottomY + 0.35, pos.Z)
		local hit = workspace:Raycast(rayOrigin, Vector3.new(0, -120, 0), params)
		if not hit then
			if #noFloorObjects < 25 then
				table.insert(noFloorObjects, {
					name = obj.Name,
					path = SnapshotCollector.getInstancePath(obj),
					position = { math.round(pos.X * 10) / 10, math.round(bottomY * 10) / 10, math.round(pos.Z * 10) / 10 },
				})
			end
		else
			local gap = bottomY - hit.Position.Y
			if gap > 0.75 and #floatingObjects < 25 then
				table.insert(floatingObjects, {
					name = obj.Name,
					path = SnapshotCollector.getInstancePath(obj),
					gapAboveFloorStuds = math.round(gap * 100) / 100,
					belowHit = hit.Instance.Name,
				})
			end
		end
	end

	if worldFolder then
		local function walk(container: Instance)
			for _, child in ipairs(container:GetChildren()) do
				if child.Name == "WorldAnchors" or child.Name == "Vfx" or child.Name == "MapPaths" then
					continue
				end
				if child:IsA("Folder") then
					walk(child)
				elseif child:IsA("Model") or child:IsA("BasePart") then
					auditObject(child :: PVInstance)
				end
			end
		end
		walk(worldFolder)
	end

	-- Verify SpawnLocation has solid ground underneath
	local spawnGroundOk = true
	local spawnInst = (if worldFolder then worldFolder:FindFirstChild("EnvelopeSpawnLocation") else nil)
		or workspace:FindFirstChildOfClass("SpawnLocation")
	if spawnInst and spawnInst:IsA("BasePart") then
		local spParams = RaycastParams.new()
		spParams.FilterType = Enum.RaycastFilterType.Exclude
		spParams.FilterDescendantsInstances = { spawnInst }
		local spHit = workspace:Raycast(spawnInst.Position + Vector3.new(0, 2, 0), Vector3.new(0, -30, 0), spParams)
		spawnGroundOk = spHit ~= nil
	end

	local sparseZones: { any } = {}
	local zoneSummary: { any } = {}
	for _, zc in ipairs(zoneCounters) do
		table.insert(zoneSummary, {
			id = zc.id,
			name = zc.name,
			assetCount = zc.assetCount,
		})
		if zc.areaStuds2 >= 400 and zc.assetCount < 2 then
			table.insert(sparseZones, {
				id = zc.id,
				name = zc.name,
				areaStuds2 = zc.areaStuds2,
				assetCount = zc.assetCount,
			})
		end
	end

	return {
		worldName = worldName,
		worldExists = worldFolder ~= nil,
		realMeshCount = realMeshCount,
		placeholderCount = placeholderCount,
		spawnGroundOk = spawnGroundOk,
		floatingCount = #floatingObjects,
		floatingObjects = floatingObjects,
		noFloorCount = #noFloorObjects,
		noFloorObjects = noFloorObjects,
		sparseZones = sparseZones,
		zoneSummary = zoneSummary,
	}
end

return WorldMapCommands
