// Bundles the extension + the core in ../src into out/extension.js.
// The extension host cannot rely on Node's type stripping, so everything is
// bundled; `vscode` stays external (provided by the host).
// @vscode/vscode-languagedetection (the code-language model) also stays
// external: its TF model files are read from disk at runtime and are not
// shipped in the .vsix — language detection degrades gracefully there (bare
// fences) until the extension ships the model files. The CLI has the real
// package in node_modules.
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
