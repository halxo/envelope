--!strict

local Config = require(script.Parent.Parent:WaitForChild("Config"))
local SnapshotCollector = require(script.Parent.Parent:WaitForChild("SnapshotCollector"))
local Theme = require(script.Parent:WaitForChild("Theme"))

local PromptTab = {}

export type PromptTabDeps = {
	parent: Instance,
	bridge: any,
	getActiveStyleId: () -> string,
	getRecentLogs: () -> { any },
}

function PromptTab.mount(deps: PromptTabDeps): Frame
	local root = Instance.new("Frame")
	root.Size = UDim2.fromScale(1, 1)
	root.BackgroundTransparency = 1
	root.Parent = deps.parent

	local scroll = Theme.makeScrollContainer(root)

	-- Header + New Chat button row
	local headerRow = Instance.new("Frame")
	headerRow.Size = UDim2.new(1, 0, 0, 28)
	headerRow.BackgroundTransparency = 1
	headerRow.LayoutOrder = 1
	headerRow.Parent = scroll

	local title = Theme.makeLabel(headerRow, "Prompt Gate (Gemini Flash-Lite → Claude / Antigravity)", 13, Theme.TEXT, true)
	title.Size = UDim2.new(0.72, 0, 1, 0)
	title.TextYAlignment = Enum.TextYAlignment.Center

	local newChatBtn = Theme.makeButton(headerRow, "New Chat", Theme.PANEL_ALT, 0.26)
	newChatBtn.Size = UDim2.new(0.26, 0, 1, 0)
	newChatBtn.Position = UDim2.new(0.74, 0, 0, 0)
	Theme.addStroke(newChatBtn, Theme.BORDER)

	-- Raw user prompt input (MultiLine=false so pressing Enter immediately triggers Gemini refinement!)
	local rawInput = Theme.makeInput(
		scroll,
		"Describe what to build and press Enter (sends to Gemini first — never goes straight to Claude)...",
		56,
		false
	)
	rawInput.TextYAlignment = Enum.TextYAlignment.Top
	rawInput.LayoutOrder = 2

	local refineBtn = Theme.makeButton(scroll, "Refine Prompt with Gemini", Theme.ACCENT, 1)
	refineBtn.LayoutOrder = 3

	local statusLabel = Theme.makeLabel(scroll, "Ready. Enter a prompt to refine against live Studio context.", 12, Theme.MUTED, false)
	statusLabel.LayoutOrder = 4

	-- Refined blueprint review card (hidden until refined)
	local reviewCard = Instance.new("Frame")
	reviewCard.Size = UDim2.new(1, 0, 0, 0)
	reviewCard.AutomaticSize = Enum.AutomaticSize.Y
	reviewCard.BackgroundColor3 = Theme.PANEL
	reviewCard.Visible = false
	reviewCard.LayoutOrder = 5
	Theme.addCorner(reviewCard, 8)
	Theme.addStroke(reviewCard, Theme.ACCENT)
	Theme.addPadding(reviewCard, 8)
	reviewCard.Parent = scroll

	local reviewLayout = Instance.new("UIListLayout")
	reviewLayout.Padding = UDim.new(0, 6)
	reviewLayout.SortOrder = Enum.SortOrder.LayoutOrder
	reviewLayout.Parent = reviewCard

	local reviewMeta = Theme.makeLabel(reviewCard, "Refined Blueprint", 12, Theme.SUCCESS, true)
	reviewMeta.LayoutOrder = 1

	local defaultsLabel = Theme.makeLabel(reviewCard, "", 11, Theme.WARNING, false)
	defaultsLabel.LayoutOrder = 2

	local criticalLabel = Theme.makeLabel(reviewCard, "", 11, Theme.TEXT, true)
	criticalLabel.LayoutOrder = 3

	local refinedBox = Theme.makeInput(reviewCard, "Editable refined prompt blueprint...", 180, true)
	refinedBox.LayoutOrder = 4

	local tweakInput = Theme.makeInput(
		reviewCard,
		"Optional steering note for Request New Prompt (e.g. 'make shop smaller, put in ReplicatedStorage')...",
		32,
		false
	)
	tweakInput.LayoutOrder = 5

	-- 3 Mandatory Decision Buttons: Accept | Request New Prompt | Send Original
	local acceptBtn = Theme.makeButton(reviewCard, "✓ Accept Refined Prompt & Send", Theme.SUCCESS, 1)
	acceptBtn.LayoutOrder = 6

	local secondaryRow = Instance.new("Frame")
	secondaryRow.Size = UDim2.new(1, 0, 0, 32)
	secondaryRow.BackgroundTransparency = 1
	secondaryRow.LayoutOrder = 7
	secondaryRow.Parent = reviewCard

	local rerollBtn = Theme.makeButton(secondaryRow, "↻ Request New Prompt", Theme.ACCENT, 0.49)
	rerollBtn.Size = UDim2.new(0.49, 0, 1, 0)

	local sendOrigBtn = Theme.makeButton(secondaryRow, "Send Original Unmodified", Theme.PANEL_ALT, 0.49)
	sendOrigBtn.Size = UDim2.new(0.49, 0, 1, 0)
	sendOrigBtn.Position = UDim2.new(0.51, 0, 0, 0)
	Theme.addStroke(sendOrigBtn, Theme.BORDER)

	-- Runner Dispatch Output Log
	local outputCard = Instance.new("Frame")
	outputCard.Size = UDim2.new(1, 0, 0, 0)
	outputCard.AutomaticSize = Enum.AutomaticSize.Y
	outputCard.BackgroundColor3 = Theme.PANEL
	outputCard.Visible = false
	outputCard.LayoutOrder = 6
	Theme.addCorner(outputCard, 8)
	Theme.addStroke(outputCard, Theme.BORDER)
	Theme.addPadding(outputCard, 8)
	outputCard.Parent = scroll

	local outputLayout = Instance.new("UIListLayout")
	outputLayout.Padding = UDim.new(0, 4)
	outputLayout.Parent = outputCard

	local outputHeader = Theme.makeLabel(outputCard, "Runner Status", 12, Theme.TEXT, true)
	local outputBody = Theme.makeLabel(outputCard, "", 11, Theme.MUTED, false)

	-- State
	local lastRawPrompt = ""
	local currentIteration = 0
	local activeStyleFromRefiner = deps.getActiveStyleId()
	local isBusy = false

	local function runRefine(isReroll: boolean)
		if isBusy then
			return
		end
		local raw = if isReroll then lastRawPrompt else rawInput.Text
		if string.gsub(raw, "%s+", "") == "" then
			statusLabel.Text = "Please enter a prompt first."
			statusLabel.TextColor3 = Theme.WARNING
			return
		end

		isBusy = true
		lastRawPrompt = raw
		currentIteration = if isReroll then (currentIteration + 1) else 1
		statusLabel.Text = "Capturing Smart Studio Snapshot & refining via Gemini..."
		statusLabel.TextColor3 = Theme.ACCENT

		task.spawn(function()
			local okRun, errRun = pcall(function()
				local snapshot = SnapshotCollector.collect(deps.getActiveStyleId(), deps.getRecentLogs())
				local res = deps.bridge:refinePrompt({
					prompt = raw,
					snapshot = snapshot,
					activeStyleId = deps.getActiveStyleId(),
					iteration = currentIteration,
					previousRefinedPrompt = if isReroll then refinedBox.Text else nil,
					tweakNote = if isReroll and #tweakInput.Text > 0 then tweakInput.Text else nil,
				})

				if not res.ok or typeof(res.data) ~= "table" then
					statusLabel.Text = "Gemini refinement error: " .. tostring(res.error or "Unknown error")
					statusLabel.TextColor3 = Theme.DANGER
					reviewCard.Visible = true
					refinedBox.Text = raw
					return
				end

				local d = res.data
				activeStyleFromRefiner = tostring(d.activeStyleId or deps.getActiveStyleId())
				reviewMeta.Text = string.format(
					"Refined Blueprint #%d · Model: %s · Style: %s%s",
					tonumber(d.iteration) or currentIteration,
					tostring(d.modelUsed or "gemini"),
					activeStyleFromRefiner,
					if d.styleOverridden then " (override)" else ""
				)

				local defaults = d.assumedDefaults
				if typeof(defaults) == "table" and #defaults > 0 then
					defaultsLabel.Visible = true
					defaultsLabel.Text = "Assumed Defaults: " .. table.concat(defaults, " | ")
				else
					defaultsLabel.Visible = false
				end

				local crits = d.identifiedCriticalAssets
				if typeof(crits) == "table" and #crits > 0 then
					criticalLabel.Visible = true
					criticalLabel.Text = "Critical 3D Assets (2-3x Blender/Gemini loop): " .. table.concat(crits, ", ")
				else
					criticalLabel.Visible = false
				end

				refinedBox.Text = tostring(d.refinedPrompt or raw)
				tweakInput.Text = ""
				reviewCard.Visible = true
				statusLabel.Text = "Review or edit the blueprint below, then Accept, Request New, or Send Original."
				statusLabel.TextColor3 = Theme.SUCCESS
			end)
			isBusy = false
			if not okRun then
				statusLabel.Text = "Plugin error during refinement: " .. tostring(errRun)
				statusLabel.TextColor3 = Theme.DANGER
				reviewCard.Visible = true
				refinedBox.Text = raw
			end
		end)
	end

	local function dispatch(mode: string, promptToSend: string)
		if isBusy then
			return
		end
		isBusy = true
		outputCard.Visible = true
		outputHeader.Text = "Dispatching to Runner (" .. mode .. ")..."
		outputHeader.TextColor3 = Theme.ACCENT
		outputBody.Text = "Sending prompt to Envelope daemon..."

		task.spawn(function()
			local placeId, placeName = Config.getPlaceKey()
			local res = deps.bridge:dispatchPrompt({
				placeId = placeId,
				placeName = placeName,
				mode = mode,
				promptToSend = promptToSend,
				originalPrompt = lastRawPrompt,
				activeStyleId = activeStyleFromRefiner,
			})
			isBusy = false

			if not res.ok or typeof(res.data) ~= "table" then
				outputHeader.Text = "Dispatch Failed"
				outputHeader.TextColor3 = Theme.DANGER
				outputBody.Text = tostring(res.error)
				return
			end

			local dispatchId = tostring(res.data.id)
			local profile = tostring(res.data.runnerProfile or "runner")
			outputHeader.Text = "Dispatched [" .. profile .. "] — Status: " .. tostring(res.data.status)
			outputBody.Text = if profile == "external-mcp"
				then "Queued for your external Claude / Antigravity session (call get_pending_studio_prompt)."
				else "Running... live progress & 3D critiques will stream to the Critique tab."

			if profile ~= "external-mcp" then
				for _ = 1, 90 do
					task.wait(2)
					local st = deps.bridge:getDispatch(dispatchId)
					if st.ok and typeof(st.data) == "table" then
						local status = tostring(st.data.status)
						outputHeader.Text = "Runner [" .. profile .. "] — " .. string.upper(status)
						if status == "completed" then
							outputHeader.TextColor3 = Theme.SUCCESS
							outputBody.Text = string.sub(tostring(st.data.output or "Done."), 1, 1800)
							break
						elseif status == "failed" then
							outputHeader.TextColor3 = Theme.DANGER
							outputBody.Text = tostring(st.data.error or "Runner failed")
							break
						end
					end
				end
			end
		end)
	end

	refineBtn.MouseButton1Click:Connect(function()
		runRefine(false)
	end)

	rawInput.FocusLost:Connect(function(enterPressed)
		if enterPressed then
			runRefine(false)
		end
	end)

	rerollBtn.MouseButton1Click:Connect(function()
		runRefine(true)
	end)

	acceptBtn.MouseButton1Click:Connect(function()
		dispatch("accepted_refined", refinedBox.Text)
	end)

	sendOrigBtn.MouseButton1Click:Connect(function()
		local orig = if #lastRawPrompt > 0 then lastRawPrompt else rawInput.Text
		dispatch("original_unmodified", orig)
	end)

	newChatBtn.MouseButton1Click:Connect(function()
		task.spawn(function()
			local placeId = Config.getPlaceKey()
			local res = deps.bridge:resetSession(placeId)
			if res.ok then
				statusLabel.Text = "Started a fresh chat session for this Roblox place."
				statusLabel.TextColor3 = Theme.SUCCESS
				reviewCard.Visible = false
				outputCard.Visible = false
				rawInput.Text = ""
			else
				statusLabel.Text = "Failed to reset chat: " .. tostring(res.error)
				statusLabel.TextColor3 = Theme.DANGER
			end
		end)
	end)

	return root
end

return PromptTab
