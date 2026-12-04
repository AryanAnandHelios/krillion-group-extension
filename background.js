// Runs in the background. The panel on krillion.io sends it database
// requests, and it talks to Firebase so the page never has to.

importScripts("config.js");

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.type !== "db") return;
  dbRequest(msg).then(sendResponse);
  return true; // keeps the reply channel open while fetch runs
});

async function dbRequest({ method = "GET", path, body }) {
  const base = String(self.KP_DB_URL || "").replace(/\/+$/, "");
  if (!base || base.includes("YOUR-PROJECT")) {
    return { ok: false, error: "Add your Firebase URL to config.js, then reload the extension." };
  }
  try {
    const res = await fetch(`${base}/${path}.json`, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (res.status === 401 || res.status === 403) {
      return { ok: false, error: "The database refused the request. Check the rules in Firebase." };
    }
    if (!res.ok) return { ok: false, error: `The database returned an error (${res.status}).` };
    return { ok: true, data: await res.json() };
  } catch (e) {
    return { ok: false, error: "Can't reach the database. Check your connection." };
  }
}
