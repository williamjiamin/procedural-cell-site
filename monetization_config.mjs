/** An explicit caller-supplied setting. This module never reads globals or loads ads. */
export function resolveAdSenseClient(env, consentGranted) {
  if (consentGranted !== true || !env || typeof env !== "object") return null;
  const client = Object.hasOwn(env, "ADSENSE_CLIENT") ? env.ADSENSE_CLIENT : undefined;
  if (typeof client !== "string" || client.length !== 23 || !/^ca-pub-[0-9]{16}$/.test(client)) {
    return null;
  }
  return /^ca-pub-0{16}$/.test(client) ? null : client;
}

/** Use only the disclosure that matches a known relationship. */
export function wishlistDisclosure(relationship) {
  if (relationship === "owned") return "This is our game. This is not an affiliate link.";
  if (relationship === "affiliate") return "We may earn a commission if you buy through this link.";
  return null;
}

const relationship = "owned";
export const STEAM_WISHLIST_CTA = Object.freeze({
  url: "https://store.steampowered.com/app/5658080",
  label: "Wishlist Game of All Games — Universe-in-Cell Stage",
  relationship,
  disclosure: wishlistDisclosure(relationship),
  status: "hold",
});
