import type { SpatialLayoutGraph } from "../core/types.ts";

/**
 * Milestone 6: Living World Systems Luau Runtime Library.
 * Four --!strict, plug-and-play ModuleScripts installed into `ReplicatedStorage.EnvelopeRuntime.*`:
 *   1. ZoneAtmosphereController — Zone entry banners, lighting mood tweening & ambient zone audio
 *   2. ObjectiveWayfinder       — HUD mission tracker + glowing 3D directional waypoint chevron/beam
 *   3. WorldInteractionKit      — Server-validated doors, elevators, pickups, inventory & Studio-safe DataStore
 *   4. NpcPatrolController      — PathfindingService patrol/chase/LOS + ProximityPrompt dialogue NPCs
 */

export const ZONE_ATMOSPHERE_CONTROLLER_LUAU = `--!strict
-- Envelope Milestone 6 Runtime: ZoneAtmosphereController (Client)
-- Detects multi-zone transitions, animates clean "ENTERING: <ZONE>" HUD banners,
-- smoothly tweens Lighting/Atmosphere moods per zone, and cross-fades zone ambient audio.

local Lighting = game:GetService("Lighting")
local Players = game:GetService("Players")
local RunService = game:GetService("RunService")
local SoundService = game:GetService("SoundService")
local TweenService = game:GetService("TweenService")

export type ZoneAtmosphereSpec = {
	id: string,
	name: string,
	subtitle: string?,
	center: Vector3,
	size: Vector3,
	ambientColor: Color3?,
	fogDensity: number?,
	fogColor: Color3?,
	brightness: number?,
	soundId: string?,
	soundVolume: number?,
}

local ZoneAtmosphereController = {}

local registeredZones: { ZoneAtmosphereSpec } = {}
local currentZoneId: string? = nil
local pollConnection: RBXScriptConnection? = nil
local bannerLabel: TextLabel? = nil
local subtitleLabel: TextLabel? = nil
local bannerFrame: Frame? = nil
local activeAmbientSound: Sound? = nil
local onZoneChangedCb: ((zone: ZoneAtmosphereSpec?, previousId: string?) -> ())? = nil
local accum = 0

local function ensureBannerGui()
	if bannerFrame and bannerFrame.Parent then
		return
	end
	local player = Players.LocalPlayer
	if not player then
		return
	end
	local pg = player:WaitForChild("PlayerGui")
	local gui = pg:FindFirstChild("EnvelopeZoneBannerGui") :: ScreenGui?
	if not gui then
		local sg = Instance.new("ScreenGui")
		sg.Name = "EnvelopeZoneBannerGui"
		sg.ResetOnSpawn = false
		sg.IgnoreGuiInset = true
		sg.DisplayOrder = 18
		sg.Parent = pg
		gui = sg
	end

	local frame = Instance.new("Frame")
	frame.Name = "ZoneBanner"
	frame.AnchorPoint = Vector2.new(0.5, 0)
	frame.Position = UDim2.new(0.5, 0, 0.08, 0)
	frame.Size = UDim2.new(0.36, 0, 0.095, 0)
	frame.BackgroundColor3 = Color3.fromRGB(14, 18, 26)
	frame.BackgroundTransparency = 1
	frame.BorderSizePixel = 0
	frame.Parent = gui

	local corner = Instance.new("UICorner")
	corner.CornerRadius = UDim.new(0, 10)
	corner.Parent = frame

	local stroke = Instance.new("UIStroke")
	stroke.Name = "AccentStroke"
	stroke.Color = Color3.fromRGB(99, 102, 241)
	stroke.Thickness = 1.5
	stroke.Transparency = 1
	stroke.Parent = frame

	local title = Instance.new("TextLabel")
	title.Name = "Title"
	title.BackgroundTransparency = 1
	title.Size = UDim2.new(0.92, 0, 0.56, 0)
	title.Position = UDim2.new(0.04, 0, 0.08, 0)
	title.Font = Enum.Font.GothamBold
	title.TextScaled = true
	title.TextColor3 = Color3.fromRGB(240, 245, 255)
	title.TextTransparency = 1
	title.Text = ""
	title.Parent = frame

	local sub = Instance.new("TextLabel")
	sub.Name = "Subtitle"
	sub.BackgroundTransparency = 1
	sub.Size = UDim2.new(0.92, 0, 0.3, 0)
	sub.Position = UDim2.new(0.04, 0, 0.64, 0)
	sub.Font = Enum.Font.GothamMedium
	sub.TextScaled = true
	sub.TextColor3 = Color3.fromRGB(165, 180, 210)
	sub.TextTransparency = 1
	sub.Text = ""
	sub.Parent = frame

	bannerFrame = frame
	bannerLabel = title
	subtitleLabel = sub
end

local function showZoneBanner(zoneName: string, subtitle: string?)
	ensureBannerGui()
	if not bannerFrame or not bannerLabel or not subtitleLabel then
		return
	end
	local stroke = bannerFrame:FindFirstChild("AccentStroke") :: UIStroke?
	bannerLabel.Text = string.upper(zoneName)
	subtitleLabel.Text = subtitle or "ZONE ENTERED"

	local fadeIn = TweenInfo.new(0.32, Enum.EasingStyle.Quad, Enum.EasingDirection.Out)
	TweenService:Create(bannerFrame, fadeIn, { BackgroundTransparency = 0.22 }):Play()
	TweenService:Create(bannerLabel, fadeIn, { TextTransparency = 0 }):Play()
	TweenService:Create(subtitleLabel, fadeIn, { TextTransparency = 0.1 }):Play()
	if stroke then
		TweenService:Create(stroke, fadeIn, { Transparency = 0.25 }):Play()
	end

	task.delay(2.8, function()
		if not bannerFrame or not bannerLabel or not subtitleLabel then
			return
		end
		if bannerLabel.Text ~= string.upper(zoneName) then
			return
		end
		local fadeOut = TweenInfo.new(0.55, Enum.EasingStyle.Quad, Enum.EasingDirection.In)
		TweenService:Create(bannerFrame, fadeOut, { BackgroundTransparency = 1 }):Play()
		TweenService:Create(bannerLabel, fadeOut, { TextTransparency = 1 }):Play()
		TweenService:Create(subtitleLabel, fadeOut, { TextTransparency = 1 }):Play()
		if stroke then
			TweenService:Create(stroke, fadeOut, { Transparency = 1 }):Play()
		end
	end)
end

local function applyZoneMood(zone: ZoneAtmosphereSpec)
	local ti = TweenInfo.new(1.1, Enum.EasingStyle.Sine, Enum.EasingDirection.Out)
	local lightGoal: { [string]: any } = {}
	if zone.ambientColor then
		lightGoal.Ambient = zone.ambientColor
	end
	if zone.brightness then
		lightGoal.Brightness = zone.brightness
	end
	if next(lightGoal) ~= nil then
		pcall(function()
			TweenService:Create(Lighting, ti, lightGoal):Play()
		end)
	end

	local atm = Lighting:FindFirstChildOfClass("Atmosphere")
	if atm and (zone.fogDensity ~= nil or zone.fogColor ~= nil) then
		local atmGoal: { [string]: any } = {}
		if zone.fogDensity ~= nil then
			atmGoal.Density = zone.fogDensity
		end
		if zone.fogColor ~= nil then
			atmGoal.Color = zone.fogColor
		end
		pcall(function()
			TweenService:Create(atm, ti, atmGoal):Play()
		end)
	end

	if zone.soundId and #zone.soundId > 0 and zone.soundId ~= "rbxassetid://0" then
		if activeAmbientSound and activeAmbientSound.SoundId == zone.soundId then
			return
		end
		if activeAmbientSound then
			local oldSound = activeAmbientSound
			TweenService:Create(oldSound, TweenInfo.new(0.8), { Volume = 0 }):Play()
			task.delay(0.9, function()
				oldSound:Stop()
				oldSound:Destroy()
			end)
		end
		local s = Instance.new("Sound")
		s.Name = "EnvelopeZoneAmbient_" .. zone.id
		s.SoundId = zone.soundId
		s.Looped = true
		s.Volume = 0
		s.Parent = SoundService
		s:Play()
		TweenService:Create(s, TweenInfo.new(1.0), { Volume = zone.soundVolume or 0.25 }):Play()
		activeAmbientSound = s
	end
end

local function containsPoint(zone: ZoneAtmosphereSpec, pos: Vector3): boolean
	local half = zone.size * 0.5
	local inX = math.abs(pos.X - zone.center.X) <= half.X
	local inZ = math.abs(pos.Z - zone.center.Z) <= half.Z
	local inY = pos.Y >= zone.center.Y - 4 and pos.Y <= zone.center.Y + zone.size.Y + 4
	return inX and inZ and inY
end

function ZoneAtmosphereController.registerZones(zones: { ZoneAtmosphereSpec })
	registeredZones = zones
end

function ZoneAtmosphereController.onZoneChanged(cb: (zone: ZoneAtmosphereSpec?, previousId: string?) -> ())
	onZoneChangedCb = cb
end

function ZoneAtmosphereController.getCurrentZoneId(): string?
	return currentZoneId
end

function ZoneAtmosphereController.start()
	if pollConnection then
		return
	end
	pollConnection = RunService.Heartbeat:Connect(function(dt: number)
		accum += dt
		if accum < 0.25 then
			return
		end
		accum = 0

		local player = Players.LocalPlayer
		local char = if player then player.Character else nil
		local hrp = if char then char:FindFirstChild("HumanoidRootPart") :: BasePart? else nil
		if not hrp then
			return
		end

		local matched: ZoneAtmosphereSpec? = nil
		local bestVol = math.huge
		-- Prefer the tightest matching zone (e.g. indoor building inside a larger outdoor courtyard)
		for _, zone in ipairs(registeredZones) do
			if containsPoint(zone, hrp.Position) then
				local vol = zone.size.X * zone.size.Y * zone.size.Z
				if vol < bestVol then
					bestVol = vol
					matched = zone
				end
			end
		end

		local nextId = if matched then matched.id else nil
		if nextId ~= currentZoneId then
			local prevId = currentZoneId
			currentZoneId = nextId
			if matched then
				showZoneBanner(matched.name, matched.subtitle)
				applyZoneMood(matched)
			end
			if onZoneChangedCb then
				task.spawn(onZoneChangedCb, matched, prevId)
			end
		end
	end)
end

function ZoneAtmosphereController.stop()
	if pollConnection then
		pollConnection:Disconnect()
		pollConnection = nil
	end
end

return ZoneAtmosphereController
`;

