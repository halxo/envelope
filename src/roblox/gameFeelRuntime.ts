export type VfxPresetName =
  | "sparks"
  | "steam_vent"
  | "smoke_plume"
  | "energy_glow"
  | "fire_burst"
  | "warning_strobe"
  | "dust_motes";

export const VFX_PRESET_NAMES: VfxPresetName[] = [
  "sparks",
  "steam_vent",
  "smoke_plume",
  "energy_glow",
  "fire_burst",
  "warning_strobe",
  "dust_motes",
];

export type GameFeelModuleName =
  | "JuiceController"
  | "VfxEmitterLib"
  | "AudioController"
  | "RoundLoopManager";

export const GAME_FEEL_MODULE_NAMES: GameFeelModuleName[] = [
  "JuiceController",
  "VfxEmitterLib",
  "AudioController",
  "RoundLoopManager",
];

/**
 * Client-side trauma-based camera shake, FOV punch, screen flash/vignette,
 * and world alarm/strobe flicker helpers.
 */
export const JUICE_CONTROLLER_LUAU = `--!strict

local Players = game:GetService("Players")
local RunService = game:GetService("RunService")
local TweenService = game:GetService("TweenService")

local JuiceController = {}

local trauma = 0
local shakeTime = 0
local baseFov = 70
local shakeBound = false
local flashFrame: Frame? = nil

local function ensureFlashFrame(): Frame?
	if flashFrame and flashFrame.Parent then
		return flashFrame
	end
	local player = Players.LocalPlayer
	if not player then
		return nil
	end
	local playerGui = player:WaitForChild("PlayerGui")
	local gui = playerGui:FindFirstChild("EnvelopeJuiceGui") :: ScreenGui?
	if not gui then
		local created = Instance.new("ScreenGui")
		created.Name = "EnvelopeJuiceGui"
		created.ResetOnSpawn = false
		created.IgnoreGuiInset = true
		created.DisplayOrder = 100
		created.Parent = playerGui
		gui = created
	end
	local frame = Instance.new("Frame")
	frame.Name = "ScreenFlash"
	frame.Size = UDim2.fromScale(1, 1)
	frame.BackgroundColor3 = Color3.fromRGB(255, 45, 45)
	frame.BackgroundTransparency = 1
	frame.BorderSizePixel = 0
	frame.ZIndex = 10
	frame.Parent = gui
	flashFrame = frame
	return frame
end

local function ensureShakeLoop()
	if shakeBound then
		return
	end
	shakeBound = true
	local cam = workspace.CurrentCamera
	if cam then
		baseFov = cam.FieldOfView
	end

	RunService:BindToRenderStep("EnvelopeJuiceCameraShake", Enum.RenderPriority.Camera.Value + 1, function(dt: number)
		if trauma <= 0.001 then
			trauma = 0
			return
		end
		local camera = workspace.CurrentCamera
		if not camera then
			return
		end
		shakeTime += dt * 18
		local intensity = trauma * trauma
		local maxOffset = 0.65 * intensity
		local maxRollRad = math.rad(3.2 * intensity)

		local ox = (math.noise(shakeTime, 1.3, 0) * 2) * maxOffset
		local oy = (math.noise(shakeTime, 7.9, 0) * 2) * maxOffset
		local rotZ = (math.noise(shakeTime, 15.1, 0) * 2) * maxRollRad

		camera.CFrame = camera.CFrame * CFrame.new(ox, oy, 0) * CFrame.Angles(0, 0, rotZ)
		trauma = math.max(0, trauma - dt * 1.15)
	end)
end

--[[
	Adds trauma in [0..1]. Camera shake scales quadratically (trauma^2) so
	small taps feel subtle (0.2) and critical explosions/meltdowns feel intense (0.85).
]]
function JuiceController.addTrauma(amount: number)
	ensureShakeLoop()
	trauma = math.clamp(trauma + amount, 0, 1)
end

function JuiceController.punchFov(deltaFov: number, duration: number?)
	local camera = workspace.CurrentCamera
	if not camera then
		return
	end
	local dur = duration or 0.25
	local targetFov = math.clamp(baseFov + deltaFov, 45, 105)
	camera.FieldOfView = targetFov
	TweenService:Create(
		camera,
		TweenInfo.new(dur, Enum.EasingStyle.Quad, Enum.EasingDirection.Out),
		{ FieldOfView = baseFov }
	):Play()
end

function JuiceController.flashScreen(color: Color3?, peakAlpha: number?, duration: number?)
	local frame = ensureFlashFrame()
	if not frame then
		return
	end
	frame.BackgroundColor3 = color or Color3.fromRGB(255, 50, 50)
	local startTransparency = math.clamp(1 - (peakAlpha or 0.35), 0.05, 0.98)
	frame.BackgroundTransparency = startTransparency
	TweenService:Create(
		frame,
		TweenInfo.new(duration or 0.45, Enum.EasingStyle.Quad, Enum.EasingDirection.Out),
		{ BackgroundTransparency = 1 }
	):Play()
end

export type StrobeHandle = {
	stop: () -> (),
}

function JuiceController.startStrobe(light: Light, color: Color3?, hz: number?): StrobeHandle
	local active = true
	local origColor = light.Color
	local origEnabled = light.Enabled
	local origBrightness = light.Brightness
	local strobeColor = color or Color3.fromRGB(255, 40, 35)
	local rate = math.max(0.5, hz or 2.2)

	task.spawn(function()
		local t = 0
		while active and light.Parent do
			local dt = task.wait(0.05)
			t += dt * rate * math.pi * 2
			local wave = 0.5 + 0.5 * math.sin(t)
			light.Enabled = true
			light.Color = strobeColor
			light.Brightness = origBrightness * (0.25 + 1.35 * wave)
		end
	end)

	return {
		stop = function()
			active = false
			if light.Parent then
				light.Color = origColor
				light.Enabled = origEnabled
				light.Brightness = origBrightness
			end
		end,
	}
end

return JuiceController
`;

