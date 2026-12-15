/**
 * Reusable, zero-dependency typed Luau ModuleScript installed into
 * `ReplicatedStorage.EnvelopeRuntime.ArticulatedPropController`.
 * Drives physically moving 3D Blender sub-meshes (hinges, levers, spinning valves,
 * sliding doors/panels, push buttons, and rotating dial needles) using their exact
 * baked Blender mechanical pivots via TweenService.
 */
export const ARTICULATED_PROP_CONTROLLER_LUAU = `--!strict

local HttpService = game:GetService("HttpService")
local TweenService = game:GetService("TweenService")

export type MotionType = "hinge" | "spin" | "slide" | "press" | "dial_needle"
export type LocalAxis = "X" | "Y" | "Z"

export type SubPartSpec = {
	objectName: string,
	motionType: MotionType,
	axis: LocalAxis,
	minRange: number,
	maxRange: number,
	defaultValue: number?,
	interactionLabel: string?,
}

type BoundPart = {
	spec: SubPartSpec,
	instance: PVInstance,
	restPivot: CFrame,
	currentValue: number,
	activeTween: Tween?,
}

local ArticulatedPropController = {}
ArticulatedPropController.__index = ArticulatedPropController

export type RigController = typeof(setmetatable({} :: {
	model: Instance,
	parts: { [string]: BoundPart },
}, ArticulatedPropController))

local function axisOffsetCFrame(motionType: MotionType, axis: LocalAxis, value: number): CFrame
	if motionType == "slide" or motionType == "press" then
		if axis == "X" then
			return CFrame.new(value, 0, 0)
		elseif axis == "Y" then
			return CFrame.new(0, value, 0)
		else
			return CFrame.new(0, 0, value)
		end
	else
		local rad = math.rad(value)
		if axis == "X" then
			return CFrame.Angles(rad, 0, 0)
		elseif axis == "Y" then
			return CFrame.Angles(0, rad, 0)
		else
			return CFrame.Angles(0, 0, rad)
		end
	end
end

local function readSpecsFromAttribute(model: Instance): { SubPartSpec }
	local raw = model:GetAttribute("EnvelopeArticulationJson")
	if typeof(raw) ~= "string" or #raw == 0 then
		return {}
	end
	local ok, decoded = pcall(function()
		return HttpService:JSONDecode(raw)
	end)
	if ok and typeof(decoded) == "table" then
		return decoded :: { SubPartSpec }
	end
	return {}
end

function ArticulatedPropController.bind(model: Instance, explicitSpecs: { SubPartSpec }?): RigController
	local specs = explicitSpecs or readSpecsFromAttribute(model)
	local parts: { [string]: BoundPart } = {}

	for _, spec in ipairs(specs) do
		local found = model:FindFirstChild(spec.objectName, true)
		if found and found:IsA("PVInstance") then
			parts[spec.objectName] = {
				spec = spec,
				instance = found,
				restPivot = found:GetPivot(),
				currentValue = spec.defaultValue or 0,
				activeTween = nil,
			}
		end
	end

	local self = setmetatable({
		model = model,
		parts = parts,
	}, ArticulatedPropController)

	return self
end

function ArticulatedPropController:listParts(): { string }
	local names = {}
	for name in pairs(self.parts) do
		table.insert(names, name)
	end
	table.sort(names)
	return names
end

function ArticulatedPropController:getPartState(objectName: string): number?
	local bound = self.parts[objectName]
	if not bound then
		return nil
	end
	return bound.currentValue
end

function ArticulatedPropController:setPartState(
	objectName: string,
	value: number,
	duration: number?,
	easingStyle: Enum.EasingStyle?
): boolean
	local bound = self.parts[objectName]
	if not bound then
		return false
	end

	local clamped = if bound.spec.motionType == "spin"
		then value
		else math.clamp(value, bound.spec.minRange, bound.spec.maxRange)
	bound.currentValue = clamped

	local targetCf = bound.restPivot * axisOffsetCFrame(bound.spec.motionType, bound.spec.axis, clamped)
	local dur = duration or 0.25

	if bound.activeTween then
		bound.activeTween:Cancel()
		bound.activeTween = nil
	end

	if dur <= 0.01 then
		bound.instance:PivotTo(targetCf)
		return true
	end

	if bound.instance:IsA("BasePart") then
		local tween = TweenService:Create(
			bound.instance,
			TweenInfo.new(dur, easingStyle or Enum.EasingStyle.Quad, Enum.EasingDirection.Out),
			{ CFrame = targetCf }
		)
		bound.activeTween = tween
		tween:Play()
		return true
	end

	-- Model / PVInstance pivot tween via temporary CFrameValue
	local cfVal = Instance.new("CFrameValue")
	cfVal.Value = bound.instance:GetPivot()
	local conn = cfVal:GetPropertyChangedSignal("Value"):Connect(function()
		bound.instance:PivotTo(cfVal.Value)
	end)
	local tween = TweenService:Create(
		cfVal,
		TweenInfo.new(dur, easingStyle or Enum.EasingStyle.Quad, Enum.EasingDirection.Out),
		{ Value = targetCf }
	)
	bound.activeTween = tween
	tween.Completed:Connect(function()
		conn:Disconnect()
		cfVal:Destroy()
	end)
	tween:Play()
	return true
end

--[[
	Convenience helper for normalized 0..1 inputs (e.g. control rod %, gauge pressure %, door open %)
]]
function ArticulatedPropController:setNormalized(objectName: string, alpha: number, duration: number?): boolean
	local bound = self.parts[objectName]
	if not bound then
		return false
	end
	local t = math.clamp(alpha, 0, 1)
	local val = bound.spec.minRange + (bound.spec.maxRange - bound.spec.minRange) * t
	return self:setPartState(objectName, val, duration)
end

function ArticulatedPropController:resetAll(duration: number?)
	for name, bound in pairs(self.parts) do
		self:setPartState(name, bound.spec.defaultValue or 0, duration or 0.3)
	end
end

return ArticulatedPropController
`;