export const OBJECTIVE_WAYFINDER_LUAU = `--!strict
-- Envelope Milestone 6 Runtime: ObjectiveWayfinder (Client)
-- Keeps players oriented across huge multi-zone maps with a crisp HUD Objective Card
-- plus a 3D glowing waypoint chevron, live stud distance readout, and optional guide beam.

local Players = game:GetService("Players")
local RunService = game:GetService("RunService")

local ObjectiveWayfinder = {}

local hudCard: Frame? = nil
local titleLbl: TextLabel? = nil
local descLbl: TextLabel? = nil
local distLbl: TextLabel? = nil

local markerPart: Part? = nil
local markerDistLabel: TextLabel? = nil
local guideBeam: Beam? = nil
local playerAttach: Attachment? = nil
local targetPosition: Vector3? = nil
local targetInstance: PVInstance? = nil
local updateConn: RBXScriptConnection? = nil

local function resolveTargetPos(): Vector3?
	if targetInstance and targetInstance.Parent then
		if targetInstance:IsA("BasePart") then
			return targetInstance.Position + Vector3.new(0, targetInstance.Size.Y * 0.5 + 2.5, 0)
		elseif targetInstance:IsA("Model") then
			local cf, sz = targetInstance:GetBoundingBox()
			return cf.Position + Vector3.new(0, sz.Y * 0.5 + 2.5, 0)
		end
	end
	return targetPosition
end

local function ensureHud()
	if hudCard and hudCard.Parent then
		return
	end
	local player = Players.LocalPlayer
	if not player then
		return
	end
	local pg = player:WaitForChild("PlayerGui")
	local gui = pg:FindFirstChild("EnvelopeObjectiveGui") :: ScreenGui?
	if not gui then
		local sg = Instance.new("ScreenGui")
		sg.Name = "EnvelopeObjectiveGui"
		sg.ResetOnSpawn = false
		sg.DisplayOrder = 16
		sg.Parent = pg
		gui = sg
	end

	local card = Instance.new("Frame")
	card.Name = "ObjectiveCard"
	card.Position = UDim2.new(0.02, 0, 0.14, 0)
	card.Size = UDim2.new(0.24, 0, 0.11, 0)
	card.BackgroundColor3 = Color3.fromRGB(16, 20, 30)
	card.BackgroundTransparency = 0.18
	card.Visible = false
	card.Parent = gui

	local corner = Instance.new("UICorner")
	corner.CornerRadius = UDim.new(0, 8)
	corner.Parent = card

	local stroke = Instance.new("UIStroke")
	stroke.Name = "CardStroke"
	stroke.Color = Color3.fromRGB(56, 189, 248)
	stroke.Thickness = 1.5
	stroke.Parent = card

	local t = Instance.new("TextLabel")
	t.Name = "Title"
	t.BackgroundTransparency = 1
	t.Position = UDim2.new(0.05, 0, 0.08, 0)
	t.Size = UDim2.new(0.9, 0, 0.34, 0)
	t.Font = Enum.Font.GothamBold
	t.TextXAlignment = Enum.TextXAlignment.Left
	t.TextScaled = true
	t.TextColor3 = Color3.fromRGB(56, 189, 248)
	t.Text = "OBJECTIVE"
	t.Parent = card

	local d = Instance.new("TextLabel")
	d.Name = "Description"
	d.BackgroundTransparency = 1
	d.Position = UDim2.new(0.05, 0, 0.44, 0)
	d.Size = UDim2.new(0.9, 0, 0.3, 0)
	d.Font = Enum.Font.GothamMedium
	d.TextXAlignment = Enum.TextXAlignment.Left
	d.TextScaled = true
	d.TextColor3 = Color3.fromRGB(235, 240, 250)
	d.Text = ""
	d.Parent = card

	local dist = Instance.new("TextLabel")
	dist.Name = "Distance"
	dist.BackgroundTransparency = 1
	dist.Position = UDim2.new(0.05, 0, 0.74, 0)
	dist.Size = UDim2.new(0.9, 0, 0.22, 0)
	dist.Font = Enum.Font.Gotham
	dist.TextXAlignment = Enum.TextXAlignment.Left
	dist.TextScaled = true
	dist.TextColor3 = Color3.fromRGB(150, 165, 195)
	dist.Text = ""
	dist.Parent = card

	hudCard = card
	titleLbl = t
	descLbl = d
	distLbl = dist
end

local function ensureMarker(color: Color3, labelText: string)
	if markerPart then
		markerPart:Destroy()
		markerPart = nil
	end
	if guideBeam then
		guideBeam:Destroy()
		guideBeam = nil
	end
	if playerAttach then
		playerAttach:Destroy()
		playerAttach = nil
	end

	local mp = Instance.new("Part")
	mp.Name = "EnvelopeObjectiveWaypoint"
	mp.Anchored = true
	mp.CanCollide = false
	mp.CanQuery = false
	mp.CanTouch = false
	mp.Transparency = 1
	mp.Size = Vector3.new(1, 1, 1)
	mp.Parent = workspace

	local targetAtt = Instance.new("Attachment")
	targetAtt.Name = "TargetAttach"
	targetAtt.Parent = mp

	local bb = Instance.new("BillboardGui")
	bb.Size = UDim2.fromOffset(140, 44)
	bb.AlwaysOnTop = true
	bb.MaxDistance = 500
	bb.Parent = mp

	local badge = Instance.new("TextLabel")
	badge.Size = UDim2.fromScale(1, 1)
	badge.BackgroundColor3 = Color3.fromRGB(14, 18, 26)
	badge.BackgroundTransparency = 0.25
	badge.TextColor3 = color
	badge.Font = Enum.Font.GothamBold
	badge.TextScaled = true
	badge.Text = "◆ " .. labelText
	badge.Parent = bb

	local corner = Instance.new("UICorner")
	corner.CornerRadius = UDim.new(0, 6)
	corner.Parent = badge

	markerPart = mp
	markerDistLabel = badge

	local beam = Instance.new("Beam")
	beam.Color = ColorSequence.new(color)
	beam.Transparency = NumberSequence.new({
		NumberSequenceKeypoint.new(0, 0.45),
		NumberSequenceKeypoint.new(0.85, 0.55),
		NumberSequenceKeypoint.new(1, 0.2),
	})
	beam.Width0 = 0.25
	beam.Width1 = 0.4
	beam.FaceCamera = true
	beam.Attachment1 = targetAtt
	beam.Parent = mp
	guideBeam = beam
end

function ObjectiveWayfinder.setObjective(
	title: string,
	description: string,
	target: Vector3 | PVInstance | nil,
	accentColor: Color3?
)
	ensureHud()
	local color = accentColor or Color3.fromRGB(56, 189, 248)
	if hudCard and titleLbl and descLbl then
		hudCard.Visible = true
		titleLbl.Text = string.upper(title)
		titleLbl.TextColor3 = color
		descLbl.Text = description
		local st = hudCard:FindFirstChild("CardStroke") :: UIStroke?
		if st then
			st.Color = color
		end
	end

	if typeof(target) == "Vector3" then
		targetPosition = target
		targetInstance = nil
	elseif typeof(target) == "Instance" and target:IsA("PVInstance") then
		targetInstance = target
		targetPosition = nil
	else
		targetPosition = nil
		targetInstance = nil
	end

	if targetPosition or targetInstance then
		ensureMarker(color, title)
	elseif markerPart then
		markerPart:Destroy()
		markerPart = nil
	end

	if not updateConn then
		updateConn = RunService.RenderStepped:Connect(function()
			local pos = resolveTargetPos()
			if not pos or not markerPart then
				return
			end
			markerPart.Position = pos
			local player = Players.LocalPlayer
			local char = if player then player.Character else nil
			local hrp = if char then char:FindFirstChild("HumanoidRootPart") :: BasePart? else nil
			if hrp then
				local studs = math.round((pos - hrp.Position).Magnitude)
				if distLbl then
					distLbl.Text = tostring(studs) .. " studs away"
				end
				if markerDistLabel then
					markerDistLabel.Text = "◆ " .. tostring(studs) .. "m"
				end
				if guideBeam then
					if not playerAttach or playerAttach.Parent ~= hrp then
						if playerAttach then
							playerAttach:Destroy()
						end
						local pa = Instance.new("Attachment")
						pa.Name = "EnvelopeWayfinderOrigin"
						pa.Parent = hrp
						playerAttach = pa
					end
					guideBeam.Attachment0 = playerAttach
					guideBeam.Enabled = studs > 8
				end
			end
		end)
	end
end

function ObjectiveWayfinder.clearObjective()
	if hudCard then
		hudCard.Visible = false
	end
	if markerPart then
		markerPart:Destroy()
		markerPart = nil
	end
	if playerAttach then
		playerAttach:Destroy()
		playerAttach = nil
	end
	targetPosition = nil
	targetInstance = nil
	if updateConn then
		updateConn:Disconnect()
		updateConn = nil
	end
end

return ObjectiveWayfinder
`;

