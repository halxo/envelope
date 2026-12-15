--!strict

local Config = require(script.Parent.Parent:WaitForChild("Config"))
local Theme = require(script.Parent:WaitForChild("Theme"))

local VaultTab = {}

export type VaultTabDeps = {
	parent: Instance,
	bridge: any,
	getActiveStyleId: () -> string,
	setActiveStyleId: (string) -> (),
}

function VaultTab.mount(deps: VaultTabDeps): { frame: Frame, refresh: () -> () }
	local root = Instance.new("Frame")
	root.Size = UDim2.fromScale(1, 1)
	root.BackgroundTransparency = 1
	root.Visible = false
	root.Parent = deps.parent

	local scroll = Theme.makeScrollContainer(root)

	local header = Theme.makeLabel(scroll, "Place-Locked Visual Style Vault", 13, Theme.TEXT, true)
	header.LayoutOrder = 1

	local sub = Theme.makeLabel(
		scroll,
		"Envelope loads ONLY the selected style vault into Gemini & Claude to avoid context flooding and style drift.",
		11,
		Theme.MUTED,
		false
	)
	sub.LayoutOrder = 2

	local applyLightBtn = Theme.makeButton(scroll, "☀ Apply Active Style Lighting Preset to Studio", Theme.ACCENT, 1)
	applyLightBtn.LayoutOrder = 3

	local feedback = Theme.makeLabel(scroll, "", 11, Theme.SUCCESS, false)
	feedback.LayoutOrder = 4

	local stylesList = Instance.new("Frame")
	stylesList.Size = UDim2.new(1, 0, 0, 0)
	stylesList.AutomaticSize = Enum.AutomaticSize.Y
	stylesList.BackgroundTransparency = 1
	stylesList.LayoutOrder = 5
	stylesList.Parent = scroll

	local layout = Instance.new("UIListLayout")
	layout.Padding = UDim.new(0, 8)
	layout.Parent = stylesList

	local function refresh()
		task.spawn(function()
			local res = deps.bridge:listStyles()
			for _, child in ipairs(stylesList:GetChildren()) do
				if child:IsA("GuiObject") then
					child:Destroy()
				end
			end
			if not res.ok or typeof(res.data) ~= "table" then
				feedback.Text = "Could not load style vaults: " .. tostring(res.error)
				feedback.TextColor3 = Theme.WARNING
				return
			end

			local activeId = tostring(res.data.activeStyleId or deps.getActiveStyleId())
			deps.setActiveStyleId(activeId)
			local styles = res.data.styles
			if typeof(styles) ~= "table" then
				return
			end

			for _, style in ipairs(styles) do
				local isSelected = style.id == activeId
				local card = Instance.new("Frame")
				card.Size = UDim2.new(1, 0, 0, 0)
				card.AutomaticSize = Enum.AutomaticSize.Y
				card.BackgroundColor3 = if isSelected then Theme.PANEL_ALT else Theme.PANEL
				Theme.addCorner(card, 8)
				Theme.addStroke(card, if isSelected then Theme.SUCCESS else Theme.BORDER)
				Theme.addPadding(card, 8)
				card.Parent = stylesList

				local cl = Instance.new("UIListLayout")
				cl.Padding = UDim.new(0, 4)
				cl.Parent = card

				Theme.makeLabel(
					card,
					tostring(style.name) .. (if isSelected then "  [ACTIVE]" else ""),
					12,
					if isSelected then Theme.SUCCESS else Theme.TEXT,
					true
				)
				Theme.makeLabel(card, tostring(style.tagline or ""), 11, Theme.MUTED, false)
				Theme.makeLabel(
					card,
					string.format(
						"Poly: %s · Lighting: %s · Refs: %d",
						tostring(style.polyBudgetRange or ""),
						tostring(style.lightingTechnology or "Future"),
						tonumber(style.referenceCount) or 0
					),
					10,
					Theme.MUTED,
					false
				)

				if not isSelected then
					local pickBtn = Theme.makeButton(card, "Lock Style to This Place", Theme.PANEL_ALT, 1)
					Theme.addStroke(pickBtn, Theme.BORDER)
					pickBtn.MouseButton1Click:Connect(function()
						task.spawn(function()
							local placeId = Config.getPlaceKey()
							local setRes = deps.bridge:setActiveStyle(tostring(style.id), placeId)
							if setRes.ok then
								deps.setActiveStyleId(tostring(style.id))
								feedback.Text = "Locked active style to: " .. tostring(style.name)
								feedback.TextColor3 = Theme.SUCCESS
								refresh()
							end
						end)
					end)
				end
			end
		end)
	end

	applyLightBtn.MouseButton1Click:Connect(function()
		task.spawn(function()
			feedback.Text = "Applying lighting preset..."
			feedback.TextColor3 = Theme.ACCENT
			local res = deps.bridge:applyStyleLighting(deps.getActiveStyleId())
			if res.ok then
				feedback.Text = "Applied " .. deps.getActiveStyleId() .. " lighting preset (Ctrl+Z to undo)."
				feedback.TextColor3 = Theme.SUCCESS
			else
				feedback.Text = "Lighting update failed: " .. tostring(res.error)
				feedback.TextColor3 = Theme.DANGER
			end
		end)
	end)

	return { frame = root, refresh = refresh }
end

return VaultTab