/**
 * Reusable zero-dependency VFX emitter library for Roblox Studio (Server or Client).
 * Provides 7 built-in particle & lighting presets with clean lifecycle handles.
 */
export const VFX_EMITTER_LIB_LUAU = `--!strict

export type VfxPresetName =
	"sparks"
	| "steam_vent"
	| "smoke_plume"
	| "energy_glow"
	| "fire_burst"
	| "warning_strobe"
	| "dust_motes"

export type VfxOptions = {
	color: Color3?,
	scale: number?,
	enabled: boolean?,
	offset: Vector3?,
}

export type VfxHandle = {
	attachment: Attachment,
	emitter: ParticleEmitter?,
	light: PointLight?,
	setEnabled: (self: VfxHandle, enabled: boolean) -> (),
	burst: (self: VfxHandle, count: number?) -> (),
	destroy: (self: VfxHandle) -> (),
}

local VfxEmitterLib = {}

local function resolveHostPart(target: Instance): BasePart?
	if target:IsA("BasePart") then
		return target
	elseif target:IsA("Model") then
		return target.PrimaryPart or target:FindFirstChildWhichIsA("BasePart", true)
	end
	return target:FindFirstChildWhichIsA("BasePart", true)
end

function VfxEmitterLib.attach(target: Instance, preset: VfxPresetName, options: VfxOptions?): VfxHandle
	local opts = options or {} :: VfxOptions
	local host = resolveHostPart(target)
	if not host then
		error("[VfxEmitterLib] Target has no BasePart to attach VFX: " .. target:GetFullName())
	end

	local scale = math.max(0.2, opts.scale or 1)
	local startEnabled = if opts.enabled ~= nil then opts.enabled else true

	local att = Instance.new("Attachment")
	att.Name = "EnvelopeVfx_" .. preset
	if opts.offset then
		att.Position = opts.offset
	end
	att.Parent = host

	local emitter: ParticleEmitter? = nil
	local light: PointLight? = nil

	if preset == "sparks" then
		local pe = Instance.new("ParticleEmitter")
		pe.Name = "SparksEmitter"
		pe.Color = ColorSequence.new(opts.color or Color3.fromRGB(255, 196, 82), Color3.fromRGB(255, 88, 24))
		pe.Size = NumberSequence.new({ NumberSequenceKeypoint.new(0, 0.14 * scale), NumberSequenceKeypoint.new(1, 0) })
		pe.Lifetime = NumberRange.new(0.25, 0.65)
		pe.Rate = 28
		pe.Speed = NumberRange.new(8 * scale, 18 * scale)
		pe.SpreadAngle = Vector2.new(55, 55)
		pe.Acceleration = Vector3.new(0, -28, 0)
		pe.LightEmission = 1
		pe.Enabled = startEnabled
		pe.Parent = att
		emitter = pe

		local pl = Instance.new("PointLight")
		pl.Color = opts.color or Color3.fromRGB(255, 175, 70)
		pl.Brightness = 1.6
		pl.Range = 9 * scale
		pl.Enabled = startEnabled
		pl.Parent = att
		light = pl

	elseif preset == "steam_vent" then
		local pe = Instance.new("ParticleEmitter")
		pe.Name = "SteamEmitter"
		pe.Color = ColorSequence.new(opts.color or Color3.fromRGB(228, 234, 240))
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
		emitter = pe

	elseif preset == "smoke_plume" then
		local pe = Instance.new("ParticleEmitter")
		pe.Name = "SmokeEmitter"
		pe.Color = ColorSequence.new(opts.color or Color3.fromRGB(54, 58, 64), Color3.fromRGB(28, 30, 34))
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
		pe.RotSpeed = NumberRange.new(-35, 35)
		pe.Enabled = startEnabled
		pe.Parent = att
		emitter = pe

	elseif preset == "energy_glow" then
		local c = opts.color or Color3.fromRGB(56, 214, 255)
		local pe = Instance.new("ParticleEmitter")
		pe.Name = "EnergyGlowEmitter"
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
		emitter = pe

		local pl = Instance.new("PointLight")
		pl.Color = c
		pl.Brightness = 2.6
		pl.Range = 18 * scale
		pl.Shadows = true
		pl.Enabled = startEnabled
		pl.Parent = att
		light = pl

	elseif preset == "fire_burst" then
		local pe = Instance.new("ParticleEmitter")
		pe.Name = "FireEmitter"
		pe.Color = ColorSequence.new({
			ColorSequenceKeypoint.new(0, Color3.fromRGB(255, 240, 140)),
			ColorSequenceKeypoint.new(0.45, opts.color or Color3.fromRGB(255, 115, 24)),
			ColorSequenceKeypoint.new(1, Color3.fromRGB(90, 20, 10)),
		})
		pe.Size = NumberSequence.new({ NumberSequenceKeypoint.new(0, 0.7 * scale), NumberSequenceKeypoint.new(1, 0.15 * scale) })
		pe.Transparency = NumberSequence.new({ NumberSequenceKeypoint.new(0, 0.15), NumberSequenceKeypoint.new(1, 1) })
		pe.Lifetime = NumberRange.new(0.45, 0.9)
		pe.Rate = 32
		pe.Speed = NumberRange.new(4 * scale, 9 * scale)
		pe.SpreadAngle = Vector2.new(22, 22)
		pe.LightEmission = 1
		pe.Enabled = startEnabled
		pe.Parent = att
		emitter = pe

		local pl = Instance.new("PointLight")
		pl.Color = Color3.fromRGB(255, 130, 42)
		pl.Brightness = 2.4
		pl.Range = 16 * scale
		pl.Enabled = startEnabled
		pl.Parent = att
		light = pl

	elseif preset == "warning_strobe" then
		local pl = Instance.new("PointLight")
		pl.Name = "WarningStrobeLight"
		pl.Color = opts.color or Color3.fromRGB(255, 36, 30)
		pl.Brightness = 3.2
		pl.Range = 22 * scale
		pl.Shadows = true
		pl.Enabled = startEnabled
		pl.Parent = att
		light = pl

	elseif preset == "dust_motes" then
		local pe = Instance.new("ParticleEmitter")
		pe.Name = "DustMotesEmitter"
		pe.Color = ColorSequence.new(opts.color or Color3.fromRGB(230, 232, 224))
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
		emitter = pe
	end

	local handle: VfxHandle = {
		attachment = att,
		emitter = emitter,
		light = light,
		setEnabled = function(self: VfxHandle, enabled: boolean)
			if self.emitter then
				self.emitter.Enabled = enabled
			end
			if self.light then
				self.light.Enabled = enabled
			end
		end,
		burst = function(self: VfxHandle, count: number?)
			if self.emitter then
				self.emitter:Emit(count or 24)
			end
		end,
		destroy = function(self: VfxHandle)
			if self.attachment.Parent then
				self.attachment:Destroy()
			end
		end,
	}

	return handle
end

return VfxEmitterLib
`;

