// Serve the pinned browser runtime from Pear's origin so module workers work in
// both Next hosts. Model weights and individual voices are fetched on demand.
import { cp, mkdir, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const web = fileURLToPath(new URL("../", import.meta.url));
const manifest = createRequire(import.meta.url).resolve(
  "phonon-tts/package.json",
);
const { version, files } = JSON.parse(await readFile(manifest, "utf8"));
const output = join(
  resolve(process.argv[2] ?? join(web, "public")),
  "narration",
);
const runtime = join(output, version);
await mkdir(runtime, { recursive: true });
for (const file of files) {
  if (file.endsWith(".d.ts")) continue;
  await cp(join(dirname(manifest), file), join(runtime, file), {
    recursive: true,
  });
}
if (output !== join(web, "public", "narration")) {
  for (const file of ["english-drifting.json", "credits.txt", "reader-highlight.css"]) {
    await cp(join(web, "public/narration", file), join(output, file));
  }
}
