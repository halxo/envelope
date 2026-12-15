--!strict

local StudioCommands = require(script.Parent.Parent:WaitForChild("StudioCommands"))
local Theme = require(script.Parent:WaitForChild("Theme"))

local CritiqueTab = {}

export type CritiqueTabDeps = {
	parent: Instance,
	bridge: any,
	getWebViewerUrl: () -> string,
}

function CritiqueTab.mount(deps: CritiqueTabDeps): { frame: Frame, refresh: () -> () }
	local root = Instance.new("Frame")
	root.Size = UDim2.fromScale(1, 1)
	root.BackgroundTransparency = 1
	root.Visible = false
	root.Parent = deps.parent

	local scroll = Theme.makeScrollContainer(root)

	local header = Theme.makeLabel(scroll, "3D Critical Asset Refinement Loop (Blender MCP + Gemini Critic)", 13, Theme.TEXT, true)
	header.LayoutOrder = 1

	local viewerBox = Theme.makeInput(scroll, "Local Web Viewer URL", 28, false)
	viewerBox.TextEditable = false
	viewerBox.Text = deps.getWebViewerUrl() .. "  (open in browser for 6-angle renders & pass diffs)"
	viewerBox.LayoutOrder = 2

	local refreshBtn = Theme.makeButton(scroll, "Refresh Critique Status", Theme.PANEL_ALT, 1)
	Theme.addStroke(refreshBtn, Theme.BORDER)
	refreshBtn.LayoutOrder = 3

	-- Milestone 5: 1-Click Local .glb Auto-Swapper + Auto-Watch Toggle
	local swapRow = Instance.new("Frame")
	swapRow.Size = UDim2.new(1, 0, 0, 32)
	swapRow.BackgroundTransparency = 1
	swapRow.LayoutOrder = 4
	swapRow.Parent = scroll

	local swapNowBtn = Theme.makeButton(swapRow, "⇄ Auto-Swap Imported .glb", Theme.SUCCESS, 0.58)
	swapNowBtn.Size = UDim2.new(0.58, 0, 1, 0)

	local autoWatch = false
	local watchBtn = Theme.makeButton(swapRow, "Auto-Watch: OFF", Theme.PANEL_ALT, 0.40)
	watchBtn.Size = UDim2.new(0.40, 0, 1, 0)
	watchBtn.Position = UDim2.new(0.60, 0, 0, 0)
	Theme.addStroke(watchBtn, Theme.BORDER)

	local swapStatus = Theme.makeLabel(scroll, "", 11, Theme.MUTED, false)
	swapStatus.Visible = false
	swapStatus.LayoutOrder = 5

	local function runLocalAutoSwap(silentIfZero: boolean)
		local okExec, res = pcall(function()
			return StudioCommands.execute("autoswap_imported_meshes", {}, {
				activeStyleId = "",
				recentLogs = {},
			})
		end)
		if not okExec then
			swapStatus.Visible = true
			swapStatus.Text = "Auto-Swap error: " .. tostring(res)
			swapStatus.TextColor3 = Theme.DANGER
			return
		end
		if typeof(res) == "table" then
			local swappedCount = tonumber(res.swappedCount) or 0
			local pendingCount = tonumber(res.pendingCount) or 0
			if swappedCount > 0 or not silentIfZero then
				swapStatus.Visible = true
				swapStatus.Text = string.format(
					"Auto-Swapped %d mesh(es) into exact anchors (%d placeholder(s) still awaiting Import 3D).",
					swappedCount,
					pendingCount
				)
				swapStatus.TextColor3 = if swappedCount > 0 then Theme.SUCCESS else Theme.MUTED
			end
		end
	end

	swapNowBtn.MouseButton1Click:Connect(function()
		runLocalAutoSwap(false)
	end)

	watchBtn.MouseButton1Click:Connect(function()
		autoWatch = not autoWatch
		watchBtn.Text = if autoWatch then "Auto-Watch: ON" else "Auto-Watch: OFF"
		watchBtn.BackgroundColor3 = if autoWatch then Theme.ACCENT else Theme.PANEL_ALT
		if autoWatch then
			swapStatus.Visible = true
			swapStatus.Text = "Auto-Watch ON: import .glb files via Studio Import 3D — Envelope swaps them automatically!"
			swapStatus.TextColor3 = Theme.ACCENT
			task.spawn(function()
				while autoWatch and root.Parent do
					runLocalAutoSwap(true)
					task.wait(2)
				end
			end)
		end
	end)

	local listContainer = Instance.new("Frame")
	listContainer.Size = UDim2.new(1, 0, 0, 0)
	listContainer.AutomaticSize = Enum.AutomaticSize.Y
	listContainer.BackgroundTransparency = 1
	listContainer.LayoutOrder = 6
	listContainer.Parent = scroll

	local listLayout = Instance.new("UIListLayout")
	listLayout.Padding = UDim.new(0, 8)
	listLayout.Parent = listContainer

	local function refresh()
		viewerBox.Text = deps.getWebViewerUrl()
		task.spawn(function()
			local directorRes = deps.bridge:getDirectorPlan()
			local worldRes = deps.bridge:getWorldLayout()
			local res = deps.bridge:listAssets()
			for _, child in ipairs(listContainer:GetChildren()) do
				if child:IsA("GuiObject") then
					child:Destroy()
				end
			end

			if directorRes.ok and typeof(directorRes.data) == "table" and typeof(directorRes.data.plan) == "table" then
				local p = directorRes.data.plan
				local pr = directorRes.data.progress or {}
				local dCard = Instance.new("Frame")
				dCard.Size = UDim2.new(1, 0, 0, 0)
				dCard.AutomaticSize = Enum.AutomaticSize.Y
				dCard.BackgroundColor3 = Theme.PANEL
				Theme.addCorner(dCard, 8)
				Theme.addStroke(dCard, if pr.currentPhaseId == "done" then Theme.SUCCESS else Theme.ACCENT)
				Theme.addPadding(dCard, 8)
				dCard.Parent = listContainer

				local dl = Instance.new("UIListLayout")
				dl.Padding = UDim.new(0, 4)
				dl.Parent = dCard

				Theme.makeLabel(
					dCard,
					string.format(
						"GAME DIRECTOR (%d/%d): %s",
						tonumber(pr.completedPhases) or 0,
						tonumber(pr.totalPhases) or 6,
						tostring(p.title or "Active Game")
					),
					12,
					Theme.TEXT,
					true
				)
				Theme.makeLabel(
					dCard,
					"Active Phase: " .. string.upper(tostring(pr.currentPhaseId or "layout")),
					11,
					Theme.ACCENT,
					true
				)

				if typeof(p.phases) == "table" then
					local phaseLines = {}
					for _, ph in ipairs(p.phases) do
						local mark = if ph.status == "completed"
							then "✓"
							elseif ph.status == "in_progress" then "●"
							elseif ph.status == "skipped" then "↷"
							else "○"
						table.insert(phaseLines, mark .. " " .. tostring(ph.title))
					end
					Theme.makeLabel(dCard, table.concat(phaseLines, "\n"), 10, Theme.MUTED, false)
				end

				if pr.currentPhaseId ~= "done" then
					local nextBtn = Theme.makeButton(dCard, "▶ Queue Next Phase Brief to Runner", Theme.ACCENT, 1)
					local nextFeedback = Theme.makeLabel(dCard, "", 10, Theme.SUCCESS, false)
					nextBtn.MouseButton1Click:Connect(function()
						task.spawn(function()
							nextFeedback.Text = "Queueing continuation brief..."
							local qRes = deps.bridge:queueNextPhase()
							if qRes.ok then
								nextFeedback.Text = "Queued phase '" .. tostring(pr.currentPhaseId) .. "'! Pull in Claude / runner."
								nextFeedback.TextColor3 = Theme.SUCCESS
							else
								nextFeedback.Text = "Queue error: " .. tostring(qRes.error)
								nextFeedback.TextColor3 = Theme.DANGER
							end
						end)
					end)
				end
			end

			if worldRes.ok and typeof(worldRes.data) == "table" and typeof(worldRes.data.layout) == "table" then
				local l = worldRes.data.layout
				local scenePasses = if typeof(worldRes.data.scenePasses) == "table" then worldRes.data.scenePasses else {}
				local latestScene = scenePasses[1]
				local worldCard = Instance.new("Frame")
				worldCard.Size = UDim2.new(1, 0, 0, 0)
				worldCard.AutomaticSize = Enum.AutomaticSize.Y
				worldCard.BackgroundColor3 = Theme.PANEL
				Theme.addCorner(worldCard, 8)
				Theme.addStroke(worldCard, if latestScene and latestScene.verdict == "approved" then Theme.SUCCESS else Theme.ACCENT)
				Theme.addPadding(worldCard, 8)
				worldCard.Parent = listContainer

				local wl = Instance.new("UIListLayout")
				wl.Padding = UDim.new(0, 4)
				wl.Parent = worldCard

				local roomCount = if typeof(l.rooms) == "table" then #l.rooms else 0
				local anchorCount = if typeof(l.anchors) == "table" then #l.anchors else 0
				Theme.makeLabel(
					worldCard,
					string.format("WORLD LAYOUT: %s (%s)", tostring(l.worldName), tostring(l.settingType)),
					12,
					Theme.TEXT,
					true
				)
				Theme.makeLabel(
					worldCard,
					string.format("Rooms: %d · Anchors: %d · Scene Passes: %d", roomCount, anchorCount, #scenePasses),
					11,
					Theme.MUTED,
					false
				)
				if latestScene then
					Theme.makeLabel(
						worldCard,
						string.format(
							"Whole-Scene Pass #%d · Score %d/100 [%s]: %s",
							tonumber(latestScene.passNumber) or 1,
							tonumber(latestScene.score) or 0,
							string.upper(tostring(latestScene.verdict or "")),
							tostring(latestScene.summary or "")
						),
						11,
						if latestScene.verdict == "approved" then Theme.SUCCESS else Theme.WARNING,
						false
					)
				end
			end

			if not res.ok or typeof(res.data) ~= "table" then
				Theme.makeLabel(listContainer, "Daemon offline or unreachable: " .. tostring(res.error), 12, Theme.WARNING, false)
				return
			end

			local assets = res.data.assets
			if typeof(assets) ~= "table" or #assets == 0 then
				Theme.makeLabel(
					listContainer,
					"No Blender 3D assets declared yet. Critical assets will appear here automatically with live Gemini pass scores and weak-point checklists.",
					12,
					Theme.MUTED,
					false
				)
				return
			end

			for _, asset in ipairs(assets) do
				local card = Instance.new("Frame")
				card.Size = UDim2.new(1, 0, 0, 0)
				card.AutomaticSize = Enum.AutomaticSize.Y
				card.BackgroundColor3 = Theme.PANEL
				Theme.addCorner(card, 8)
				Theme.addStroke(card, if asset.tier == "critical" then Theme.ACCENT else Theme.BORDER)
				Theme.addPadding(card, 8)
				card.Parent = listContainer

				local cl = Instance.new("UIListLayout")
				cl.Padding = UDim.new(0, 4)
				cl.Parent = card

				local passes = if typeof(asset.passes) == "table" then asset.passes else {}
				local lastPass = passes[#passes]
				local scoreText = if lastPass then (" · Score " .. tostring(lastPass.score) .. "/100") else ""
				Theme.makeLabel(
					card,
					string.format(
						"%s  [%s | %s]",
						tostring(asset.name),
						string.upper(tostring(asset.tier)),
						string.upper(tostring(asset.status))
					),
					12,
					Theme.TEXT,
					true
				)
				Theme.makeLabel(
					card,
					string.format(
						"Passes: %d/%d min (%d max) · Style: %s%s",
						#passes,
						tonumber(asset.minPassesRequired) or 2,
						tonumber(asset.maxPassesAllowed) or 3,
						tostring(asset.styleId),
						scoreText
					),
					11,
					Theme.MUTED,
					false
				)

				if lastPass then
					Theme.makeLabel(card, tostring(lastPass.summary or ""), 11, Theme.TEXT, false)
					if typeof(lastPass.weakPoints) == "table" and #lastPass.weakPoints > 0 then
						local lines = {}
						for i = 1, math.min(#lastPass.weakPoints, 4) do
							local w = lastPass.weakPoints[i]
							table.insert(
								lines,
								string.format("• [%s] (%s) %s", tostring(w.severity), tostring(w.location), tostring(w.problem))
							)
						end
						Theme.makeLabel(card, table.concat(lines, "\n"), 11, Theme.WARNING, false)
					end
				end

				if asset.status == "ready_for_approval" then
					local approveBtn = Theme.makeButton(card, "✓ Approve & Unlock Roblox Export", Theme.SUCCESS, 1)
					approveBtn.MouseButton1Click:Connect(function()
						task.spawn(function()
							deps.bridge:approveAsset(tostring(asset.id))
							refresh()
						end)
					end)
				end
			end
		end)
	end

	refreshBtn.MouseButton1Click:Connect(refresh)

	return { frame = root, refresh = refresh }
end

return CritiqueTab