export const WORLD_INTERACTION_KIT_LUAU = `--!strict
-- Envelope Milestone 6 Runtime: WorldInteractionKit (Server)
-- Server-authoritative doors (hinged/sliding/keycard), elevators, pickups, per-player inventory,
-- and Studio-safe DataStore wrapper that never errors when Studio API Services are disabled.

local DataStoreService = game:GetService("DataStoreService")
local HttpService = game:GetService("HttpService")
local Players = game:GetService("Players")
local TweenService = game:GetService("TweenService")

local WorldInteractionKit = {}

local inventories: { [number]: { [string]: number } } = {}

local function syncInventoryAttribute(player: Player)
	local inv = inventories[player.UserId] or {}
	pcall(function()
		player:SetAttribute("EnvelopeInventoryJson", HttpService:JSONEncode(inv))
	end)
end

Players.PlayerRemoving:Connect(function(player: Player)
	inventories[player.UserId] = nil
end)

function WorldInteractionKit.giveItem(player: Player, itemId: string, amount: number?)
	local count = math.max(1, math.round(amount or 1))
	local inv = inventories[player.UserId]
	if not inv then
		inv = {}
		inventories[player.UserId] = inv
	end
	inv[itemId] = (inv[itemId] or 0) + count
	syncInventoryAttribute(player)
end

function WorldInteractionKit.hasItem(player: Player, itemId: string, minAmount: number?): boolean
	local inv = inventories[player.UserId]
	if not inv then
		return false
	end
	return (inv[itemId] or 0) >= (minAmount or 1)
end

function WorldInteractionKit.consumeItem(player: Player, itemId: string, amount: number?): boolean
	local needed = math.max(1, math.round(amount or 1))
	if not WorldInteractionKit.hasItem(player, itemId, needed) then
		return false
	end
	local inv = inventories[player.UserId]
	local remaining = (inv[itemId] or 0) - needed
	inv[itemId] = if remaining > 0 then remaining else nil
	syncInventoryAttribute(player)
	return true
end

function WorldInteractionKit.getInventory(player: Player): { [string]: number }
	return table.clone(inventories[player.UserId] or {})
end

export type DoorConfig = {
	mode: ("slide" | "hinge")?,
	slideOffset: Vector3?,
	hingeAngleDeg: number?,
	requiredItem: string?,
	autoCloseSeconds: number?,
	duration: number?,
	label: string?,
}

function WorldInteractionKit.bindDoor(doorTarget: PVInstance, cfg: DoorConfig?)
	local config = cfg or {} :: DoorConfig
	local hostPart: BasePart? = if doorTarget:IsA("BasePart")
		then doorTarget
		elseif doorTarget:IsA("Model") then (doorTarget.PrimaryPart or doorTarget:FindFirstChildWhichIsA("BasePart", true))
		else nil
	if not hostPart then
		warn("[WorldInteractionKit] bindDoor requires a BasePart or Model with a BasePart")
		return
	end

	local closedCf = doorTarget:GetPivot()
	local mode = config.mode or "slide"
	local openCf = if mode == "hinge"
		then closedCf * CFrame.Angles(0, math.rad(config.hingeAngleDeg or 90), 0)
		else closedCf * CFrame.new(config.slideOffset or Vector3.new(0, 9, 0))
	local duration = config.duration or 0.65

	local isOpen = false
	local moving = false

	local prompt = hostPart:FindFirstChildOfClass("ProximityPrompt") or Instance.new("ProximityPrompt")
	prompt.ActionText = config.label or "Open Door"
	prompt.ObjectText = if config.requiredItem then ("Requires " .. config.requiredItem) else doorTarget.Name
	prompt.HoldDuration = 0
	prompt.MaxActivationDistance = 10
	prompt.Parent = hostPart

	local function animatePivot(fromCf: CFrame, toCf: CFrame)
		moving = true
		local cfVal = Instance.new("CFrameValue")
		cfVal.Value = fromCf
		local conn = cfVal.Changed:Connect(function(v: CFrame)
			if doorTarget.Parent then
				doorTarget:PivotTo(v)
			end
		end)
		local tw = TweenService:Create(cfVal, TweenInfo.new(duration, Enum.EasingStyle.Quad, Enum.EasingDirection.Out), { Value = toCf })
		tw:Play()
		tw.Completed:Wait()
		conn:Disconnect()
		cfVal:Destroy()
		moving = false
	end

	prompt.Triggered:Connect(function(player: Player)
		if moving then
			return
		end
		if config.requiredItem and not isOpen and not WorldInteractionKit.hasItem(player, config.requiredItem) then
			prompt.ActionText = "Locked (" .. config.requiredItem .. ")"
			task.delay(1.2, function()
				if prompt.Parent then
					prompt.ActionText = config.label or "Open Door"
				end
			end)
			return
		end
		isOpen = not isOpen
		prompt.ActionText = if isOpen then "Close" else (config.label or "Open Door")
		animatePivot(doorTarget:GetPivot(), if isOpen then openCf else closedCf)
		if isOpen and config.autoCloseSeconds and config.autoCloseSeconds > 0 then
			task.delay(config.autoCloseSeconds, function()
				if isOpen and not moving and doorTarget.Parent then
					isOpen = false
					prompt.ActionText = config.label or "Open Door"
					animatePivot(doorTarget:GetPivot(), closedCf)
				end
			end)
		end
	end)
end

function WorldInteractionKit.bindPickup(
	itemTarget: PVInstance,
	itemId: string,
	displayName: string?,
	respawnSeconds: number?
)
	local hostPart: BasePart? = if itemTarget:IsA("BasePart")
		then itemTarget
		elseif itemTarget:IsA("Model") then (itemTarget.PrimaryPart or itemTarget:FindFirstChildWhichIsA("BasePart", true))
		else nil
	if not hostPart then
		return
	end

	local prompt = hostPart:FindFirstChildOfClass("ProximityPrompt") or Instance.new("ProximityPrompt")
	prompt.ActionText = "Pick Up"
	prompt.ObjectText = displayName or itemId
	prompt.MaxActivationDistance = 9
	prompt.Parent = hostPart

	local collected = false
	local function setVisible(vis: boolean)
		prompt.Enabled = vis
		if itemTarget:IsA("BasePart") then
			itemTarget.Transparency = if vis then 0 else 1
			itemTarget.CanCollide = vis
		else
			for _, d in ipairs(itemTarget:GetDescendants()) do
				if d:IsA("BasePart") then
					d.Transparency = if vis then 0 else 1
					d.CanCollide = vis
				end
			end
		end
	end

	prompt.Triggered:Connect(function(player: Player)
		if collected then
			return
		end
		collected = true
		WorldInteractionKit.giveItem(player, itemId, 1)
		setVisible(false)
		if respawnSeconds and respawnSeconds > 0 then
			task.delay(respawnSeconds, function()
				if itemTarget.Parent then
					collected = false
					setVisible(true)
				end
			end)
		end
	end)
end

function WorldInteractionKit.bindElevator(platform: PVInstance, stops: { Vector3 }, speedStudsPerSec: number?)
	if #stops < 2 then
		return
	end
	local hostPart: BasePart? = if platform:IsA("BasePart")
		then platform
		elseif platform:IsA("Model") then (platform.PrimaryPart or platform:FindFirstChildWhichIsA("BasePart", true))
		else nil
	if not hostPart then
		return
	end

	local speed = math.max(2, speedStudsPerSec or 10)
	local currentIdx = 1
	local moving = false

	local prompt = hostPart:FindFirstChildOfClass("ProximityPrompt") or Instance.new("ProximityPrompt")
	prompt.ActionText = "Ride Lift"
	prompt.ObjectText = "Floor " .. tostring(currentIdx) .. "/" .. tostring(#stops)
	prompt.MaxActivationDistance = 10
	prompt.Parent = hostPart

	prompt.Triggered:Connect(function()
		if moving then
			return
		end
		moving = true
		local nextIdx = (currentIdx % #stops) + 1
		local startCf = platform:GetPivot()
		local targetPos = stops[nextIdx]
		local endCf = CFrame.new(targetPos) * (startCf - startCf.Position)
		local dist = (endCf.Position - startCf.Position).Magnitude
		local dur = math.max(0.4, dist / speed)

		local cfVal = Instance.new("CFrameValue")
		cfVal.Value = startCf
		local conn = cfVal.Changed:Connect(function(v: CFrame)
			if platform.Parent then
				platform:PivotTo(v)
			end
		end)
		local tw = TweenService:Create(cfVal, TweenInfo.new(dur, Enum.EasingStyle.Sine, Enum.EasingDirection.InOut), { Value = endCf })
		tw:Play()
		tw.Completed:Wait()
		conn:Disconnect()
		cfVal:Destroy()

		currentIdx = nextIdx
		prompt.ObjectText = "Floor " .. tostring(currentIdx) .. "/" .. tostring(#stops)
		moving = false
	end)
end

-- Studio-safe DataStore wrapper: falls back cleanly to in-memory storage when Studio API Services are off
export type SafeStore = {
	load: (key: string) -> { [string]: any },
	save: (key: string, data: { [string]: any }) -> boolean,
}

function WorldInteractionKit.createSafeStore(storeName: string, defaultData: { [string]: any }): SafeStore
	local memoryFallback: { [string]: { [string]: any } } = {}
	local okDs, ds = pcall(function()
		return DataStoreService:GetDataStore(storeName)
	end)

	return {
		load = function(key: string): { [string]: any }
			if okDs and ds then
				local okGet, saved = pcall(function()
					return ds:GetAsync(key)
				end)
				if okGet and typeof(saved) == "table" then
					return saved
				end
			end
			return table.clone(memoryFallback[key] or defaultData)
		end,
		save = function(key: string, data: { [string]: any }): boolean
			memoryFallback[key] = table.clone(data)
			if okDs and ds then
				local okSet = pcall(function()
					ds:SetAsync(key, data)
				end)
				return okSet
			end
			return true
		end,
	}
end

return WorldInteractionKit
`;

