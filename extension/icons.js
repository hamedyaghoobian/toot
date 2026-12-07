// One small line-icon set (24px grid, 1.75 stroke, round joins), used everywhere.
// Paths are constants, so building them with innerHTML is safe.

const PATHS = {
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>',
  refresh: '<path d="M20 12a8 8 0 1 1-2.35-5.65"/><path d="M20 4.5V9h-4.5"/>',
  sliders: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  laptop: '<rect x="4.5" y="5" width="15" height="10.5" rx="1.5"/><path d="M2.5 19h19"/>',
  trash: '<path d="M4.5 7h15M10 11v5.5M14 11v5.5M6.5 7l.8 11.2a1.5 1.5 0 0 0 1.5 1.3h6.4a1.5 1.5 0 0 0 1.5-1.3L17.5 7M9.5 7V5a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v2"/>',
  pin: '<path d="M12 16.5V21"/><path d="M8.5 4h7l-.8 5.5 2.8 3.5v1.5h-11V13l2.8-3.5z"/>',
  lock: '<rect x="5" y="10.5" width="14" height="9.5" rx="2"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/>',
  cloudOff: '<path d="M7 18h10.5a3.5 3.5 0 0 0 1-6.85A5.5 5.5 0 0 0 8.2 9.3 4.5 4.5 0 0 0 7 18z"/><path d="m4 4 16 16"/>',
  devices: '<rect x="3" y="5" width="13" height="9.5" rx="1.5"/><path d="M2 18h10"/><rect x="17" y="9" width="5" height="10" rx="1.2"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.75"/>',
  eyeOff: '<path d="M10 5.7a8.7 8.7 0 0 1 2-.2c6 0 9.5 6.5 9.5 6.5a16 16 0 0 1-2.4 3.2M6.4 6.9C3.9 8.6 2.5 12 2.5 12s3.5 6.5 9.5 6.5a8.6 8.6 0 0 0 4.3-1.1"/><path d="M9.9 9.9a2.75 2.75 0 0 0 3.9 3.9"/><path d="m3 3 18 18"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="m11 12 8.5-8.5M16 7l2.5 2.5M18.5 4.5 21 7"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.66 0l3.17-3.17a4 4 0 0 0-5.66-5.66L12 6.34"/><path d="M14 10a4 4 0 0 0-5.66 0L5.17 13.17a4 4 0 0 0 5.66 5.66L12 17.66"/>',
  arrowUpRight: '<path d="M7 17 17 7M8.5 7H17v8.5"/>',
};

export function icon(name, size = 16) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", size);
  svg.setAttribute("height", size);
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.75");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("icon");
  svg.innerHTML = PATHS[name] ?? "";
  return svg;
}

/** Replace every <i data-icon="name" data-size="16"> placeholder with its SVG. */
export function hydrateIcons(root = document) {
  for (const ph of root.querySelectorAll("i[data-icon]")) {
    ph.replaceWith(icon(ph.dataset.icon, Number(ph.dataset.size) || 16));
  }
}
