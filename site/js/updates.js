(() => {
  const list = document.getElementById("update-list");
  const pager = document.getElementById("update-pager");
  if (!list || !pager) return;

  const items = [...list.querySelectorAll(".update")];
  const prev = pager.querySelector("[data-dir='-1']");
  const next = pager.querySelector("[data-dir='1']");
  const pageSize = 3;
  const pages = Math.max(1, Math.ceil(items.length / pageSize));
  let page = 0;

  function clamp(item) {
    const body = item.querySelector(".update__body");
    if (!body) return;
    const old = item.querySelector(".update__toggle");
    if (old) old.remove();
    body.classList.remove("is-clamped", "is-open");
    if (body.scrollHeight <= 220) return;
    body.classList.add("is-clamped");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "update__toggle";
    button.textContent = "Open";
    button.addEventListener("click", () => {
      const open = body.classList.toggle("is-open");
      body.classList.toggle("is-clamped", !open);
      button.textContent = open ? "Close" : "Open";
    });
    body.after(button);
  }

  function show() {
    const start = page * pageSize;
    items.forEach((item, i) => {
      const on = i >= start && i < start + pageSize;
      item.hidden = !on;
      if (on) clamp(item);
    });
    if (prev) prev.disabled = page <= 0;
    if (next) next.disabled = page >= pages - 1;
  }

  pager.addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (!button || button.disabled) return;
    page = Math.min(pages - 1, Math.max(0, page + Number(button.dataset.dir || 0)));
    show();
    list.scrollIntoView({ block: "start" });
  });

  show();
})();
