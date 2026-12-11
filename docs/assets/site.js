// Progressive enhancement only: every page works without this script.
// 1. A copy button on each command block. 2. The current section highlighted in "On this page".

const timers = new WeakMap();
let lastMessage = "";

function report(button, tip, ok) {
  clearTimeout(timers.get(button));
  button.removeAttribute("data-copied");
  button.removeAttribute("data-failed");
  tip.textContent = "";
  let message = ok ? "Copied" : "Copy failed";
  // VoiceOver skips a message identical to the previous one: a no-break space makes it differ.
  if (message === lastMessage) message += " ";
  lastMessage = message;
  button.setAttribute(ok ? "data-copied" : "data-failed", "");
  requestAnimationFrame(() => {
    tip.textContent = message;
  });
  timers.set(
    button,
    setTimeout(() => {
      button.removeAttribute("data-copied");
      button.removeAttribute("data-failed");
      tip.textContent = "";
    }, 2000),
  );
}

// The text to copy: the commands only, without prompts or comments.
function textOf(pre) {
  const clone = pre.cloneNode(true);
  for (const el of clone.querySelectorAll(".prompt, .cm")) el.remove();
  return clone.textContent
    .split("\n")
    .map((line) => line.trimEnd())
    .filter((line) => line.length > 0)
    .join("\n");
}

async function copy(button, tip, pre) {
  try {
    await navigator.clipboard.writeText(textOf(pre));
    report(button, tip, true);
  } catch {
    report(button, tip, false);
  }
}

function addCopyButtons() {
  for (const block of document.querySelectorAll(".code[data-copy]")) {
    const pre = block.querySelector("pre");
    if (!pre) continue;
    const wrap = document.createElement("span");
    wrap.className = "copy";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "copy-button";
    button.textContent = "Copy";
    button.setAttribute("aria-label", block.dataset.copy || "Copy the commands");
    const tip = document.createElement("span");
    tip.className = "copy-tip";
    tip.setAttribute("role", "status");
    button.addEventListener("click", () => copy(button, tip, pre));
    wrap.append(button, tip);
    block.append(wrap);
  }
}

function trackSections() {
  const toc = document.querySelector(".toc");
  if (!toc) return;
  const links = [...toc.querySelectorAll('a[href^="#"]')];
  const mark = (current) => {
    for (const link of links) {
      if (link === current) link.setAttribute("aria-current", "true");
      else link.removeAttribute("aria-current");
    }
  };
  if (CSS.supports("scroll-target-group: auto")) {
    const sync = () => mark(toc.querySelector("a:target-current"));
    sync();
    document.addEventListener("scrollend", sync);
    return;
  }
  const byId = new Map(links.map((link) => [decodeURIComponent(link.hash.slice(1)), link]));
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const current = byId.get(entry.target.id);
        for (const link of links) link.classList.toggle("is-current", link === current);
        mark(current);
      }
    },
    { rootMargin: "-20% 0px -70% 0px", threshold: 0 },
  );
  for (const id of byId.keys()) {
    const section = document.getElementById(id);
    if (section) observer.observe(section);
  }
}

addCopyButtons();
trackSections();
