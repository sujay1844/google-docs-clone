const HUES = [255, 25, 150, 310, 65, 200, 350, 110]; // Neighbors in the list look different

export const cssColor = (color) => `oklch(0.55 0.17 ${HUES[color % HUES.length]})`;
