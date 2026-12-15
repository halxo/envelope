--!strict

local HttpService = game:GetService("HttpService")

export type HttpResult = {
	ok: boolean,
	statusCode: number,
	data: any,
	error: string?,
}

local HttpBridge = {}
HttpBridge.__index = HttpBridge

export type BridgeClient = typeof(setmetatable({} :: { baseUrl: string }, HttpBridge))

function HttpBridge.new(baseUrl: string): BridgeClient
	local self = setmetatable({
		baseUrl = string.gsub(baseUrl, "/+$", ""),
	}, HttpBridge)
	return self
end

function HttpBridge:setBaseUrl(url: string)
	self.baseUrl = string.gsub(url, "/+$", "")
end

function HttpBridge:request(method: string, route: string, body: any?): HttpResult
	local req: any = {
		Url = self.baseUrl .. route,
		Method = method,
		Headers = {
			["Content-Type"] = "application/json",
		},
	}

	if body ~= nil then
		local okEncode, encoded = pcall(function()
			return HttpService:JSONEncode(body)
		end)
		if not okEncode then
			return { ok = false, statusCode = 0, data = nil, error = "JSON encode failed: " .. tostring(encoded) }
		end
		req.Body = encoded
	end

	local okReq, resp = pcall(function()
		return HttpService:RequestAsync(req)
	end)

	if not okReq then
		return {
			ok = false,
			statusCode = 0,
			data = nil,
			error = tostring(resp),
		}
	end

	local parsed: any = nil
	if resp.Body and #resp.Body > 0 then
		local okDecode, decoded = pcall(function()
			return HttpService:JSONDecode(resp.Body)
		end)
		if okDecode then
			parsed = decoded
		else
			parsed = resp.Body
		end
	end

	if not resp.Success then
		local errMsg = if typeof(parsed) == "table" and parsed.error
			then tostring(parsed.error)
			else ("HTTP " .. tostring(resp.StatusCode) .. ": " .. tostring(resp.StatusMessage))
		return {
			ok = false,
			statusCode = resp.StatusCode,
			data = parsed,
			error = errMsg,
		}
	end

	return {
		ok = true,
		statusCode = resp.StatusCode,
		data = parsed,
		error = nil,
	}
end

function HttpBridge:getHealth(): HttpResult
	return self:request("GET", "/api/health")
end

function HttpBridge:heartbeat(placeId: string, placeName: string): HttpResult
	return self:request("POST", "/api/studio/heartbeat", {
		placeId = placeId,
		placeName = placeName,
	})
end

function HttpBridge:pollCommands(waitMs: number?): HttpResult
	local w = waitMs or 6000
	return self:request("GET", "/api/studio/poll?waitMs=" .. tostring(w))
end

function HttpBridge:sendCommandResult(commandId: string, ok: boolean, data: any?, errMsg: string?): HttpResult
	return self:request("POST", "/api/studio/result", {
		commandId = commandId,
		ok = ok,
		data = data,
		error = errMsg,
		completedAt = os.time() * 1000,
	})
end

function HttpBridge:pushSnapshot(snapshot: any): HttpResult
	return self:request("POST", "/api/studio/snapshot", snapshot)
end

function HttpBridge:pushLogs(logs: { any }): HttpResult
	return self:request("POST", "/api/studio/logs", { logs = logs })
end

function HttpBridge:refinePrompt(payload: {
	prompt: string,
	snapshot: any,
	activeStyleId: string,
	iteration: number?,
	previousRefinedPrompt: string?,
	tweakNote: string?,
}): HttpResult
	return self:request("POST", "/api/prompt/refine", payload)
end

function HttpBridge:dispatchPrompt(payload: {
	placeId: string,
	placeName: string,
	mode: string,
	promptToSend: string,
	originalPrompt: string,
	activeStyleId: string,
}): HttpResult
	return self:request("POST", "/api/prompt/dispatch", payload)
end

function HttpBridge:getDispatch(dispatchId: string): HttpResult
	return self:request("GET", "/api/prompt/dispatch/" .. HttpService:UrlEncode(dispatchId))
end

function HttpBridge:resetSession(placeId: string): HttpResult
	return self:request("POST", "/api/session/reset", { placeId = placeId })
end

function HttpBridge:listStyles(): HttpResult
	return self:request("GET", "/api/vault/styles")
end

function HttpBridge:setActiveStyle(styleId: string, placeId: string): HttpResult
	return self:request("POST", "/api/vault/active-style", {
		styleId = styleId,
		placeId = placeId,
	})
end

function HttpBridge:applyStyleLighting(styleId: string): HttpResult
	return self:request("POST", "/api/vault/apply-lighting", { styleId = styleId })
end

function HttpBridge:listAssets(): HttpResult
	return self:request("GET", "/api/assets")
end

function HttpBridge:getWorldLayout(): HttpResult
	return self:request("GET", "/api/world/layout")
end

function HttpBridge:getDirectorPlan(): HttpResult
	return self:request("GET", "/api/director/plan")
end

function HttpBridge:queueNextPhase(): HttpResult
	return self:request("POST", "/api/director/queue-next-phase", {})
end

function HttpBridge:approveAsset(assetId: string): HttpResult
	return self:request("POST", "/api/assets/" .. HttpService:UrlEncode(assetId) .. "/approve", {})
end

function HttpBridge:getConfig(): HttpResult
	return self:request("GET", "/api/config")
end

function HttpBridge:patchConfig(patch: any): HttpResult
	return self:request("PATCH", "/api/config", patch)
end

return HttpBridge
