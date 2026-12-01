import POSTERS from 'virtual:posters';   // finds public/brand/1, 2 and 3, whatever their image type (see vite.config.js)

/**
 * Home screen slideshow. Change the pictures and timings here; nothing else needs editing.
 *
 * seconds   How long the picture stays fully on screen. The transition time is extra.
 * enter     How the picture arrives: 'silk', 'facets', 'dust' or 'fade'.
 * sparkles  Optional, up to 5 glints on jewels or gold: [across, down], each from 0 to 1, measured from the top
 *           left of the picture. 'facets' opens from the first one. Update these if you replace the picture.
 *
 * To replace a picture, delete the old file in public/brand and add the new one with the same name (1, 2 or 3).
 * It can be .jpg, .jpeg, .png, .webp or .avif. Use 3:4 portraits (e.g. 900 x 1200), as other shapes are trimmed to
 * fit. Keep text 4% away from the edges.
 */
export const SLIDES = [
  {
    src: POSTERS[1], seconds: 3, enter: 'dust',
    alt: 'How much can you save on making charges? Dice totals from 2 to 11 get 20% to 37% off. Double 6 jackpot: 40% off. T&C apply.',
    sparkles: [[0.785, 0.203], [0.493, 0.305], [0.753, 0.664], [0.246, 0.803]]
  },
  {
    src: POSTERS[2], seconds: 3, enter: 'silk',
    alt: 'This December, luck is on your side. Every combination comes with an offer worth discovering. Valid from 1st to 31st December.',
    sparkles: [[0.678, 0.452], [0.359, 0.51], [0.748, 0.43], [0.378, 0.618], [0.497, 0.411]]
  },
  {
    src: POSTERS[3], seconds: 5, enter: 'facets',
    alt: 'Every roll has a reward. Two golden dice, and a surprise waiting with every roll. MK Jewels.',
    sparkles: [[0.667, 0.576], [0.535, 0.669], [0.416, 0.272], [0.389, 0.386]]
  }
];

/** Length of each transition, in seconds. */
export const TRANSITION_SECONDS = 1.6;