/**
 * Spatial & UI Sound controller with pitch variance, smooth ambient crossfades,
 * and zero-crash asset safety guards.
 */
export const AUDIO_CONTROLLER_LUAU = `--!strict

local SoundService = game:GetService("SoundService")
local TweenService = game:GetService("TweenService")

export type PlayOptions = {
	volume: number?,
	pitch: number?,
	pitchVariance: number?,
	rollOffMin: number?,
	rollOffMax: number?,
}

local AudioController = {}
local activeLoops: { [string]: Sound } = {}

local function normalizeSoundId(soundId: string | number): string
	if typeof(soundId) == "number" then
		return "rbxassetid://" .. tostring(soundId)
	end
	if string.find(soundId, "^rbxassetid://") then
		return soundId
	end
	return "rbxassetid://" .. soundId
end

local function computePitch(basePitch: number?, variance: number?): number
	local p = basePitch or 1
	local v = variance or 0
	if v > 0 then
		p += (math.random() * 2 - 1) * v
	end
	return math.clamp(p, 0.25, 3.0)
end

function AudioController.playAt(parent: Instance, soundId: string | number, options: PlayOptions?): Sound?
	local opts = options or {} :: PlayOptions
	local ok, sound = pcall(function()
		local s = Instance.new("Sound")
		s.SoundId = normalizeSoundId(soundId)
		s.Volume = opts.volume or 0.7
		s.PlaybackSpeed = computePitch(opts.pitch, opts.pitchVariance or 0.06)
		s.RollOffMode = Enum.RollOffMode.InverseTapered
		s.RollOffMinDistance = opts.rollOffMin or 8
		s.RollOffMaxDistance = opts.rollOffMax or 65
		s.Parent = parent
		s.Ended:Connect(function()
			if s.Parent then
				s:Destroy()
			end
		end)
		s:Play()
		task.delay(15, function()
			if s.Parent and not s.IsPlaying then
				s:Destroy()
			end
		end)
		return s
	end)
	return if ok then sound else nil
end

function AudioController.playUi(soundId: string | number, options: PlayOptions?): Sound?
	return AudioController.playAt(SoundService, soundId, options)
end

function AudioController.playLoop(
	parent: Instance,
	key: string,
	soundId: string | number,
	targetVolume: number?,
	fadeSeconds: number?
): Sound?
	local existing = activeLoops[key]
	if existing and existing.Parent then
		TweenService:Create(
			existing,
			TweenInfo.new(fadeSeconds or 0.8),
			{ Volume = targetVolume or 0.45 }
		):Play()
		return existing
	end

	local ok, sound = pcall(function()
		local s = Instance.new("Sound")
		s.Name = "EnvelopeLoop_" .. key
		s.SoundId = normalizeSoundId(soundId)
		s.Looped = true
		s.Volume = 0
		s.RollOffMode = Enum.RollOffMode.InverseTapered
		s.RollOffMinDistance = 12
		s.RollOffMaxDistance = 85
		s.Parent = parent
		s:Play()
		TweenService:Create(
			s,
			TweenInfo.new(fadeSeconds or 0.8),
			{ Volume = targetVolume or 0.45 }
		):Play()
		activeLoops[key] = s
		return s
	end)
	return if ok then sound else nil
end

function AudioController.stopLoop(key: string, fadeSeconds: number?)
	local sound = activeLoops[key]
	if not sound then
		return
	end
	activeLoops[key] = nil
	if not sound.Parent then
		return
	end
	local dur = fadeSeconds or 0.6
	local tween = TweenService:Create(sound, TweenInfo.new(dur), { Volume = 0 })
	tween.Completed:Connect(function()
		if sound.Parent then
			sound:Stop()
			sound:Destroy()
		end
	end)
	tween:Play()
end

return AudioController
`;

