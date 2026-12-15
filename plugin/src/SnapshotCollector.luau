--!strict

local Lighting = game:GetService("Lighting")
local Selection = game:GetService("Selection")

local Config = require(script.Parent:WaitForChild("Config"))

local SnapshotCollector = {}

local SERVICE_ROOTS = {
	"Workspace",
	"ReplicatedStorage",
	"ServerScriptService",
	"StarterGui",
	"StarterPlayer",
	"Lighting",
}

local function round2(n: number): number
	return math.round(n * 100) / 100
end

local function serializeValue(val: any): any
	local t = typeof(val)
	if t == "Vector3" then
		return { round2(val.X), round2(val.Y), round2(val.Z) }
	elseif t == "Color3" then
		return {
			math.round(val.R * 255),
			math.round(val.G * 255),
			math.round(val.B * 255),
		}
	elseif t == "CFrame" then
		local pos = val.Position
		local rx, ry, rz = val:ToEulerAnglesXYZ()
		return {
			position = { round2(pos.X), round2(pos.Y), round2(pos.Z) },
			rotationDeg = {
				round2(math.deg(rx)),
				round2(math.deg(ry)),
				round2(math.deg(rz)),
			},
		}
	elseif t == "UDim2" then
		return { val.X.Scale, val.X.Offset, val.Y.Scale, val.Y.Offset }
	elseif t == "EnumItem" then
		return tostring(val)
	elseif t == "string" or t == "number" or t == "boolean" then
		return val
	end
	return tostring(val)
end

function SnapshotCollector.getInstancePath(inst: Instance): string
	local parts = {}
	local cur: Instance? = inst
	while cur and cur ~= game do
		table.insert(parts, 1, cur.Name)
		cur = cur.Parent
	end
	return table.concat(parts, ".")
end

local function inspectSelectedInstance(inst: Instance): { [string]: any }
	local props: { [string]: any } = {}
	if inst:IsA("BasePart") then
		props.Position = serializeValue(inst.Position)
		props.Size = serializeValue(inst.Size)
		props.CFrame = serializeValue(inst.CFrame)
		props.Color = serializeValue(inst.Color)
		props.Material = tostring(inst.Material)
		props.Anchored = inst.Anchored
		props.CanCollide = inst.CanCollide
		props.Transparency = round2(inst.Transparency)
	elseif inst:IsA("Model") then
		local cf, size = inst:GetBoundingBox()
		props.Pivot = serializeValue(inst:GetPivot())
		props.BoundingBoxCenter = serializeValue(cf.Position)
		props.BoundingBoxSize = serializeValue(size)
	elseif inst:IsA("GuiObject") then
		props.Position = serializeValue(inst.Position)
		props.Size = serializeValue(inst.Size)
		props.Visible = inst.Visible
	end

	local attrs = inst:GetAttributes()
	if next(attrs) ~= nil then
		local serializedAttrs: { [string]: any } = {}
		for k, v in pairs(attrs) do
			serializedAttrs[k] = serializeValue(v)
		end
		props.Attributes = serializedAttrs
	end

	local entry: { [string]: any } = {
		name = inst.Name,
		className = inst.ClassName,
		path = SnapshotCollector.getInstancePath(inst),
		properties = props,
	}

	if inst:IsA("LuaSourceContainer") then
		local ok, src = pcall(function()
			return (inst :: any).Source
		end)
		if ok and typeof(src) == "string" then
			entry.source = string.sub(src, 1, 6000)
		end
	end

	return entry
end

