// Service host only. Ordinary clients never load this file.
(function __lt_foundation_host_boot() {
  const K = window.LT && LT.Kernel;
  if (!K || !K.boot || K.boot.__fdn) return;
  const orig = K.boot.bind(K);
  async function boot(identity, core) {
    const k = await orig(identity, core);
    if (window.LT.Groups && !k.groups) {
      window.LT.Groups.mount(k);
      if (k.groups && k.groups.ready) await k.groups.ready;
    }
    if (window.LT.Procedures) window.LT.Procedures.mount(k);
    if (window.LT.Desk && !k._desk) {
      k._desk = window.LT.Desk.mount(k);
      if (k._desk && k._desk.ready) await k._desk.ready;
    }
    return k;
  }
  boot.__fdn = true;
  K.boot = boot;
})();
