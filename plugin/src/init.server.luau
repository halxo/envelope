--!strict

local LogService = game:GetService("LogService")

local Config = require(script:WaitForChild("Config"))
local HttpBridge = require(script:WaitForChild("HttpBridge"))
local SnapshotCollector = require(script:WaitForChild("SnapshotCollector"))
local StudioCommands = require(script:WaitForChild("StudioCommands"))

local uiFolder = script:WaitForChild("ui")
local Theme = require(uiFolder:WaitForChild("Theme"))
local PromptTab = require(uiFolder:WaitForChild("PromptTab"))
local CritiqueTab = require(uiFolder:WaitForChild("CritiqueTab"))
local VaultTab = require(uiFolder:WaitForChild("VaultTab"))
local SettingsTab = require(uiFolder:WaitForChild("SettingsTab"))

-- Toolbar & DockWidgetPluginGui
local toolbar = plugin:CreateToolbar("Envelope AI")
local toggleButton = toolbar:CreateButton(
	"Envelope",
	"Open Envelope MCP, Gemini Prompt Refiner & Blender 3D Critique Studio",
	"rbxassetid://4458901886"
)

local widgetInfo = DockWidgetPluginGuiInfo.new(
	Enum.InitialDockState.Right,
	true,
	false,
	410,
	640,
	320,
	400
)

local widget = plugin:CreateDockWidgetPluginGui("EnvelopeAI_MainWidget", widgetInfo)
widget.Title = "Envelope — Roblox AI Studio"

toggleButton.Click:Connect(function()
	widget.Enabled = not widget.Enabled
end)

-- Shared plugin runtime state
local daemonUrl = Config.getDaemonUrl(plugin)
local bridge = HttpBridge.new(daemonUrl)
local activeStyleId = "medium-realism"
local webViewerUrl = daemonUrl .. "/ui"
local recentLogs: { any } = {}
local pendingLogsToFlush: { any } = {}
local isUnloading = false

local logConn = LogService.MessageOut:Connect(function(message: string, messageType: Enum.MessageType)
	local kind = "Output"
	if messageType == Enum.MessageType.MessageWarning then
		kind = "Warning"
	elseif messageType == Enum.MessageType.MessageError then
		kind = "Error"
	elseif messageType == Enum.MessageType.MessageInfo then
		kind = "Info"
	end
	local entry = {
		timestamp = os.time() * 1000,
		message = string.sub(message, 1, 1000),
		messageType = kind,
	}
	table.insert(recentLogs, entry)
	table.insert(pendingLogsToFlush, entry)
	if #recentLogs > 150 then
		table.remove(recentLogs, 1)
	end
end)

-- Root GUI container
local bg = Instance.new("Frame")
bg.Size = UDim2.fromScale(1, 1)
bg.BackgroundColor3 = Theme.BG
bg.BorderSizePixel = 0
bg.Parent = widget

-- Status Bar
local statusBar = Instance.new("Frame")
statusBar.Size = UDim2.new(1, 0, 0, 28)
statusBar.BackgroundColor3 = Theme.PANEL
statusBar.BorderSizePixel = 0
statusBar.Parent = bg

local connLabel = Theme.makeLabel(statusBar, "● Connecting to Envelope daemon...", 11, Theme.WARNING, true)
connLabel.Size = UDim2.new(1, -16, 1, 0)
connLabel.Position = UDim2.fromOffset(8, 0)
connLabel.TextYAlignment = Enum.TextYAlignment.Center

-- Tab Bar
local tabBar = Instance.new("Frame")
tabBar.Size = UDim2.new(1, 0, 0, 34)
tabBar.Position = UDim2.fromOffset(0, 28)
tabBar.BackgroundColor3 = Theme.PANEL
tabBar.BorderSizePixel = 0
tabBar.Parent = bg

local tabLayout = Instance.new("UIListLayout")
tabLayout.FillDirection = Enum.FillDirection.Horizontal
tabLayout.Padding = UDim.new(0, 4)
tabLayout.Parent = tabBar
Theme.addPadding(tabBar, 4)

local contentHost = Instance.new("Frame")
contentHost.Size = UDim2.new(1, 0, 1, -62)
contentHost.Position = UDim2.fromOffset(0, 62)
contentHost.BackgroundTransparency = 1
contentHost.Parent = bg

