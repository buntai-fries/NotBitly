(function () {
  "use strict";

  const form = document.getElementById("urlForm");
  const input = document.getElementById("link");
  const resultArea = document.getElementById("resultArea");
  if (!form || !input || !resultArea) return;

  const submitButton = form.querySelector('input[type="submit"]');
  const idleLabel = submitButton.value;

  function make(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  // Text is always set with textContent, so server responses are never parsed as HTML.
  function showResult(children, isError) {
    const box = make("div", isError ? "result result--error" : "result");
    box.append(...children);
    resultArea.replaceChildren(box);
  }

  function showError(message) {
    showResult(
      [make("h2", "", "We couldn't shorten that link"), make("p", "", message)],
      true,
    );
  }

  function showSuccess(data) {
    const link = make("a", "short-link", data.shortLink);
    link.href = data.shortLink;
    link.target = "_blank";
    link.rel = "noopener noreferrer";

    const copyButton = make("button", "copy-button", "Copy");
    copyButton.type = "button";
    copyButton.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(data.shortLink);
        copyButton.textContent = "Copied";
      } catch (error) {
        copyButton.textContent = "Copy failed";
      }
      setTimeout(() => {
        copyButton.textContent = "Copy";
      }, 1800);
    });

    const row = make("div", "short-row");
    row.append(link, copyButton);

    const children = [make("h2", "", "Your short link is ready")];
    if (data.message) children.push(make("p", "", data.message));
    children.push(
      row,
      make("p", "destination", `Redirects to ${data.original}`),
    );

    showResult(children, false);
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();

    const token = window.NotBitlyAuth ? window.NotBitlyAuth.getIdToken() : null;
    if (!token) {
      showError("Sign in with Google to create a short link.");
      return;
    }

    const turnstileToken = window.turnstile
      ? window.turnstile.getResponse()
      : "";
    if (!turnstileToken) {
      showError("Please complete the verification challenge and try again.");
      return;
    }

    submitButton.disabled = true;
    submitButton.value = "Shortening…";

    try {
      const response = await fetch("/api/conversion", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          originalUrl: input.value.trim(),
          "cf-turnstile-response": turnstileToken,
        }),
      });

      if (response.status === 401) {
        window.NotBitlyAuth.signOut();
        showError("Your session has expired. Sign in again to continue.");
        return;
      }

      const data = await response.json().catch(() => ({}));

      if (response.ok && data.shortLink) {
        showSuccess(data);
      } else {
        showError(data.message || "Check the link and try again.");
      }
    } catch (error) {
      console.error("Error fetching the data:", error);
      showError(
        "Couldn't reach the server. Check your connection and try again.",
      );
    } finally {
      submitButton.disabled = false;
      submitButton.value = idleLabel;
      if (window.turnstile) {
        window.turnstile.reset();
      }
    }
  });
})();
