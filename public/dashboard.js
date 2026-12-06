(function () {
  "use strict";

  const statusEl = document.getElementById("dashboardStatus");
  const linksListEl = document.getElementById("linksList");
  const selectedTitleEl = document.getElementById("selectedLinkTitle");
  const selectedUrlEl = document.getElementById("selectedLinkUrl");
  const chartsContainerEl = document.getElementById("chartsContainer");
  const linkActionsEl = document.getElementById("linkActions");
  const copyLinkBtn = document.getElementById("copyLinkBtn");
  const deleteLinkBtn = document.getElementById("deleteLinkBtn");

  let activeShortID = null;
  let copyResetTimer = null;

  const charts = {
    overTime: null,
    platform: null,
    country: null,
  };

  function make(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function setStatus(message) {
    if (statusEl) statusEl.textContent = message;
  }

  function destroyCharts() {
    Object.keys(charts).forEach((key) => {
      if (charts[key]) {
        charts[key].destroy();
        charts[key] = null;
      }
    });
  }

  function clearSelection() {
    activeShortID = null;
    destroyCharts();
    selectedTitleEl.textContent = "Select a link";
    selectedUrlEl.textContent = "";
    chartsContainerEl.hidden = true;
    linkActionsEl.hidden = true;
  }

  function resetDashboard() {
    clearSelection();
    linksListEl.replaceChildren();
    setStatus("");
  }

  async function apiFetch(url, options = {}) {
    const token = window.NotBitlyAuth ? window.NotBitlyAuth.getIdToken() : null;
    if (!token) return null;

    const response = await fetch(url, {
      ...options,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(options.headers || {}),
      },
    });

    if (response.status === 401) {
      window.NotBitlyAuth.signOut();
      return null;
    }

    if (!response.ok) {
      const err = await response.json().catch(() => ({}));
      throw new Error(err.message || "Request failed.");
    }

    return response.json();
  }

  function renderChart(key, canvasId, type, labels, counts, labelText) {
    if (charts[key]) charts[key].destroy();

    const ctx = document.getElementById(canvasId);
    if (!ctx) return;

    charts[key] = new window.Chart(ctx, {
      type,
      data: {
        labels: labels.length ? labels : ["No data"],
        datasets: [
          {
            label: labelText,
            data: counts.length ? counts : [0],
            borderWidth: 2,
            tension: 0.25,
          },
        ],
      },
      options: {
        responsive: true,
        plugins: {
          legend: { display: type === "doughnut" },
        },
        scales:
          type === "doughnut"
            ? {}
            : {
                y: {
                  beginAtZero: true,
                  ticks: { precision: 0 },
                },
              },
      },
    });
  }

  async function loadAnalytics(shortID, activeButton) {
    activeShortID = shortID;

    document
      .querySelectorAll(".link-item-btn.is-active")
      .forEach((btn) => btn.classList.remove("is-active"));
    if (activeButton) activeButton.classList.add("is-active");

    selectedTitleEl.textContent = `/${shortID}`;
    selectedUrlEl.textContent = "Loading analytics…";
    chartsContainerEl.hidden = true;
    linkActionsEl.hidden = false;
    copyLinkBtn.textContent = "Copy";

    try {
      const data = await apiFetch(
        `/api/links/${encodeURIComponent(shortID)}/analytics`,
      );
      // Guard against stale responses if the user switched links mid-request
      if (!data || activeShortID !== shortID) return;

      const overTime = data.overTime || data.overTimes || [];
      const platforms = data.platforms || [];
      const countries = data.countries || [];

      selectedUrlEl.textContent = data.link
        ? `Redirects to ${data.link.original_url}`
        : "";
      chartsContainerEl.hidden = false;

      renderChart(
        "overTime",
        "overTimeChart",
        "line",
        overTime.map((row) => row.date),
        overTime.map((row) => row.count),
        "Clicks",
      );

      renderChart(
        "platform",
        "platformChart",
        "doughnut",
        platforms.map((row) => row.platform),
        platforms.map((row) => row.count),
        "Clicks",
      );

      renderChart(
        "country",
        "countryChart",
        "bar",
        countries.map((row) => row.country),
        countries.map((row) => row.count),
        "Clicks",
      );
    } catch (error) {
      if (activeShortID !== shortID) return;
      console.error("Failed to load analytics:", error);
      selectedUrlEl.textContent = error.message || "Could not load analytics.";
    }
  }

  async function handleCopy() {
    if (!activeShortID) return;
    const fullShortUrl = `${window.location.origin}/${activeShortID}`;

    try {
      await navigator.clipboard.writeText(fullShortUrl);
      copyLinkBtn.textContent = "Copied!";
      clearTimeout(copyResetTimer);
      copyResetTimer = setTimeout(() => {
        copyLinkBtn.textContent = "Copy";
      }, 1500);
    } catch (error) {
      console.error("Clipboard copy failed:", error);
      setStatus("Could not copy automatically. Copy the link manually.");
    }
  }

  async function handleDelete() {
    if (!activeShortID) return;
    const targetID = activeShortID;

    const confirmed = window.confirm(
      `Delete /${targetID}? This will permanently remove the link and all its click analytics.`,
    );
    if (!confirmed) return;

    deleteLinkBtn.disabled = true;
    deleteLinkBtn.textContent = "Deleting…";

    try {
      await apiFetch(`/api/links/${encodeURIComponent(targetID)}`, {
        method: "DELETE",
      });

      const deletedBtn = linksListEl.querySelector(
        `[data-short-id="${CSS.escape(targetID)}"]`,
      );
      if (deletedBtn && deletedBtn.parentElement) {
        deletedBtn.parentElement.remove();
      }

      const nextBtn = linksListEl.querySelector(".link-item-btn");
      if (nextBtn) {
        loadAnalytics(nextBtn.dataset.shortId, nextBtn);
      } else {
        clearSelection();
        setStatus(
          "You haven't created any links yet. Head to Converter to make one.",
        );
      }
    } catch (error) {
      console.error("Failed to delete link:", error);
      setStatus(error.message || "Could not delete link. Please try again.");
    } finally {
      deleteLinkBtn.disabled = false;
      deleteLinkBtn.textContent = "Delete";
    }
  }

  async function loadLinks() {
    setStatus("Loading your links…");
    linksListEl.replaceChildren();
    clearSelection();

    try {
      const links = await apiFetch("/api/links");
      if (!links) return;

      if (links.length === 0) {
        setStatus(
          "You haven't created any links yet. Head to Converter to make one.",
        );
        return;
      }

      setStatus("");

      links.forEach((link, index) => {
        const li = document.createElement("li");
        const button = make("button", "link-item-btn");
        button.type = "button";
        button.dataset.shortId = link.short_id;

        button.append(
          make("span", "link-item-short", `/${link.short_id}`),
          make("span", "link-item-url", link.original_url),
        );

        button.addEventListener("click", () =>
          loadAnalytics(link.short_id, button),
        );
        li.append(button);
        linksListEl.append(li);

        if (index === 0) {
          loadAnalytics(link.short_id, button);
        }
      });
    } catch (error) {
      console.error("Failed to load links:", error);
      setStatus("Couldn't load your links. Please refresh and try again.");
    }
  }

  copyLinkBtn.addEventListener("click", handleCopy);
  deleteLinkBtn.addEventListener("click", handleDelete);

  window.addEventListener("notbitly:auth-change", (event) => {
    if (event.detail && event.detail.signedIn) {
      loadLinks();
    } else {
      resetDashboard();
    }
  });

  if (window.NotBitlyAuth && window.NotBitlyAuth.getIdToken()) {
    loadLinks();
  }
})();
