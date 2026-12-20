import * as esbuild from "esbuild";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";

const watch = process.argv.includes("--watch");
const prod = process.argv.includes("--prod");

rmSync("dist", { recursive: true, force: true });
mkdirSync("dist", { recursive: true });
cpSync("public", "dist", { recursive: true });

const options = {
  entryPoints: {
    "background": "src/background/index.ts",
    "content-main": "src/content/main-world.ts",
    "content-isolated": "src/content/isolated.ts",
    "viewer": "src/viewer/index.ts"
  },
  bundle: true,
  format: "iife",
  target: "chrome120",
  outdir: "dist",
  minify: prod,
  sourcemap: !prod
};

function buildFirefoxDist() {
  rmSync("dist-firefox", { recursive: true, force: true });
  cpSync("dist", "dist-firefox", { recursive: true });
  const manifest = JSON.parse(readFileSync("dist-firefox/manifest.json", "utf8"));
  manifest.permissions = (manifest.permissions || []).filter((p) => p !== "sidePanel");
  delete manifest.side_panel;
  manifest.background = { scripts: ["background.js"] };
  manifest.browser_specific_settings = {
    gecko: { id: "x-media-vault@local", strict_min_version: "142.0" },
    gecko_android: { strict_min_version: "142.0" }
  };
  writeFileSync("dist-firefox/manifest.json", JSON.stringify(manifest, null, 2));
}

if (watch) {
  const ctx = await esbuild.context(options);
  await ctx.watch();
  console.log("Watching for changes...");
} else {
  await esbuild.build(options);
  buildFirefoxDist();
  console.log(`Build complete (${prod ? "prod" : "dev"}): dist/ and dist-firefox/`);
}
