// Bundles the extension + the zero-dep core in ../src into out/extension.js.
// The extension host cannot rely on Node's type stripping, so everything is
// bundled; `vscode` stays external (provided by the host).
const esbuild = require("esbuild");

const watch = process.argv.includes("--watch");

const options = {
  entryPoints: ["src/extension.ts"],
  bundle: true,
  platform: "node",
  target: "node22",
  outfile: "out/extension.js",
  external: ["vscode"],
  sourcemap: true,
  logLevel: "info",
};

if (watch) {
  esbuild.context(options).then((ctx) => ctx.watch()).catch(() => process.exit(1));
} else {
  esbuild.build(options).catch(() => process.exit(1));
}
