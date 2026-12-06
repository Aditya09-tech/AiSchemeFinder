const form = document.getElementById("authForm");
const errBox = document.getElementById("authError");
const btn = document.getElementById("authSubmit");
const mode = form.dataset.mode;

function showError(msg) {
  errBox.textContent = msg;
  errBox.classList.add("show");
}

// Already logged in? go straight to the app.
fetch("/api/auth/me").then((r) => { if (r.ok) location.replace("/"); }).catch(() => {});

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  errBox.classList.remove("show");
  const email = form.email.value.trim();
  const password = form.password.value;
  const body = { email, password };
  if (mode === "signup") {
    body.name = form.name.value.trim();
    if (body.name.length < 2) return showError("Please enter your name.");
  }
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return showError("Please enter a valid email address.");
  if (password.length < 8) return showError("Password must be at least 8 characters.");

  btn.disabled = true;
  try {
    const res = await fetch(`/api/auth/${mode}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const d = data.detail;
      return showError(typeof d === "string" ? d : "Something went wrong. Please check your details.");
    }
    location.replace("/");
  } catch {
    showError("Could not reach the server.");
  } finally {
    btn.disabled = false;
  }
});
