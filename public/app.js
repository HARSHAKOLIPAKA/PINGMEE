
let token = "";
let currentRole = "";
let knownMessageIds = new Set();
let pollingTimer = null;

const VAPID_PUBLIC_KEY = "BB9iV1TBB1fSy0xpVaOHfDxgffawY2SOt-AKkaKKoKczQgBZxJ91leP10MLrbnHhgXwMdmPNXlVzN8Gb-WOaK7k";

const loginView = document.getElementById("loginView");
const visitorView = document.getElementById("visitorView");
const adminView = document.getElementById("adminView");

function showView(view) {
  [loginView, visitorView, adminView].forEach(element => {
    element.classList.add("hidden");
  });

  view.classList.remove("hidden");
}

async function api(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers
    }
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.error || "Something went wrong.");
  }

  return data;
}

// Convert VAPID public key
function urlBase64ToUint8Array(base64String) {
  const padding = "=".repeat((4 - base64String.length % 4) % 4);

  const base64 = (base64String + padding)
    .replace(/-/g, "+")
    .replace(/_/g, "/");

  const rawData = window.atob(base64);

  return Uint8Array.from(
    [...rawData].map(char => char.charCodeAt(0))
  );
}

// REGISTER PUSH NOTIFICATIONS
async function enablePushNotifications() {
  const status = document.getElementById("pushStatus");

  try {
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
      status.textContent = "Push notifications are not supported by this browser.";
      return;
    }

    if (!window.isSecureContext) {
      status.textContent = "Push notifications require HTTPS or localhost.";
      return;
    }

    if (!VAPID_PUBLIC_KEY || VAPID_PUBLIC_KEY.includes("PASTE_")) {
      status.textContent = "Add your VAPID public key in app.js first.";
      return;
    }

    const permission = await Notification.requestPermission();

    if (permission !== "granted") {
      status.textContent = "Notification permission was not granted.";
      return;
    }

    const registration = await navigator.serviceWorker.register("/sw.js");

    await navigator.serviceWorker.ready;

    let subscription = await registration.pushManager.getSubscription();

    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY)
      });
    }

    await api("/api/push/subscribe", {
      method: "POST",
      body: JSON.stringify({
        subscription: subscription.toJSON()
      })
    });

    status.textContent = "✓ Push notifications enabled on this device.";
    status.style.color = "#e9c46a";

  } catch (error) {
    console.error("Push setup error:", error);
    status.textContent = "Push setup failed: " + error.message;
    status.style.color = "#ff7777";
  }
}

// LOGIN
document.getElementById("loginForm").addEventListener("submit", async event => {
  event.preventDefault();

  const code = document.getElementById("accessCode").value.trim();
  const error = document.getElementById("loginError");

  try {
    const result = await api("/api/login", {
      method: "POST",
      body: JSON.stringify({ code })
    });

    token = result.token;
    currentRole = result.role;

    error.textContent = "";
    document.getElementById("accessCode").value = "";

    if (currentRole === "admin") {
      showView(adminView);

      knownMessageIds.clear();

      await loadInbox(true);

      enablePushNotifications();
      startPolling();

    } else {
      showView(visitorView);
    }

  } catch (err) {
    error.textContent = err.message;
  }
});

// SEND MESSAGE
document.getElementById("messageForm").addEventListener("submit", async event => {
  event.preventDefault();

  const name = document.getElementById("visitorName").value.trim();
  const message = document.getElementById("visitorMessage").value.trim();
  const status = document.getElementById("messageStatus");

  status.textContent = "Sending message...";

  try {
    await api("/api/messages", {
      method: "POST",
      body: JSON.stringify({ name, message })
    });

    status.textContent = "✓ Your message was sent successfully!";
    status.style.color = "#e9c46a";

    document.getElementById("messageForm").reset();

  } catch (err) {
    status.textContent = err.message;
    status.style.color = "#ff7777";
  }
});

// LOAD INBOX
async function loadInbox(initial = false) {
  const inbox = document.getElementById("inbox");

  if (initial) {
    inbox.textContent = "Loading messages...";
  }

  try {
    const messages = await api("/api/messages");

    if (!Array.isArray(messages)) {
      throw new Error("Invalid inbox response.");
    }

    if (initial) {
      messages.forEach(msg => knownMessageIds.add(msg.id));
    } else {
      messages.forEach(msg => knownMessageIds.add(msg.id));
    }

    inbox.replaceChildren();

    if (!messages.length) {
      inbox.textContent = "Your inbox is empty.";
      return;
    }

    const heading = document.createElement("p");
    heading.textContent = `TOTAL MESSAGES: ${messages.length}`;
    heading.style.color = "#e9c46a";
    inbox.appendChild(heading);

    messages.forEach(msg => {
      const card = document.createElement("article");
      card.className = "message-card";

      const name = document.createElement("h3");
      name.textContent = msg.name;

      const content = document.createElement("p");
      content.textContent = msg.message;

      const time = document.createElement("small");
      time.textContent = "Received: " + msg.created_at;

      const del = document.createElement("button");
      del.className = "delete-button";
      del.textContent = "DELETE";

      del.addEventListener("click", () => deleteMessage(msg.id));

      card.append(name, content, time, del);
      inbox.appendChild(card);
    });

  } catch (err) {
    if (initial) {
      inbox.textContent = "Inbox error: " + err.message;
    }

    console.error(err);
  }
}

// AUTOMATIC INBOX REFRESH
function startPolling() {
  stopPolling();

  pollingTimer = setInterval(() => {
    if (currentRole === "admin") {
      loadInbox(false);
    }
  }, 10000);
}

function stopPolling() {
  if (pollingTimer) {
    clearInterval(pollingTimer);
    pollingTimer = null;
  }
}

// DELETE MESSAGE
async function deleteMessage(id) {
  if (!confirm("Delete this message?")) return;

  try {
    await api(`/api/messages/${id}`, {
      method: "DELETE"
    });

    knownMessageIds.delete(id);
    await loadInbox(false);

  } catch (err) {
    alert(err.message);
  }
}

// LOGOUT
async function logout() {
  stopPolling();

  try {
    await api("/api/logout", {
      method: "POST"
    });
  } catch (_) {}

  token = "";
  currentRole = "";
  knownMessageIds.clear();

  showView(loginView);
}

document.getElementById("logoutVisitor").addEventListener("click", logout);
document.getElementById("logoutAdmin").addEventListener("click", logout);

document.getElementById("refreshInbox").addEventListener("click", () => {
  loadInbox(false);
});

showView(loginView);
