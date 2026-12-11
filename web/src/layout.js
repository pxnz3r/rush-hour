// Where everything stands, in metres. x = right, y = up, z = toward the camera.
// The floor is centred on the origin: x -15..15, z -10..10.
// main.js reads this to place grey placeholder boxes; the final look reuses the same numbers.

const SHELF_X = [-9, -4.5, 0, 4.5];
const SHELF_Z = [-6, -1];

// Eight shelf islands: slot i belongs to the i-th product in the hello message.
const shelves = [];
for (const z of SHELF_Z) {
  for (const x of SHELF_X) shelves.push({ pos: [x, 0, z], size: [3, 1.6, 1.2] });
}

export const layout = {
  floor: { size: [30, 20] },
  shelves,
  // Payment gate: an arch customers pass through after the shelves.
  paymentGate: { pos: [8, 0, 6], size: [4, 3, 0.6] },
  // Three packing benches, one per station semaphore permit.
  benches: [
    { pos: [12, 0, -6], size: [2.4, 1, 1.4] },
    { pos: [12, 0, -2], size: [2.4, 1, 1.4] },
    { pos: [12, 0, 2], size: [2.4, 1, 1.4] },
  ],
  // The wait line: packers queued on the semaphore stand here, one slot every `step` metres.
  waitLine: { start: [8.5, 0, -7.5], dir: [0, 0, 1], step: 0.9, maxVisible: 8 },
  dispatchDock: { pos: [13.5, 0, 7], size: [3, 1.2, 2.5] },
  entrance: { pos: [-15, 0, 7], size: [0.4, 3, 4] },
};
