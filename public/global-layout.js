const IONICONS_BASE = "https://unpkg.com/ionicons@5.5.2/dist/ionicons/";

// Scripts inside innerHTML never run, so the icon library is added to the page directly.
function loadIonicons() {
  if (document.querySelector("script[data-ionicons]")) return;

  const modern = document.createElement("script");
  modern.type = "module";
  modern.src = IONICONS_BASE + "ionicons.esm.js";
  modern.dataset.ionicons = "";

  const legacy = document.createElement("script");
  legacy.noModule = true;
  legacy.src = IONICONS_BASE + "ionicons.js";
  legacy.dataset.ionicons = "";

  document.head.append(modern, legacy);
}

function currentPath() {
  const path = location.pathname.replace(/\.html$/, "").replace(/\/+$/, "");
  if (path === "" || path === "/index") return "/";
  return path;
}

class mainHeader extends HTMLElement {
  connectedCallback() {
    const here = currentPath();
    const links = [
      ["/", "Home"],
      ["/converter", "Converter"],
      ["/about", "About"],
      ["/dashboard", "Dashboard"],
    ];

    const items = links
      .map(([href, label]) => {
        const current = href === here ? ' aria-current="page"' : "";
        return `<a href="${href}"${current}>${label}</a>`;
      })
      .join("");

    this.innerHTML = `
      <header class="site-header">
        <a class="brand" href="/">
          <span class="brand-mark" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"
              stroke-linecap="round" stroke-linejoin="round">
              <path d="M10 13.5a4.5 4.5 0 0 0 6.36 0l3-3a4.5 4.5 0 0 0-6.36-6.36l-1.2 1.2"/>
              <path d="M14 10.5a4.5 4.5 0 0 0-6.36 0l-3 3a4.5 4.5 0 0 0 6.36 6.36l1.2-1.2"/>
            </svg>
          </span>
          NotBitly
        </a>
        <nav aria-label="Main">${items}</nav>
        <div class="auth-slot" id="authSlot"></div>
      </header>
    `;
  }
}

class mainFooter extends HTMLElement {
  connectedCallback() {
    loadIonicons();

    this.innerHTML = `
      <footer class="site-footer">
        <p class="copyright">Made with ❤️ in Nepal.</p>
        <ul class="social">
          <li>
            <a href="https://www.linkedin.com/in/anup-khatri-a0a3a230a/">
              <ion-icon name="logo-linkedin" aria-hidden="true"></ion-icon>LinkedIn
            </a>
          </li>
          <li>
            <a href="https://github.com/buntai-fries">
              <ion-icon name="logo-github" aria-hidden="true"></ion-icon>GitHub
            </a>
          </li>
        </ul>
      </footer>
    `;
  }
}

customElements.define("main-footer", mainFooter);
customElements.define("main-header", mainHeader);
