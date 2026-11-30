/**
 * Builds the two splash sources used by @capacitor/assets.
 *
 * The symbol in the previous source filled only ~10% of a 2732px canvas, so the
 * launch screen showed a tiny bolt. Here the full wordmark is centred at 26% of
 * the canvas width: after CENTER_CROP on a tall phone it reads at roughly 58% of
 * the screen width, matching the in-app splash.
 *
 * Run: node scripts/make-splash.cjs && npx capacitor-assets generate --android
 */
const path = require("node:path");
const sharp = require(path.join(
  __dirname,
  "..",
  "node_modules",
  "@capacitor",
  "assets",
  "node_modules",
  "sharp",
));

const SIZE = 2732;
// 45% of the canvas width. @capacitor/assets fits the square source to the
// screen width, so the launch logo lands at the same 176px (w-44) the in-app
// splash uses — the native-to-React handoff is invisible.
const LOGO_FRACTION = 0.45;

async function splash({ logo, background, out }) {
  const logoWidth = Math.round(SIZE * LOGO_FRACTION);
  const resized = await sharp(path.join(__dirname, "..", logo))
    .resize({ width: logoWidth })
    .png()
    .toBuffer();
  const { height } = await sharp(resized).metadata();

  await sharp({
    create: {
      width: SIZE,
      height: SIZE,
      channels: 4,
      background,
    },
  })
    .composite([
      {
        input: resized,
        left: Math.round((SIZE - logoWidth) / 2),
        top: Math.round((SIZE - height) / 2),
      },
    ])
    .png()
    .toFile(path.join(__dirname, "..", out));

  console.log(`${out}: ${logoWidth}x${height} logo on ${SIZE}x${SIZE}`);
}

(async () => {
  await splash({
    logo: "src/assets/bijli-logo.png",
    background: { r: 255, g: 255, b: 255, alpha: 1 },
    out: "assets/splash.png",
  });
  await splash({
    logo: "src/assets/bijli-logo-light.png",
    background: { r: 0, g: 0, b: 0, alpha: 1 },
    out: "assets/splash-dark.png",
  });
})();
