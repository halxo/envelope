--!strict

local Theme = {}

Theme.BG = Color3.fromRGB(18, 22, 30)
Theme.PANEL = Color3.fromRGB(27, 33, 45)
Theme.PANEL_ALT = Color3.fromRGB(36, 44, 60)
Theme.BORDER = Color3.fromRGB(52, 63, 84)
Theme.TEXT = Color3.fromRGB(235, 240, 248)
Theme.MUTED = Color3.fromRGB(150, 164, 188)
Theme.ACCENT = Color3.fromRGB(99, 102, 241)
Theme.SUCCESS = Color3.fromRGB(34, 197, 94)
Theme.WARNING = Color3.fromRGB(245, 158, 11)
Theme.DANGER = Color3.fromRGB(239, 68, 68)

function Theme.addCorner(inst: GuiObject, radius: number?): UICorner
	local c = Instance.new("UICorner")
	c.CornerRadius = UDim.new(0, radius or 6)
	c.Parent = inst
	return c
end

function Theme.addStroke(inst: GuiObject, color: Color3?): UIStroke
	local s = Instance.new("UIStroke")
	s.Color = color or Theme.BORDER
	s.Thickness = 1
	s.ApplyStrokeMode = Enum.ApplyStrokeMode.Border
	s.Parent = inst
	return s
end

function Theme.addPadding(inst: GuiObject, px: number?): UIPadding
	local p = Instance.new("UIPadding")
	local pad = UDim.new(0, px or 8)
	p.PaddingTop = pad
	p.PaddingBottom = pad
	p.PaddingLeft = pad
	p.PaddingRight = pad
	p.Parent = inst
	return p
end

function Theme.makeLabel(parent: Instance, text: string, size: number?, color: Color3?, bold: boolean?): TextLabel
	local lbl = Instance.new("TextLabel")
	lbl.BackgroundTransparency = 1
	lbl.Size = UDim2.new(1, 0, 0, (size or 13) + 6)
	lbl.AutomaticSize = Enum.AutomaticSize.Y
	lbl.Font = if bold then Enum.Font.GothamBold else Enum.Font.Gotham
	lbl.TextSize = size or 13
	lbl.TextColor3 = color or Theme.TEXT
	lbl.TextXAlignment = Enum.TextXAlignment.Left
	lbl.TextYAlignment = Enum.TextYAlignment.Top
	lbl.TextWrapped = true
	lbl.Text = text
	lbl.Parent = parent
	return lbl
end

function Theme.makeButton(parent: Instance, text: string, bg: Color3?, widthScale: number?): TextButton
	local btn = Instance.new("TextButton")
	btn.Size = UDim2.new(widthScale or 1, 0, 0, 32)
	btn.BackgroundColor3 = bg or Theme.ACCENT
	btn.TextColor3 = Theme.TEXT
	btn.Font = Enum.Font.GothamBold
	btn.TextSize = 12
	btn.Text = text
	btn.AutoButtonColor = true
	Theme.addCorner(btn, 6)
	btn.Parent = parent
	return btn
end

function Theme.makeInput(parent: Instance, placeholder: string, height: number?, multiline: boolean?): TextBox
	local box = Instance.new("TextBox")
	box.Size = UDim2.new(1, 0, 0, height or 34)
	box.BackgroundColor3 = Theme.PANEL_ALT
	box.TextColor3 = Theme.TEXT
	box.PlaceholderColor3 = Theme.MUTED
	box.PlaceholderText = placeholder
	box.Font = Enum.Font.Gotham
	box.TextSize = 12
	box.Text = ""
	box.ClearTextOnFocus = false
	box.MultiLine = multiline == true
	box.TextWrapped = true
	box.TextXAlignment = Enum.TextXAlignment.Left
	box.TextYAlignment = if multiline then Enum.TextYAlignment.Top else Enum.TextYAlignment.Center
	Theme.addCorner(box, 6)
	Theme.addStroke(box, Theme.BORDER)
	Theme.addPadding(box, 6)
	box.Parent = parent
	return box
end

function Theme.makeScrollContainer(parent: Instance): ScrollingFrame
	local sf = Instance.new("ScrollingFrame")
	sf.Size = UDim2.fromScale(1, 1)
	sf.CanvasSize = UDim2.new(0, 0, 0, 0)
	sf.AutomaticCanvasSize = Enum.AutomaticSize.Y
	sf.ScrollBarThickness = 5
	sf.BackgroundTransparency = 1
	sf.BorderSizePixel = 0
	sf.Parent = parent

	local layout = Instance.new("UIListLayout")
	layout.Padding = UDim.new(0, 8)
	layout.SortOrder = Enum.SortOrder.LayoutOrder
	layout.Parent = sf

	Theme.addPadding(sf, 8)
	return sf
end

return Theme
