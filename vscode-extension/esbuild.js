// Bundles the extension + the core in ../src into out/extension.js.
// The extension host cannot rely on Node's type stripping, so everything is
// bundled; `vscode` stays external (provided by the host).
// @vscode/vscode-languagedetection (the code-language model) also stays
// external, but it IS a declared runtime dependency: vsce packs its
// node_modules (incl. the TF model files, read from disk at runtime) into the
// .vsix, so the dynamic import in the core resolves inside the extension host
// and detection works there. If the package is ever missing, detection
// degrades gracefully (bare fences + one-time warning).
const esbuild = require("esbuild");

const watch = process.argv.includes("--watch");

const options = {
  entryPoints: ["src/extension.ts"],
  bundle: true,
  platform: "node",
  target: "node22",
  outfile: "out/extension.js",
  external: ["vscode", "@vscode/vscode-languagedetection"],
  sourcemap: true,
  logLevel: "info",
};

if (watch) {
  esbuild.context(options).then((ctx) => ctx.watch()).catch(() => process.exit(1));
} else {
  esbuild.build(options).catch(() => process.exit(1));
}
