/**
 * YojanaAI — Backend REST API Client
 */

async function requestJson(url, options = {}) {
  const response = await fetch(url, {
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
    ...options,
  });

  if (response.status === 401) {
    window.location.replace("/login");
  }

  if (!response.ok) {
    let detail = `HTTP ${response.status}`;
    try {
      const errBody = await response.json();
      if (errBody && errBody.detail) {
        detail = typeof errBody.detail === "string" ? errBody.detail : JSON.stringify(errBody.detail);
      }
    } catch {
      // Ignore JSON parse errors on error bodies
    }
    throw new Error(detail);
  }

  return response.json();
}

export async function getHealth() {
  return requestJson("/api/health", { method: "GET" });
}

export async function searchSchemes({
  query,
  category = "all",
  state = "All India",
  language = "en",
}) {
  return requestJson("/api/search", {
    method: "POST",
    body: JSON.stringify({
      query,
      category,
      state,
      language,
    }),
  });
}

export async function matchEligibility(profile) {
  return requestJson("/api/match", {
    method: "POST",
    body: JSON.stringify(profile),
  });
}

export async function chatWithAI({
  message,
  previous_interaction_id = null,
  scheme_context = null,
  language = "en",
}) {
  return requestJson("/api/chat", {
    method: "POST",
    body: JSON.stringify({
      message,
      previous_interaction_id,
      scheme_context,
      language,
    }),
  });
}
