// Loads .md files as their raw text everywhere. Without this, Bun's dev
// server turns imported .md into HTML while `bun build` keeps it as text,
// and the docs pages expect the raw markdown.
import type { BunPlugin } from "bun";

const mdText: BunPlugin = {
  name: "md-as-text",
  setup(build) {
    build.onLoad({ filter: /\.md$/ }, async ({ path }) => ({
      contents: `export default ${JSON.stringify(await Bun.file(path).text())};`,
      loader: "js",
    }));
  },
};

export default mdText;
