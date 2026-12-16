// Hooks get their event as JSON on stdin. Never wait forever for it.
export async function readStdin(timeoutMs = 5000) {
    if (process.stdin.isTTY)
        return "";
    return await new Promise((resolve) => {
        let data = "";
        const timer = setTimeout(() => resolve(data), timeoutMs);
        process.stdin.setEncoding("utf8");
        process.stdin.on("data", (c) => (data += c));
        process.stdin.on("end", () => {
            clearTimeout(timer);
            resolve(data);
        });
    });
}
