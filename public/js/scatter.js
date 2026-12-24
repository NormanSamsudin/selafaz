// Moves the cards on the wall: dealing, gathering, and growing one into the opened wish.
// Where each card rests is in app.css. Guests who ask for less motion see no movement at all.

const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const SETTLE = "cubic-bezier(0.16, 1, 0.3, 1)";
const LEAVE = "cubic-bezier(0.5, 0, 0.2, 1)";
const PUSH = 28;

const centre = (element) => {
  const { left, top, width, height } = element.getBoundingClientRect();
  return { x: left + width / 2, y: top + height / 2 };
};

const onScreen = (list) =>
  [...list.children].filter((card) => {
    const { top, bottom } = card.getBoundingClientRect();
    return bottom > 0 && top < innerHeight;
  });

/** A loose pile, two thirds of the way down the screen. */
function pile(list, card, index) {
  const from = centre(card);
  const x = centre(list).x - from.x;
  const y = innerHeight * 0.66 - from.y;
  const rest = getComputedStyle(card).transform;
  return `translate(${x}px, ${y}px) ${rest === "none" ? "" : rest} rotate(${((index * 37) % 25) - 12}deg) scale(0.86)`;
}

export function deal(list) {
  if (calm()) return;
  onScreen(list).forEach((card, i) =>
    card.animate([{ transform: pile(list, card, i) }, { transform: getComputedStyle(card).transform }], {
      duration: 900,
      delay: 120 + i * 80,
      easing: SETTLE,
      fill: "backwards",
    }),
  );
}

export async function gather(list) {
  if (calm()) return;
  const moves = onScreen(list).map((card, i) =>
    card.animate([{ transform: getComputedStyle(card).transform }, { transform: pile(list, card, i) }], {
      duration: 380,
      delay: i * 25,
      easing: LEAVE,
      fill: "forwards",
    }),
  );
  await Promise.allSettled(moves.map((move) => move.finished));
}

/** Lets each petal fall past the bottom of the screen once. */
export function dropPetals(petals) {
  if (calm()) return petals.remove();
  const falls = [...petals.children].map((petal, i) => {
    const side = i % 2 ? 1 : -1;
    const at = (x, part, turn) => ({
      transform: `translate(${side * x}px, ${part * (innerHeight + 90)}px) rotate(${side * turn}deg)`,
    });
    return petal.animate([at(0, 0, 0), at(34, 0.33, 130), at(-16, 0.67, 220), at(24, 1, 360)], {
      duration: 3200 + ((i * 431) % 1500),
      delay: (i * 277) % 1100,
    }).finished;
  });
  Promise.allSettled(falls).then(() => petals.remove());
}

/** The cards around the opened one move aside, and come back when `opened` is null. */
export function makeRoom(list, opened) {
  const middle = opened && centre(opened);
  for (const card of list.children) {
    const from = centre(card);
    const [x, y] = middle && card !== opened ? [from.x - middle.x, from.y - middle.y] : [0, 0];
    const distance = Math.hypot(x, y) || 1;
    card.style.setProperty("--push-x", `${(x / distance) * PUSH}px`);
    card.style.setProperty("--push-y", `${(y / distance) * PUSH}px`);
  }
}

function asCard(sheet, card) {
  if (!card) return { transform: "translateY(24px)", opacity: 0 };
  const from = centre(card);
  const to = centre(sheet);
  const turn = getComputedStyle(card).getPropertyValue("--turn") || "0deg";
  return {
    transform: `translate(${from.x - to.x}px, ${from.y - to.y}px) rotate(${turn}) scale(${card.offsetWidth / sheet.offsetWidth})`,
    opacity: 1,
  };
}

/** `card` is where the wish lies on the wall. It can be missing when the guest came by a link. */
export function lift(sheet, scrim, card) {
  if (calm()) return;
  sheet.animate([asCard(sheet, card), { transform: "none", opacity: 1 }], { duration: 560, easing: SETTLE });
  scrim.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 280 });
}

export async function putBack(sheet, scrim, card) {
  if (calm()) return;
  scrim.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 300, fill: "forwards" });
  await sheet
    .animate([{ transform: "none", opacity: 1 }, asCard(sheet, card)], { duration: 340, easing: LEAVE, fill: "forwards" })
    .finished.catch(() => {});
}
