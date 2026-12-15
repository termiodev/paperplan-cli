export class ApiError extends Error {
    status;
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}
export async function api(config, path, init = {}) {
    const headers = { accept: "application/json", "user-agent": "paperplan-cli" };
    if (init.body !== undefined)
        headers["content-type"] = "application/json";
    if (init.auth !== false && config.token)
        headers.authorization = `Bearer ${config.token}`;
    const res = await fetch(new URL(path, config.server), {
        method: init.method ?? (init.body !== undefined ? "POST" : "GET"),
        headers,
        body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
        signal: AbortSignal.timeout(init.timeoutMs ?? 30_000),
    });
    const text = await res.text();
    let data = null;
    try {
        data = text ? JSON.parse(text) : null;
    }
    catch {
        data = { error: text.slice(0, 200) };
    }
    if (!res.ok) {
        const msg = data?.error ?? `HTTP ${res.status}`;
        throw new ApiError(res.status, msg);
    }
    return data;
}