-- Mount 4 tabs
local promptFrame = PromptTab.mount({
	parent = contentHost,
	bridge = bridge,
	getActiveStyleId = function()
		return activeStyleId
	end,
	getRecentLogs = function()
		return recentLogs
	end,
})

local critiqueTab = CritiqueTab.mount({
	parent = contentHost,
	bridge = bridge,
	getWebViewerUrl = function()
		return webViewerUrl
	end,
})

local vaultTab = VaultTab.mount({
	parent = contentHost,
	bridge = bridge,
	getActiveStyleId = function()
		return activeStyleId
	end,
	setActiveStyleId = function(newId: string)
		activeStyleId = newId
	end,
})

local settingsTab = SettingsTab.mount({
	parent = contentHost,
	pluginRef = plugin,
	bridge = bridge,
	onDaemonUrlChanged = function(newUrl: string)
		daemonUrl = string.gsub(newUrl, "/+$", "")
		webViewerUrl = daemonUrl .. "/ui"
		bridge:setBaseUrl(daemonUrl)
	end,
})

local tabs = {
	{ name = "Prompt", frame = promptFrame, onSelect = nil :: (() -> ())? },
	{ name = "3D Critique", frame = critiqueTab.frame, onSelect = critiqueTab.refresh },
	{ name = "Style Vault", frame = vaultTab.frame, onSelect = vaultTab.refresh },
	{ name = "Settings", frame = settingsTab.frame, onSelect = settingsTab.refresh },
}

local tabButtons: { TextButton } = {}

local function selectTab(index: number)
	for i, t in ipairs(tabs) do
		local active = (i == index)
		t.frame.Visible = active
		if tabButtons[i] then
			tabButtons[i].BackgroundColor3 = if active then Theme.ACCENT else Theme.PANEL_ALT
		end
		if active and t.onSelect then
			t.onSelect()
		end
	end
end

for i, t in ipairs(tabs) do
	local btn = Theme.makeButton(tabBar, t.name, if i == 1 then Theme.ACCENT else Theme.PANEL_ALT, 0.24)
	btn.Size = UDim2.new(0.242, 0, 1, 0)
	btn.TextSize = 11
	btn.MouseButton1Click:Connect(function()
		selectTab(i)
	end)
	table.insert(tabButtons, btn)
end

-- Background Bridge Heartbeat + Command Polling Loop
task.spawn(function()
	while not isUnloading do
		local placeId, placeName = Config.getPlaceKey()
		local health = bridge:heartbeat(placeId, placeName)
		if health.ok and typeof(health.data) == "table" then
			activeStyleId = tostring(health.data.activeStyleId or activeStyleId)
			connLabel.Text = "● Connected (" .. daemonUrl .. ") · Style: " .. activeStyleId
			connLabel.TextColor3 = Theme.SUCCESS

			-- Flush recent output logs if any accumulated
			if #pendingLogsToFlush > 0 then
				local batch = pendingLogsToFlush
				pendingLogsToFlush = {}
				bridge:pushLogs(batch)
			end

			-- Long-poll for Studio MCP commands
			local polled = bridge:pollCommands(5000)
			if polled.ok and typeof(polled.data) == "table" and typeof(polled.data.commands) == "table" then
				for _, cmd in ipairs(polled.data.commands) do
					local okExec, result = pcall(function()
						return StudioCommands.execute(tostring(cmd.type), cmd.payload or {}, {
							activeStyleId = activeStyleId,
							recentLogs = recentLogs,
						})
					end)
					if okExec then
						bridge:sendCommandResult(tostring(cmd.id), true, result, nil)
					else
						bridge:sendCommandResult(tostring(cmd.id), false, nil, tostring(result))
					end
				end
			end
		else
			connLabel.Text = "○ Daemon Offline — run `node src/cli.ts daemon`"
			connLabel.TextColor3 = Theme.WARNING
			task.wait(3)
		end
	end
end)

-- Periodic Smart Snapshot push while connected (every 20s so MCP always has fresh context)
task.spawn(function()
	while not isUnloading do
		task.wait(20)
		local okSnap, snap = pcall(function()
			return SnapshotCollector.collect(activeStyleId, recentLogs)
		end)
		if okSnap and snap then
			bridge:pushSnapshot(snap)
		end
	end
end)

plugin.Unloading:Connect(function()
	isUnloading = true
	logConn:Disconnect()
end)
