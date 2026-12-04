(function () {
  "use strict";

  const GOOGLE_CLIENT_ID =
    "656565987122-shk4qehd5206b9lqobq9k7joc1m4ndra.apps.googleusercontent.com";

  const STORAGE_KEY = "notbitly.session";
  const LIBRARY_TIMEOUT_MS = 10000;

  let session = null;
  let googleReady = false;
  let expiryTimer = null;

  function make(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  // Reads the name, picture and expiry from the Google ID token for display only.
  // The server must still verify the token's signature and audience.
  function decodeClaims(jwt) {
    const base64 = jwt.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const json = decodeURIComponent(
      atob(base64)
        .split("")
        .map((c) => "%" + c.charCodeAt(0).toString(16).padStart(2, "0"))
        .join(""),
    );
    return JSON.parse(json);
  }

  function readStoredSession() {
    try {
      const stored = JSON.parse(sessionStorage.getItem(STORAGE_KEY) || "null");
      if (stored && Date.now() < stored.exp) return stored;
    } catch (error) {
      // Corrupt data is discarded below.
    }
    sessionStorage.removeItem(STORAGE_KEY);
    return null;
  }

  function setSession(next) {
    session = next;

    if (next) {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } else {
      sessionStorage.removeItem(STORAGE_KEY);
    }

    clearTimeout(expiryTimer);
    if (next) {
      // Google ID tokens last about an hour; sign out when this one expires.
      expiryTimer = setTimeout(() => setSession(null), next.exp - Date.now());
    }

    render();

    window.dispatchEvent(
      new CustomEvent("notbitly:auth-change", {
        detail: { signedIn: Boolean(next) },
      }),
    );
  }

  function showNote(message) {
    const note = document.getElementById("authNote");
    if (note) note.textContent = message;
  }

  function handleCredential(response) {
    try {
      const claims = decodeClaims(response.credential);
      setSession({
        token: response.credential,
        exp: claims.exp * 1000,
        name: claims.name || claims.email || "Signed in",
        picture: claims.picture || "",
      });
    } catch (error) {
      console.error("Could not read the Google sign-in response:", error);
      showNote("Sign-in failed. Please try again.");
    }
  }

  function signOut() {
    if (googleReady) window.google.accounts.id.disableAutoSelect();
    setSession(null);
  }

  function renderSignInButton(container, size) {
    if (!container) return;
    container.replaceChildren();
    window.google.accounts.id.renderButton(container, {
      type: "standard",
      theme: "outline",
      size: size,
      text: "signin_with",
      shape: "rectangular",
    });
  }

  function renderAccount() {
    const slot = document.getElementById("authSlot");
    if (!slot) return;
    slot.replaceChildren();

    if (session) {
      const account = make("div", "account");

      if (session.picture) {
        const avatar = make("img", "avatar");
        avatar.src = session.picture;
        avatar.alt = "";
        avatar.referrerPolicy = "no-referrer";
        account.append(avatar);
      }

      const signOutButton = make("button", "link-button", "Sign out");
      signOutButton.type = "button";
      signOutButton.addEventListener("click", signOut);

      account.append(make("span", "account-name", session.name), signOutButton);
      slot.append(account);
    } else if (googleReady) {
      renderSignInButton(slot, "medium");
    }
  }

  function render() {
    renderAccount();

    const signedIn = Boolean(session);

    document.querySelectorAll("[data-requires-auth]").forEach((node) => {
      node.hidden = !signedIn;
    });
    document.querySelectorAll("[data-requires-guest]").forEach((node) => {
      node.hidden = signedIn;
    });

    if (!signedIn && googleReady) {
      renderSignInButton(document.getElementById("gateSignIn"), "large");
    }
  }

  function whenGoogleReady(onReady) {
    const started = Date.now();

    (function poll() {
      if (
        window.google &&
        window.google.accounts &&
        window.google.accounts.id
      ) {
        onReady();
        return;
      }
      if (Date.now() - started > LIBRARY_TIMEOUT_MS) {
        showNote(
          "Google sign-in could not load. Check your connection or ad blocker, then refresh.",
        );
        return;
      }
      setTimeout(poll, 100);
    })();
  }

  function init() {
    if (GOOGLE_CLIENT_ID.startsWith("YOUR_")) {
      showNote(
        "Sign-in is not set up yet. Add your Google client ID to auth.js.",
      );
      return;
    }

    setSession(readStoredSession());

    whenGoogleReady(() => {
      window.google.accounts.id.initialize({
        client_id: GOOGLE_CLIENT_ID,
        callback: handleCredential,
        auto_select: false,
        cancel_on_tap_outside: true,
      });
      googleReady = true;
      render();
    });
  }

  // Used by shortener.js to send the token with each conversion request.
  window.NotBitlyAuth = {
    getIdToken() {
      return session && Date.now() < session.exp ? session.token : null;
    },
    signOut: signOut,
  };

  init();
})();
