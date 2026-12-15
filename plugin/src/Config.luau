--!strict

local Config = {}

Config.DEFAULT_DAEMON_URL = "http://127.0.0.1:44812"
Config.SETTING_DAEMON_URL = "Envelope_DaemonUrl"
Config.SETTING_ACTIVE_STYLE = "Envelope_ActiveStyle"

function Config.getDaemonUrl(pluginRef: Plugin): string
	local saved = pluginRef:GetSetting(Config.SETTING_DAEMON_URL)
	if typeof(saved) == "string" and #saved > 0 then
		return string.gsub(saved, "/+$", "")
	end
	return Config.DEFAULT_DAEMON_URL
end

function Config.setDaemonUrl(pluginRef: Plugin, url: string)
	local clean = string.gsub(url, "/+$", "")
	if #clean > 0 then
		pluginRef:SetSetting(Config.SETTING_DAEMON_URL, clean)
	end
end

function Config.getPlaceKey(): (string, string)
	local placeId = game.PlaceId
	local placeName = game.Name
	if placeId and placeId > 0 then
		return tostring(placeId), placeName
	end
	return "local-" .. placeName, placeName
end

return Config
