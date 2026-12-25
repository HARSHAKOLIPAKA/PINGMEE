
const loginPanel = document.getElementById("loginPanel");
const visitorPanel = document.getElementById("visitorPanel");
const adminPanel = document.getElementById("adminPanel");

let token = null;
let role = null;

async function api(url, options = {}) {
    const response = await fetch(url, {
        ...options,
        headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: token } : {}),
            ...options.headers
        }
    });

    const data = await response.json();

    if (!response.ok) {
        throw new Error(data.error || "Something went wrong.");
    }

    return data;
}

function showPanel(panel) {
    loginPanel.classList.add("hidden");
    visitorPanel.classList.add("hidden");
    adminPanel.classList.add("hidden");

    panel.classList.remove("hidden");
}

// LOGIN
document.getElementById("loginForm").addEventListener("submit", async (event) => {
    event.preventDefault();

    const code = document.getElementById("accessCode").value;
    const status = document.getElementById("loginStatus");

    status.textContent = "Checking access...";

    try {
        const result = await api("/api/login", {
            method: "POST",
            body: JSON.stringify({ code })
        });

        token = result.token;
        role = result.role;

        if (role === "admin") {
            showPanel(adminPanel);
            await loadMessages();
        } else {
            showPanel(visitorPanel);
        }

    } catch (error) {
        status.textContent = error.message;
    }
});

// SEND MESSAGE
document.getElementById("messageForm").addEventListener("submit", async (event) => {
    event.preventDefault();

    const status = document.getElementById("messageStatus");
    const name = document.getElementById("senderName").value;
    const message = document.getElementById("messageText").value;

    status.textContent = "Sending...";

    try {
        await api("/api/messages", {
            method: "POST",
            body: JSON.stringify({ name, message })
        });

        status.textContent = "✓ Message sent successfully!";
        document.getElementById("messageText").value = "";

    } catch (error) {
        status.textContent = error.message;
    }
});

// LOAD ADMIN INBOX
async function loadMessages() {
    const inbox = document.getElementById("inbox");
    inbox.innerHTML = '<p class="empty">Loading messages...</p>';

    try {
        const messages = await api("/api/messages");

        inbox.innerHTML = "";

        if (messages.length === 0) {
            inbox.innerHTML = '<p class="empty">No messages yet.</p>';
            return;
        }

        messages.forEach((item) => {
            const card = document.createElement("article");
            card.className = "message-card";

            const name = document.createElement("h3");
            name.textContent = item.name;

            const message = document.createElement("p");
            message.textContent = item.message;

            const date = document.createElement("small");
            date.textContent = item.created_at;

            const deleteButton = document.createElement("button");
            deleteButton.className = "delete-button";
            deleteButton.textContent = "DELETE";

            deleteButton.addEventListener("click", async () => {
                if (!confirm("Delete this message?")) return;

                try {
                    await api(`/api/messages/${item.id}`, {
                        method: "DELETE"
                    });

                    await loadMessages();
                } catch (error) {
                    alert(error.message);
                }
            });

            card.append(name, message, date, deleteButton);
            inbox.appendChild(card);
        });

    } catch (error) {
        inbox.textContent = error.message;
    }
}

// LOGOUT
async function logout() {
    try {
        if (token) {
            await api("/api/logout", { method: "POST" });
        }
    } catch (error) {
        console.error(error);
    }

    token = null;
    role = null;

    document.getElementById("accessCode").value = "";
    document.getElementById("loginStatus").textContent = "";
    document.getElementById("messageStatus").textContent = "";

    showPanel(loginPanel);
}

document.getElementById("logoutButton").addEventListener("click", logout);
document.getElementById("adminLogout").addEventListener("click", logout);
