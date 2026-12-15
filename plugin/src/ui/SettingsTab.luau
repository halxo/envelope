--!strict

local StudioService = game:GetService("StudioService")

local Config = require(script.Parent.Parent:WaitForChild("Config"))
local Theme = require(script.Parent:WaitForChild("Theme"))

local SettingsTab = {}

export type SettingsTabDeps = {
	parent: Instance,
	pluginRef: Plugin,
	bridge: any,
	onDaemonUrlChanged: (string) -> (),
}

local RUNNER_PROFILES = { "claude-code", "anthropic-api", "antigravity", "external-mcp" }

function SettingsTab.mount(deps: SettingsTabDeps): { frame: Frame, refresh: () -> () }
	local root = Instance.new("Frame")
	root.Size = UDim2.fromScale(1, 1)
	root.BackgroundTransparency = 1
	root.Visible = false
	root.Parent = deps.parent

	local scroll = Theme.makeScrollContainer(root)

	Theme.makeLabel(scroll, "Envelope Settings (Claude / Antigravity / Gemini / Blender)", 13, Theme.TEXT, true).LayoutOrder = 1

	Theme.makeLabel(scroll, "Local Daemon URL", 11, Theme.MUTED, false).LayoutOrder = 2
	local daemonInput = Theme.makeInput(scroll, "http://127.0.0.1:44812", 30, false)
	daemonInput.Text = Config.getDaemonUrl(deps.pluginRef)
	daemonInput.LayoutOrder = 3

	-- Runner profile cycle button
	local currentProfileIdx = 1
	local profileBtn = Theme.makeButton(scroll, "Active Runner Profile: claude-code", Theme.PANEL_ALT, 1)
	Theme.addStroke(profileBtn, Theme.ACCENT)
	profileBtn.LayoutOrder = 4

	local geminiKeyLabel = Theme.makeLabel(scroll, "Gemini Free API Key (leave blank to keep saved / env)", 11, Theme.MUTED, false)
	geminiKeyLabel.LayoutOrder = 5
	local geminiKeyInput = Theme.makeInput(scroll, "AIza...", 30, false)
	geminiKeyInput.LayoutOrder = 6

	Theme.makeLabel(scroll, "Gemini Prompt Refiner Model Slot", 11, Theme.MUTED, false).LayoutOrder = 7
	local refinerModelInput = Theme.makeInput(scroll, "gemini-3.5-flash-lite", 30, false)
	refinerModelInput.Text = "gemini-3.5-flash-lite"
	refinerModelInput.LayoutOrder = 8

	Theme.makeLabel(scroll, "Gemini 3D Visual Critic Model Slot", 11, Theme.MUTED, false).LayoutOrder = 9
	local criticModelInput = Theme.makeInput(scroll, "gemini-2.5-flash", 30, false)
	criticModelInput.Text = "gemini-2.5-flash"
	criticModelInput.LayoutOrder = 10

	Theme.makeLabel(scroll, "Blender MCP Addon Port", 11, Theme.MUTED, false).LayoutOrder = 11
	local blenderPortInput = Theme.makeInput(scroll, "9876", 30, false)
	blenderPortInput.Text = "9876"
	blenderPortInput.LayoutOrder = 12

	local openCloudKeyLabel = Theme.makeLabel(scroll, "Roblox Open Cloud API Key (optional, for auto mesh upload)", 11, Theme.MUTED, false)
	openCloudKeyLabel.LayoutOrder = 13
	local openCloudKeyInput = Theme.makeInput(scroll, "Paste Roblox Open Cloud API key (leave blank to keep saved)...", 30, false)
	openCloudKeyInput.LayoutOrder = 14

	local creatorType = "user"
	local creatorTypeBtn = Theme.makeButton(scroll, "Open Cloud Creator Type: user  (click to toggle user/group)", Theme.PANEL_ALT, 1)
	Theme.addStroke(creatorTypeBtn, Theme.BORDER)
	creatorTypeBtn.LayoutOrder = 15

	Theme.makeLabel(scroll, "Roblox Creator ID (auto-filled from Studio User ID if blank)", 11, Theme.MUTED, false).LayoutOrder = 16
	local creatorIdInput = Theme.makeInput(scroll, "User ID or Group ID", 30, false)
	local okUid, studioUid = pcall(function()
		return StudioService:GetUserId()
	end)
	if okUid and typeof(studioUid) == "number" and studioUid > 0 then
		creatorIdInput.Text = tostring(studioUid)
	end
	creatorIdInput.LayoutOrder = 17

	-- Boolean toggles
	local pauseBeforeExport = false
	local allowLuauExec = false
	local allowPlaytest = false

	local pauseBtn = Theme.makeButton(scroll, "Pause Before Final Roblox Export: OFF", Theme.PANEL_ALT, 1)
	Theme.addStroke(pauseBtn, Theme.BORDER)
	pauseBtn.LayoutOrder = 18

	local luauBtn = Theme.makeButton(scroll, "Opt-In: Allow Luau Execution: OFF", Theme.PANEL_ALT, 1)
	Theme.addStroke(luauBtn, Theme.BORDER)
	luauBtn.LayoutOrder = 19

	local playtestBtn = Theme.makeButton(scroll, "Opt-In: Allow Playtest Verification: OFF", Theme.PANEL_ALT, 1)
	Theme.addStroke(playtestBtn, Theme.BORDER)
	playtestBtn.LayoutOrder = 20

	local saveBtn = Theme.makeButton(scroll, "Save Settings to Envelope Daemon", Theme.SUCCESS, 1)
	saveBtn.LayoutOrder = 21

	local statusLabel = Theme.makeLabel(scroll, "", 11, Theme.MUTED, false)
	statusLabel.LayoutOrder = 22

	local function syncToggleLabels()
		profileBtn.Text = "Active Runner Profile: " .. RUNNER_PROFILES[currentProfileIdx] .. "  (click to cycle)"
		creatorTypeBtn.Text = "Open Cloud Creator Type: " .. creatorType .. "  (click to toggle user/group)"
		pauseBtn.Text = "Pause Before Final Roblox Export: " .. (if pauseBeforeExport then "ON" else "OFF")
		luauBtn.Text = "Opt-In: Allow Luau Execution: " .. (if allowLuauExec then "ON" else "OFF")
		playtestBtn.Text = "Opt-In: Allow Playtest Verification: " .. (if allowPlaytest then "ON" else "OFF")
	end

	profileBtn.MouseButton1Click:Connect(function()
		currentProfileIdx = (currentProfileIdx % #RUNNER_PROFILES) + 1
		syncToggleLabels()
	end)

	creatorTypeBtn.MouseButton1Click:Connect(function()
		creatorType = if creatorType == "user" then "group" else "user"
		syncToggleLabels()
	end)

	pauseBtn.MouseButton1Click:Connect(function()
		pauseBeforeExport = not pauseBeforeExport
		syncToggleLabels()
	end)

	luauBtn.MouseButton1Click:Connect(function()
		allowLuauExec = not allowLuauExec
		syncToggleLabels()
	end)

	playtestBtn.MouseButton1Click:Connect(function()
		allowPlaytest = not allowPlaytest
		syncToggleLabels()
	end)

	local function refresh()
		task.spawn(function()
			local res = deps.bridge:getConfig()
			if not res.ok or typeof(res.data) ~= "table" then
				statusLabel.Text = "Connect Envelope daemon to load remote settings."
				statusLabel.TextColor3 = Theme.WARNING
				return
			end
			local cfg = res.data
			if typeof(cfg.runner) == "table" then
				for i, name in ipairs(RUNNER_PROFILES) do
					if name == cfg.runner.activeProfile then
						currentProfileIdx = i
						break
					end
				end
			end
			if typeof(cfg.gemini) == "table" then
				refinerModelInput.Text = tostring(cfg.gemini.promptRefinerModel or "gemini-3.5-flash-lite")
				criticModelInput.Text = tostring(cfg.gemini.visualCriticModel or "gemini-2.5-flash")
				local gemState = if cfg.gemini.hasApiKey then "[Configured]" else "[Not Set]"
				geminiKeyLabel.Text = "Gemini Free API Key " .. gemState .. " (leave blank to keep)"
			end
			if typeof(cfg.blender) == "table" then
				blenderPortInput.Text = tostring(cfg.blender.port or 9876)
			end
			if typeof(cfg.critique) == "table" then
				pauseBeforeExport = cfg.critique.pauseBeforeExport == true
			end
			if typeof(cfg.roblox) == "table" then
				local ocState = if cfg.roblox.hasOpenCloudApiKey then "[Configured]" else "[Not Set]"
				openCloudKeyLabel.Text = "Roblox Open Cloud API Key " .. ocState .. " (leave blank to keep)"
				if cfg.roblox.creatorType == "group" then
					creatorType = "group"
				else
					creatorType = "user"
				end
				local savedCreatorId = tostring(cfg.roblox.creatorId or "")
				if #savedCreatorId > 0 then
					creatorIdInput.Text = savedCreatorId
				else
					local okId, uid = pcall(function()
						return StudioService:GetUserId()
					end)
					if okId and typeof(uid) == "number" and uid > 0 then
						creatorIdInput.Text = tostring(uid)
					end
				end
				allowLuauExec = cfg.roblox.allowLuauExecution == true
				allowPlaytest = cfg.roblox.allowPlaytestVerification == true
			end
			syncToggleLabels()
			statusLabel.Text = "Synced settings from daemon."
			statusLabel.TextColor3 = Theme.SUCCESS
		end)
	end

	saveBtn.MouseButton1Click:Connect(function()
		Config.setDaemonUrl(deps.pluginRef, daemonInput.Text)
		deps.onDaemonUrlChanged(daemonInput.Text)

		task.spawn(function()
			local patch: any = {
				runner = {
					activeProfile = RUNNER_PROFILES[currentProfileIdx],
				},
				gemini = {
					promptRefinerModel = refinerModelInput.Text,
					visualCriticModel = criticModelInput.Text,
				},
				blender = {
					port = tonumber(blenderPortInput.Text) or 9876,
				},
				critique = {
					pauseBeforeExport = pauseBeforeExport,
				},
				roblox = {
					creatorType = creatorType,
					creatorId = creatorIdInput.Text,
					allowLuauExecution = allowLuauExec,
					allowPlaytestVerification = allowPlaytest,
				},
			}
			if #geminiKeyInput.Text > 0 then
				patch.gemini.apiKey = geminiKeyInput.Text
			end
			if #openCloudKeyInput.Text > 0 then
				patch.roblox.openCloudApiKey = openCloudKeyInput.Text
			end
			local res = deps.bridge:patchConfig(patch)
			if res.ok then
				geminiKeyInput.Text = ""
				openCloudKeyInput.Text = ""
				statusLabel.Text = "Settings saved to envelope.config.json!"
				statusLabel.TextColor3 = Theme.SUCCESS
				refresh()
			else
				statusLabel.Text = "Save failed: " .. tostring(res.error)
				statusLabel.TextColor3 = Theme.DANGER
			end
		end)
	end)

	syncToggleLabels()
	return { frame = root, refresh = refresh }
end

return SettingsTab
