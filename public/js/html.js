const escapes = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

class Html {
  constructor(text) {
    this.text = text;
  }
  toString() {
    return this.text;
  }
}

/** Marks markup that we wrote ourselves as safe to insert. Never pass it anything a guest typed. */
export const raw = (text) => new Html(text);

const render = (value) => {
  if (value === null || value === undefined || value === false) return "";
  if (Array.isArray(value)) return value.map(render).join("");
  return value instanceof Html ? value.text : String(value).replace(/[&<>"']/g, (c) => escapes[c]);
};

/** Template tag that escapes every inserted value unless it is markup from html or raw. */
export const html = (strings, ...values) =>
  new Html(strings.reduce((text, part, i) => text + render(values[i - 1]) + part));

const line = (paths) =>
  raw(
    `<svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`,
  );

export const icons = {
  back: line('<path d="M15 5l-7 7 7 7"/>'),
  close: line('<path d="M6 6l12 12M18 6L6 18"/>'),
  shuffle: line(
    '<path d="M3 7h3.500c5 0 6 10 11 10H21"/><path d="M18 14l3 3-3 3"/><path d="M3 17h3.500c1.700 0 2.900-1.200 3.900-2.800M13.600 9.800C14.600 8.200 15.800 7 17.500 7H21"/><path d="M18 4l3 3-3 3"/>',
  ),
  camera: line('<rect x="3" y="6.5" width="12.5" height="11" rx="2.5"/><path d="M15.5 11l5.5-3v8l-5.5-3"/>'),
  photo: line('<rect x="3" y="4.500" width="18" height="15" rx="2.500"/><circle cx="8.500" cy="10" r="1.500"/><path d="M4 17.500l5-4.500 3.500 3 3.500-3.500 4.500 4.500"/>'),
  upload: line('<path d="M12 16V5"/><path d="M7.500 9.500L12 5l4.500 4.500"/><path d="M4 16v3h16v-3"/>'),
  flip: line(
    '<path d="M4 10a8 8 0 0 1 14-3.500L20 9"/><path d="M20 4v5h-5"/><path d="M20 14a8 8 0 0 1-14 3.500L4 15"/><path d="M4 20v-5h5"/>',
  ),
  play: raw(
    '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M7 4.500v15l12.500-7.500z"/></svg>',
  ),
};