export const NPC_PATROL_CONTROLLER_LUAU = `--!strict
-- Envelope Milestone 6 Runtime: NpcPatrolController (Server)
-- Drives NPCs & enemies across multi-zone maps using PathfindingService patrol/chase/LOS
-- (works on BOTH Humanoid rigs AND custom Blender Model rigs!) plus ProximityPrompt dialogue.

local PathfindingService = game:GetService("PathfindingService")
local Players = game:GetService("Players")

local NpcPatrolController = {}

export type PatrolConfig = {
	waypoints: { Vector3 },
	walkSpeed: number?,
	pauseSeconds: number?,
	aggroRange: number?,
	attackRange: number?,
	onReachTargetPlayer: ((player: Player, npc: Model) -> ())?,
}

local function findNearestVisiblePlayer(origin: Vector3, maxRange: number, ignoreModel: Model): (Player?, BasePart?)
	local closestPlayer: Player? = nil
	local closestHrp: BasePart? = nil
	local bestDist = maxRange

	local params = RaycastParams.new()
	params.FilterType = Enum.RaycastFilterType.Exclude
	params.FilterDescendantsInstances = { ignoreModel }

	for _, player in ipairs(Players:GetPlayers()) do
		local char = player.Character
		local hrp = if char then char:FindFirstChild("HumanoidRootPart") :: BasePart? else nil
		local hum = if char then char:FindFirstChildOfClass("Humanoid") else nil
		if hrp and hum and hum.Health > 0 then
			local delta = hrp.Position - origin
			local dist = delta.Magnitude
			if dist < bestDist then
				local hit = workspace:Raycast(origin + Vector3.new(0, 2, 0), delta, params)
				if not hit or hit.Instance:IsDescendantOf(char :: Instance) then
					bestDist = dist
					closestPlayer = player
					closestHrp = hrp
				end
			end
		end
	end

	return closestPlayer, closestHrp
end

local function moveModelStep(npc: Model, targetPos: Vector3, speed: number, dt: number): boolean
	local curCf = npc:GetPivot()
	local flatTarget = Vector3.new(targetPos.X, curCf.Position.Y, targetPos.Z)
	local delta = flatTarget - curCf.Position
	local dist = delta.Magnitude
	if dist <= 1.2 then
		return true
	end
	local step = math.min(dist, speed * dt)
	local nextPos = curCf.Position + delta.Unit * step
	npc:PivotTo(CFrame.lookAt(nextPos, flatTarget))
	return false
end

function NpcPatrolController.startPatrol(npc: Model, cfg: PatrolConfig): () -> ()
	local waypoints = cfg.waypoints
	if #waypoints == 0 then
		return function() end
	end

	local speed = cfg.walkSpeed or 10
	local pauseSec = cfg.pauseSeconds or 1.2
	local aggroRange = cfg.aggroRange or 0
	local attackRange = cfg.attackRange or 5
	local humanoid = npc:FindFirstChildOfClass("Humanoid")
	if humanoid then
		humanoid.WalkSpeed = speed
	end

	local running = true
	task.spawn(function()
		local wpIdx = 1
		while running and npc.Parent do
			local origin = npc:GetPivot().Position
			local chasedPlayer: Player? = nil
			local chasedHrp: BasePart? = nil
			if aggroRange > 0 then
				chasedPlayer, chasedHrp = findNearestVisiblePlayer(origin, aggroRange, npc)
			end

			local goalPos = if chasedHrp then chasedHrp.Position else waypoints[wpIdx]

			if chasedPlayer and chasedHrp and (chasedHrp.Position - origin).Magnitude <= attackRange then
				if cfg.onReachTargetPlayer then
					cfg.onReachTargetPlayer(chasedPlayer, npc)
				end
				task.wait(0.8)
				continue
			end

			local path = PathfindingService:CreatePath({ AgentRadius = 2.2, AgentHeight = 5.5, AgentCanJump = true })
			local okPath = pcall(function()
				path:ComputeAsync(origin, goalPos)
			end)

			local steps: { Vector3 } = {}
			if okPath and path.Status == Enum.PathStatus.Success then
				for _, pwp in ipairs(path:GetWaypoints()) do
					table.insert(steps, pwp.Position)
				end
			else
				table.insert(steps, goalPos)
			end

			for _, stepPos in ipairs(steps) do
				if not running or not npc.Parent then
					break
				end
				if humanoid then
					humanoid:MoveTo(stepPos)
					humanoid.MoveToFinished:Wait()
				else
					local elapsed = 0
					while running and npc.Parent and elapsed < 4 do
						local dt = task.wait(0.05)
						elapsed += dt
						if moveModelStep(npc, stepPos, speed, dt) then
							break
						end
					end
				end
				-- Re-check aggro frequently while patrolling
				if aggroRange > 0 and not chasedPlayer then
					local spotted = findNearestVisiblePlayer(npc:GetPivot().Position, aggroRange, npc)
					if spotted then
						break
					end
				end
			end

			if not chasedPlayer then
				wpIdx = (wpIdx % #waypoints) + 1
				task.wait(pauseSec)
			else
				task.wait(0.2)
			end
		end
	end)

	return function()
		running = false
	end
end

function NpcPatrolController.bindDialogue(
	npc: PVInstance,
	speakerName: string,
	lines: { string },
	onTalked: ((player: Player, lineIndex: number) -> ())?
)
	if #lines == 0 then
		return
	end
	local hostPart: BasePart? = if npc:IsA("BasePart")
		then npc
		elseif npc:IsA("Model") then (npc.PrimaryPart or npc:FindFirstChildWhichIsA("BasePart", true))
		else nil
	if not hostPart then
		return
	end

	local prompt = hostPart:FindFirstChildOfClass("ProximityPrompt") or Instance.new("ProximityPrompt")
	prompt.ActionText = "Talk"
	prompt.ObjectText = speakerName
	prompt.MaxActivationDistance = 10
	prompt.Parent = hostPart

	local bb = Instance.new("BillboardGui")
	bb.Name = "DialogueBubble"
	bb.Size = UDim2.fromOffset(240, 56)
	bb.StudsOffset = Vector3.new(0, 4.5, 0)
	bb.AlwaysOnTop = false
	bb.MaxDistance = 40
	bb.Enabled = false
	bb.Parent = hostPart

	local lbl = Instance.new("TextLabel")
	lbl.Size = UDim2.fromScale(1, 1)
	lbl.BackgroundColor3 = Color3.fromRGB(16, 20, 30)
	lbl.BackgroundTransparency = 0.15
	lbl.TextColor3 = Color3.fromRGB(238, 242, 250)
	lbl.Font = Enum.Font.GothamMedium
	lbl.TextWrapped = true
	lbl.TextScaled = true
	lbl.Parent = bb

	local corner = Instance.new("UICorner")
	corner.CornerRadius = UDim.new(0, 8)
	corner.Parent = lbl

	local playerCursor: { [number]: number } = {}

	prompt.Triggered:Connect(function(player: Player)
		local idx = ((playerCursor[player.UserId] or 0) % #lines) + 1
		playerCursor[player.UserId] = idx
		lbl.Text = speakerName .. ": " .. lines[idx]
		bb.Enabled = true
		if onTalked then
			onTalked(player, idx)
		end
		local snapshotIdx = idx
		task.delay(4.0, function()
			if bb.Parent and playerCursor[player.UserId] == snapshotIdx then
				bb.Enabled = false
			end
		end)
	end)
end

return NpcPatrolController
`;