/**
 * Server-authoritative Round & Objective Loop Manager with leaderstats scoring,
 * replicated phase attributes, timers, win/fail outcomes, and clean auto-resets.
 */
export const ROUND_LOOP_MANAGER_LUAU = `--!strict

local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")

export type RoundPhase = "Lobby" | "Countdown" | "Active" | "Ended"

export type RoundConfig = {
	lobbyDuration: number?,
	countdownDuration: number?,
	roundDuration: number?,
	intermissionDuration: number?,
	defaultObjective: string?,
	leaderstats: { string }?,
	onRoundStart: ((roundNumber: number) -> ())?,
	onTick: ((elapsed: number, remaining: number) -> ())?,
	onRoundEnd: ((outcome: string, reason: string) -> ())?,
	onReset: (() -> ())?,
}

local RoundLoopManager = {}
RoundLoopManager.__index = RoundLoopManager

export type LoopInstance = typeof(setmetatable({} :: {
	config: RoundConfig,
	runtimeFolder: Folder,
	stateEvent: RemoteEvent,
	phase: RoundPhase,
	roundNumber: number,
	timeRemaining: number,
	objectiveText: string,
	outcome: string,
	endedEarly: boolean,
	running: boolean,
}, RoundLoopManager))

local function ensureRuntimeFolder(): (Folder, RemoteEvent)
	local folder = ReplicatedStorage:FindFirstChild("EnvelopeRuntime") :: Folder?
	if not folder then
		local f = Instance.new("Folder")
		f.Name = "EnvelopeRuntime"
		f.Parent = ReplicatedStorage
		folder = f
	end
	local ev = folder:FindFirstChild("RoundStateChanged") :: RemoteEvent?
	if not ev then
		local created = Instance.new("RemoteEvent")
		created.Name = "RoundStateChanged"
		created.Parent = folder
		ev = created
	end
	return folder :: Folder, ev :: RemoteEvent
end

function RoundLoopManager.new(config: RoundConfig): LoopInstance
	local folder, ev = ensureRuntimeFolder()
	local self = setmetatable({
		config = config,
		runtimeFolder = folder,
		stateEvent = ev,
		phase = "Lobby" :: RoundPhase,
		roundNumber = 0,
		timeRemaining = 0,
		objectiveText = config.defaultObjective or "Prepare for the next shift.",
		outcome = "",
		endedEarly = false,
		running = false,
	}, RoundLoopManager)

	if config.leaderstats and #config.leaderstats > 0 then
		self:initLeaderstats(config.leaderstats)
	end

	return self
end

function RoundLoopManager:initLeaderstats(statNames: { string })
	local function setupPlayer(player: Player)
		local ls = player:FindFirstChild("leaderstats") :: Folder?
		if not ls then
			local created = Instance.new("Folder")
			created.Name = "leaderstats"
			created.Parent = player
			ls = created
		end
		for _, statName in ipairs(statNames) do
			if not (ls :: Folder):FindFirstChild(statName) then
				local val = Instance.new("IntValue")
				val.Name = statName
				val.Value = 0
				val.Parent = ls
			end
		end
	end

	for _, player in ipairs(Players:GetPlayers()) do
		setupPlayer(player)
	end
	Players.PlayerAdded:Connect(setupPlayer)
end

function RoundLoopManager:addScore(player: Player, statName: string, delta: number)
	local ls = player:FindFirstChild("leaderstats")
	if not ls then
		return
	end
	local stat = ls:FindFirstChild(statName)
	if stat and stat:IsA("IntValue") then
		stat.Value += math.round(delta)
	end
end

function RoundLoopManager:broadcastState()
	self.runtimeFolder:SetAttribute("Phase", self.phase)
	self.runtimeFolder:SetAttribute("RoundNumber", self.roundNumber)
	self.runtimeFolder:SetAttribute("TimeRemaining", math.max(0, math.ceil(self.timeRemaining)))
	self.runtimeFolder:SetAttribute("ObjectiveText", self.objectiveText)
	self.runtimeFolder:SetAttribute("Outcome", self.outcome)

	self.stateEvent:FireAllClients({
		Phase = self.phase,
		RoundNumber = self.roundNumber,
		TimeRemaining = math.max(0, math.ceil(self.timeRemaining)),
		ObjectiveText = self.objectiveText,
		Outcome = self.outcome,
	})
end

function RoundLoopManager:setObjective(text: string)
	self.objectiveText = text
	self:broadcastState()
end

function RoundLoopManager:endRound(outcome: string, reason: string?)
	if self.phase ~= "Active" then
		return
	end
	self.outcome = outcome .. (if reason and #reason > 0 then (": " .. reason) else "")
	self.endedEarly = true
end

function RoundLoopManager:start()
	if self.running then
		return
	end
	self.running = true

	task.spawn(function()
		while self.running do
			-- 1. Lobby
			self.phase = "Lobby"
			self.outcome = ""
			self.endedEarly = false
			self.timeRemaining = self.config.lobbyDuration or 6
			self.objectiveText = self.config.defaultObjective or "Get ready..."
			self:broadcastState()
			while self.running and self.timeRemaining > 0 do
				task.wait(1)
				self.timeRemaining -= 1
				self:broadcastState()
			end

			-- 2. Countdown
			self.phase = "Countdown"
			self.timeRemaining = self.config.countdownDuration or 3
			self:broadcastState()
			while self.running and self.timeRemaining > 0 do
				task.wait(1)
				self.timeRemaining -= 1
				self:broadcastState()
			end

			-- 3. Active Round
			self.roundNumber += 1
			self.phase = "Active"
			self.endedEarly = false
			local roundDur = self.config.roundDuration or 180
			self.timeRemaining = roundDur
			self:broadcastState()
			if self.config.onRoundStart then
				pcall(self.config.onRoundStart, self.roundNumber)
			end

			local elapsed = 0
			while self.running and not self.endedEarly and self.timeRemaining > 0 do
				task.wait(1)
				elapsed += 1
				self.timeRemaining -= 1
				if self.config.onTick then
					pcall(self.config.onTick, elapsed, self.timeRemaining)
				end
				self:broadcastState()
			end

			-- 4. Ended / Summary & Reset
			self.phase = "Ended"
			if self.outcome == "" then
				self.outcome = "Victory: Shift Completed!"
			end
			self:broadcastState()
			if self.config.onRoundEnd then
				pcall(self.config.onRoundEnd, self.outcome, "")
			end

			self.timeRemaining = self.config.intermissionDuration or 8
			while self.running and self.timeRemaining > 0 do
				task.wait(1)
				self.timeRemaining -= 1
				self:broadcastState()
			end

			if self.config.onReset then
				pcall(self.config.onReset)
			end
		end
	end)
end

function RoundLoopManager:stop()
	self.running = false
end

return RoundLoopManager
`;

export const GAME_FEEL_MODULES: Record<GameFeelModuleName, string> = {
  JuiceController: JUICE_CONTROLLER_LUAU,
  VfxEmitterLib: VFX_EMITTER_LIB_LUAU,
  AudioController: AUDIO_CONTROLLER_LUAU,
  RoundLoopManager: ROUND_LOOP_MANAGER_LUAU,
};
