// Static production build of the website into dist/, for Cloudflare Workers.
// `bun build` on the command line cannot load the Tailwind plugin, so the
// build runs through Bun.build instead.
import { rm } from "node:fs/promises";
import tailwind from "bun-plugin-tailwind";
import mdText from "./md-text";

await rm("dist", { recursive: true, force: true });

const result = await Bun.build({
  entrypoints: ["./src/index.html"],
  outdir: "./dist",
  plugins: [tailwind, mdText],
  target: "browser",
  minify: true,
  sourcemap: "linked", // the code is open source anyway
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  env: "BUN_PUBLIC_*",
});

if (!result.success) {
  for (const log of result.logs) console.error(log);
  process.exit(1);
}

for (const output of result.outputs) {
  console.log(`${output.path.replace(process.cwd(), ".")}  ${(output.size / 1024).toFixed(1)} KB`);
}
