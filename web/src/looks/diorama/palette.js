// The fixed palette for the diorama look. The post pass (kit/post.js) snaps every pixel to one of these
// sRGB colours after an ordered dither: that snap is what makes the store read as a printed miniature.
// The shader array is sized from PALETTE_HEX.length, so entries can be added freely.
// Ramps are listed dark to light so a lit surface always has a neighbour to fall onto.

const PALETTE_HEX = [
  // paper and ink
  '#ffffff', '#f6f3ec', '#16151a', '#221f26',
  // store floor: warm grey terrazzo, lit to shadowed
  '#d9d2c4', '#c7bfb0', '#b2a998', '#9a917f', '#837a69', '#6b6355', '#554e43', '#40392f',
  // dark warm store floor and slab, with the lamp-pool ramp up to a warm tan (round 3)
  // (fine steps: a lamp pool fades through ~20 close browns instead of 4 hard rings)
  '#221d19', '#3a322a', '#433a30', '#4a4238', '#54473a', '#665443',
  '#2e2823', '#342c26', '#393028', '#3f342b', '#44382d', '#4a3c30', '#514133', '#584636', '#604b38', '#67503b',
  '#6e553e', '#775a40', '#806042', '#886544', '#916b46', '#9a7048', '#a3774c', '#ac7e51', '#b68455', '#bf8b5a', '#c8925e',
  // wall: night navy to slate
  '#151d33', '#1d2843', '#273555', '#334468', '#43577d', '#5b6f93',
  // mint brand tile (wainscot, staff tees)
  '#1f5f58', '#2b7d72', '#3aa190', '#62c2ad', '#a3e0cf',
  // shelving cream and steel
  '#eeeadf', '#dcd6c8', '#c1bbae', '#9fa3a6', '#7d8286', '#5c6166', '#3e4247',
  // asphalt yard
  '#2c2e31', '#38393c', '#46484a', '#5a5c5d',
  // cardboard, wood, bread crust
  '#f0d6a0', '#e0b56e', '#c98f48', '#a86d33', '#83501f', '#5e3714',
  // skin
  '#f4d5b8', '#e3b892', '#cf9a6f', '#b07a50', '#8a5a36', '#5f3b22',
  // hair
  '#2a211d', '#4a3426', '#7a5232', '#c89c5a',
  // customer shirts and liveries
  '#e8473c', '#b8302c', '#f28a2e', '#f5c93b', '#8cc63f', '#3d9e4f', '#2fa6b8', '#2f6fcf',
  '#6a4fc7', '#b14fb5', '#ef6aa0', '#8b5a3c',
  // hi-vis and hazard
  '#e9ff3a', '#c9e02a', '#ff8a1e', '#c4c9c9',
  // neon cores and their glow
  '#ff3d9a', '#ff9ccb', '#9a1d5c', '#38f0ff', '#b4fbff', '#137f94',
  '#ffb52e', '#ffe08a', '#8f5a10', '#46ff7a', '#b8ffcb', '#178a3f', '#ff3b30', '#ff9d94', '#8a1712',
  // produce and products
  '#3f6b22', '#5f8f2c', '#2e4a1a', '#ffcf3f', '#ff9f1c', '#e8e4d8', '#4a2a1c', '#6b3a24', '#7d1e2c',
  // glass and fridge light
  '#cfe9ef', '#9cc9d6', '#e9fbff',
];

export const PALETTE_RGB = PALETTE_HEX.map((hex) => {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
});

// Named colours used by the builders, so a material always starts on a palette entry.
export const C = {
  paper: '#ffffff', ink: '#16151a', inkSoft: '#221f26',
  // Round 5: floor and walls one ramp step lighter (critics r04: floor ~#2a2018 and walls ~#0e0e10 on screen).
  floorA: '#4a3c30', floorB: '#3f342b', floorGrout: '#2e2823', slabSide: '#5e3714', slabTop: '#83501f',
  wall: '#273555', wallMid: '#334468', wallLight: '#43577d', wallCap: '#c1bbae', wallSection: '#5c6166',
  mint: '#2b7d72', mintLight: '#3aa190', mintPale: '#a3e0cf', mintDeep: '#1f5f58',
  cream: '#eeeadf', creamDark: '#dcd6c8', steel: '#9fa3a6', steelDark: '#5c6166', steelDeep: '#3e4247',
  asphalt: '#38393c', asphaltDark: '#2c2e31', asphaltLight: '#46484a', kerb: '#9a917f',
  card: '#e0b56e', cardDark: '#c98f48', wood: '#a86d33', woodDark: '#83501f', woodDeep: '#5e3714', crust: '#c98f48',
  red: '#e8473c', redDark: '#b8302c', orange: '#f28a2e', yellow: '#f5c93b', lime: '#8cc63f', green: '#3d9e4f',
  teal: '#2fa6b8', blue: '#2f6fcf', violet: '#6a4fc7', purple: '#b14fb5', pink: '#ef6aa0', brown: '#8b5a3c',
  hivis: '#e9ff3a', hivisDark: '#c9e02a', hazard: '#ff8a1e', reflect: '#c4c9c9',
  neonPink: '#ff3d9a', neonCyan: '#38f0ff', neonAmber: '#ffb52e', neonGreen: '#46ff7a', neonRed: '#ff3b30',
  avocado: '#3f6b22', avocadoLight: '#5f8f2c', avocadoDark: '#2e4a1a', mango: '#ffcf3f', mangoBlush: '#ff9f1c',
  milk: '#e8e4d8', choc: '#4a2a1c', coffee: '#6b3a24', wine: '#7d1e2c',
  glass: '#cfe9ef', glassDeep: '#9cc9d6', fridgeLight: '#e9fbff',
};

// Thread colours: one per customer or worker thread, picked by a stable hash of the thread name.
const THREAD_COLOURS = [
  '#e8473c', '#f28a2e', '#f5c93b', '#8cc63f', '#3d9e4f', '#2fa6b8',
  '#2f6fcf', '#6a4fc7', '#b14fb5', '#ef6aa0', '#8b5a3c', '#62c2ad',
];

/** Stable 32-bit hash of a string (FNV-1a): the same name always gets the same colour. */
function hashString(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

export function threadColour(name) {
  return THREAD_COLOURS[hashString(String(name)) % THREAD_COLOURS.length];
}