local function buildBoundedTree(inst: Instance, depth: number, maxDepth: number, maxChildren: number): { [string]: any }
	local children = inst:GetChildren()
	local node: { [string]: any } = {
		name = inst.Name,
		className = inst.ClassName,
		path = SnapshotCollector.getInstancePath(inst),
		childCount = #children,
	}

	if depth >= maxDepth or #children == 0 then
		if #children > 0 then
			node.truncated = true
		end
		return node
	end

	local outChildren = {}
	local limit = math.min(#children, maxChildren)
	for i = 1, limit do
		local child = children[i]
		-- Skip noisy camera/terrain details inside Workspace summary
		if not (inst == workspace and child:IsA("Camera")) then
			table.insert(outChildren, buildBoundedTree(child, depth + 1, maxDepth, maxChildren))
		end
	end
	if #children > maxChildren then
		node.truncated = true
	end
	node.children = outChildren
	return node
end

local function collectScriptIndex(selectedSet: { [Instance]: boolean }): { any }
	local scripts = {}
	local roots = {
		game:GetService("ReplicatedStorage"),
		game:GetService("ServerScriptService"),
		game:GetService("StarterGui"),
		game:GetService("StarterPlayer"),
		workspace,
	}

	for _, root in ipairs(roots) do
		for _, desc in ipairs(root:GetDescendants()) do
			if #scripts >= 80 then
				break
			end
			if desc:IsA("Script") or desc:IsA("LocalScript") or desc:IsA("ModuleScript") then
				local ok, src = pcall(function()
					return (desc :: any).Source
				end)
				local sourceText = if ok and typeof(src) == "string" then src else ""
				local _, newlines = string.gsub(sourceText, "\n", "")
				local firstLine = string.match(sourceText, "^([^\r\n]+)") or ""
				local item: { [string]: any } = {
					name = desc.Name,
					className = desc.ClassName,
					path = SnapshotCollector.getInstancePath(desc),
					lineCount = newlines + 1,
					summary = string.sub(firstLine, 1, 120),
				}
				if selectedSet[desc] then
					item.source = string.sub(sourceText, 1, 6000)
				end
				table.insert(scripts, item)
			end
		end
	end

	return scripts
end

local function safeGet(inst: Instance, prop: string): any
	local ok, val = pcall(function()
		return (inst :: any)[prop]
	end)
	if ok then
		return val
	end
	return nil
end

local function collectLightingState(): { [string]: any }
	local out: { [string]: any } = {}
	local tech = safeGet(Lighting, "Technology")
	if tech ~= nil then
		out.Technology = tostring(tech)
	end
	local brightness = safeGet(Lighting, "Brightness")
	if typeof(brightness) == "number" then
		out.Brightness = round2(brightness)
	end
	local clockTime = safeGet(Lighting, "ClockTime")
	if typeof(clockTime) == "number" then
		out.ClockTime = round2(clockTime)
	end
	local shadows = safeGet(Lighting, "GlobalShadows")
	if typeof(shadows) == "boolean" then
		out.GlobalShadows = shadows
	end
	local ambient = safeGet(Lighting, "Ambient")
	if ambient ~= nil then
		out.Ambient = serializeValue(ambient)
	end
	local outdoorAmbient = safeGet(Lighting, "OutdoorAmbient")
	if outdoorAmbient ~= nil then
		out.OutdoorAmbient = serializeValue(outdoorAmbient)
	end

	local atm = Lighting:FindFirstChildOfClass("Atmosphere")
	if atm then
		out.Atmosphere = {
			Density = round2(atm.Density),
			Haze = round2(atm.Haze),
			Color = serializeValue(atm.Color),
		}
	end
	return out
end

function SnapshotCollector.collect(activeStyleId: string, recentLogs: { any }): { [string]: any }
	local placeId, placeName = Config.getPlaceKey()
	local selected = Selection:Get()
	local selectedSet: { [Instance]: boolean } = {}
	local selectionOut = {}

	for i = 1, math.min(#selected, 20) do
		local inst = selected[i]
		selectedSet[inst] = true
		table.insert(selectionOut, inspectSelectedInstance(inst))
	end

	local tree = {}
	for _, serviceName in ipairs(SERVICE_ROOTS) do
		local ok, svc = pcall(function()
			return game:GetService(serviceName)
		end)
		if ok and svc then
			table.insert(tree, buildBoundedTree(svc, 0, 3, 30))
		end
	end

	return {
		placeId = placeId,
		placeName = placeName,
		capturedAt = os.date("!%Y-%m-%dT%H:%M:%SZ"),
		activeStyleId = activeStyleId,
		selection = selectionOut,
		dataModelTree = tree,
		scripts = collectScriptIndex(selectedSet),
		lighting = collectLightingState(),
		recentOutputLogs = recentLogs,
	}
end

return SnapshotCollector
