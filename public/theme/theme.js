// The look of the site: pictures and the emblem each guest picks. Colours and fonts are in theme.css.
// To change theme, replace the files in this folder and keep the same exports.

const image = (name) => `/theme/flowers/${name}.svg`;

/** Guests pick one of these, and it is saved with their wish by its key. */
export const emblems = {
  hibiscus: { label: "Hibiscus", src: image("hibiscus") },
  daisy: { label: "Daisy", src: image("daisy") },
  cosmos: { label: "Cosmos", src: image("cosmos") },
  marigold: { label: "Marigold", src: image("marigold") },
  peony: { label: "Peony", src: image("peony") },
};
export const defaultEmblem = "hibiscus";
export const emblemHeading = "Pick your flower";
export const logo = image("hibiscus");

/** A wish saved under an older theme still gets a picture. */
export const emblemOf = (key) => emblems[key] ?? emblems[defaultEmblem];

// Each piece is [picture, left, top, width, height, rotation], on a screen 390 wide.
const pieces = {
  wall: [
    ["peony", -56, -30, 128, 128],
    ["cosmos", 327, -29, 118, 118],
    ["daisy", 282, -40, 80, 80],
  ],
  empty: [
    ["fern", -28, 215, 136, 230, 205],
    ["fern", 282, 210, 136, 230, 150],
    ["sprig", 64, 277, 113, 190, 188],
    ["sprig", 232, 282, 107, 180, 168],
    ["leaf", -40, 140, 105, 210, -120],
    ["leaf", 330, 105, 110, 220, 115],
    ["leaf", 162, 285, 75, 150, 182],
    ["peony", -45, -55, 230, 230, 10],
    ["cosmos", 238, -45, 200, 200, 20],
    ["daisy", 120, -60, 170, 170],
    ["marigold", -57, 130, 170, 170],
    ["hibiscus", 80, 75, 250, 250, -8],
    ["daisy", 287, 130, 130, 130, 10],
    ["peony", 265, 233, 130, 130, 30],
    ["cosmos", 35, 245, 120, 120],
    ["marigold", 189, 283, 78, 78],
  ],
  camera: [
    ["sprig", -45, 430, 131, 220, -28],
    ["peony", -40, 520, 140, 140],
    ["daisy", 293, 527, 130, 130],
  ],
  blocked: [
    ["fern", -11, 95, 142, 240, -40],
    ["fern", 259, 95, 142, 240, 40],
    ["leaf", 32, 185, 95, 190, -70],
    ["leaf", 262, 185, 95, 190, 70],
    ["cosmos", 60, 70, 270, 270],
  ],
  offline: [
    ["sprig", 43, 80, 154, 260, -30],
    ["sprig", 193, 80, 154, 260, 30],
    ["leaf", 152, 245, 85, 170, 180],
    ["daisy", 70, 75, 250, 250],
  ],
  thanks: [
    ["fern", -10, 65, 125, 210, -48],
    ["fern", 276, 65, 125, 210, 48],
    ["sprig", 54, 0, 113, 190, -22],
    ["sprig", 232, -3, 113, 190, 22],
    ["leaf", -2, 185, 85, 170, -75],
    ["leaf", 308, 185, 85, 170, 75],
    ["daisy", 139, 16, 112, 112],
    ["peony", 38, 80, 140, 140],
    ["marigold", 221, 88, 128, 128],
    ["cosmos", 16, 192, 112, 112],
    ["daisy", 268, 196, 108, 108, 10],
    ["marigold", 92, 260, 96, 96],
    ["peony", 200, 256, 112, 112, 20],
    ["hibiscus", 118, 142, 158, 158],
  ],
};

const draw = ([name, x, y, w, h, turn]) =>
  `<image href="${image(name)}" x="${x}" y="${y}" width="${w}" height="${h}"${
    turn ? ` transform="rotate(${turn} ${x + w / 2} ${y + h / 2})"` : ""
  }/>`;

const picture = (viewBox, fit, content) =>
  `<svg class="art" aria-hidden="true" viewBox="${viewBox}" preserveAspectRatio="${fit}">${content}</svg>`;

const scene = (name, viewBox, fit) => picture(viewBox, fit, pieces[name].map(draw).join(""));

// The two halves of each petal that falls when the wall opens.
const petalColours = [
  ["#5b2350", "#471a3f"],
  ["#b982a3", "#a46e90"],
  ["#ffffff", "#dcd8e6"],
  ["#d1c0d4", "#bda9c2"],
  ["#8f85b5", "#786e9f"],
];

const petal = (_, i) => {
  const [light, dark] = petalColours[i % petalColours.length];
  return `<svg style="left:${4 + i * 7.6}%" width="22" height="30" viewBox="0 0 22 30"><path d="M11 0C24 10 22 26 11 30C0 26 -2 10 11 0Z" fill="${light}"/><path d="M11 0C24 10 22 26 11 30Z" fill="${dark}"/></svg>`;
};

export const art = {
  petals: () => Array.from({ length: 12 }, petal).join(""),
  wall: () => scene("wall", "0 0 390 100", "xMidYMin meet"),
  empty: () => scene("empty", "0 0 390 470", "xMidYMin slice"),
  camera: () => scene("camera", "0 420 390 180", "xMidYMax slice"),
  blocked: () => scene("blocked", "0 50 390 340", "xMidYMid meet"),
  offline: () => scene("offline", "0 60 390 360", "xMidYMid meet"),
  /** The couple's bouquet, with the guest's own flower blooming in the middle. */
  thanks: (emblem) => {
    const flowers = pieces.thanks.slice(0, -1);
    const [, x, y, w, h] = pieces.thanks.at(-1);
    const isLeaf = ([name]) => !(name in emblems);
    return picture(
      "0 0 390 560",
      "xMidYMid meet",
      flowers.filter(isLeaf).map(draw).join("") +
        `<g stroke="#4b5c48" stroke-width="7" fill="none" stroke-linecap="round"><path d="M100 250Q170 380 215 545"/><path d="M290 250Q225 380 172 545"/><path d="M195 240V550"/><path d="M150 260Q190 400 232 535"/><path d="M245 260Q200 400 156 535"/></g>
        <path d="M66 312L195 372L324 312L228 482H162Z" fill="#FFFFFF"/><path d="M195 372L324 312L228 482H195Z" fill="#c3b9db"/><path d="M158 452H232L236 480H154Z" fill="#5b2350"/><path d="M195 466C165 440 140 452 146 470S178 484 195 466C225 440 250 452 244 470S212 484 195 466Z" fill="#471a3f"/><path d="M192 468L166 522L184 516L198 470L212 520L228 512L200 466Z" fill="#5b2350"/>` +
        flowers.filter((piece) => !isLeaf(piece)).map(draw).join("") +
        `<image class="bloom" href="${emblemOf(emblem).src}" x="${x}" y="${y}" width="${w}" height="${h}"/>`,
    );
  },
};