export type WorldSystemModuleName =
  | "ZoneAtmosphereController"
  | "ObjectiveWayfinder"
  | "WorldInteractionKit"
  | "NpcPatrolController";

export const WORLD_SYSTEMS_MODULES: Record<WorldSystemModuleName, string> = {
  ZoneAtmosphereController: ZONE_ATMOSPHERE_CONTROLLER_LUAU,
  ObjectiveWayfinder: OBJECTIVE_WAYFINDER_LUAU,
  WorldInteractionKit: WORLD_INTERACTION_KIT_LUAU,
  NpcPatrolController: NPC_PATROL_CONTROLLER_LUAU,
};

export const WORLD_SYSTEMS_MODULE_NAMES = Object.keys(
  WORLD_SYSTEMS_MODULES,
) as WorldSystemModuleName[];

/**
 * Generates a typed --!strict `WorldZonesConfig` ModuleScript directly from `SpatialLayoutGraph`
 * so `ZoneAtmosphereController`, `ObjectiveWayfinder`, and NPC patrols automatically share exact
 * zone bounds, spawn points, connections, and anchor coordinates with zero manual copying!
 */
export function buildWorldZonesConfigLuau(layout: SpatialLayoutGraph): string {
  const esc = (s: string) => JSON.stringify(s);
  const vec3 = (v: [number, number, number]) => `Vector3.new(${v[0]}, ${v[1]}, ${v[2]})`;

  const zonesLines = layout.rooms.map((r) => {
    const [w, d, h] = r.sizeStuds;
    return [
      "\t{",
      `\t\tid = ${esc(r.id)},`,
      `\t\tname = ${esc(r.name)},`,
      `\t\tzoneType = ${esc(r.zoneType ?? (layout.settingType === "outdoor" ? "outdoor_zone" : "indoor_room"))},`,
      `\t\tcenter = ${vec3(r.centerStuds)},`,
      `\t\tsize = Vector3.new(${w}, ${h}, ${d}),`,
      "\t},",
    ].join("\n");
  });

  const anchorLines = layout.anchors.map(
    (a) =>
      `\t[${esc(a.id)}] = { roomId = ${esc(a.roomId)}, surface = ${esc(a.surface)}, position = ${vec3(a.positionStuds)} },`,
  );

  return [
    "--!strict",
    "-- Auto-generated by Envelope from declare_world_layout",
    "local WorldZonesConfig = {}",
    "",
    `WorldZonesConfig.WorldName = ${esc(layout.worldName)}`,
    `WorldZonesConfig.SettingType = ${esc(layout.settingType)}`,
    `WorldZonesConfig.SpawnPosition = ${vec3(layout.spawnPoint.positionStuds)}`,
    `WorldZonesConfig.SpawnLookAt = ${vec3(layout.spawnPoint.lookAtStuds)}`,
    "",
    "WorldZonesConfig.Zones = {",
    ...zonesLines,
    "}",
    "",
    "WorldZonesConfig.Anchors = {",
    ...anchorLines,
    "}",
    "",
    "return WorldZonesConfig",
    "",
  ].join("\n");
}
