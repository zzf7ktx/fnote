import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const cacheDir = path.resolve("node_modules/.cache/fnote-tests");
const entryFiles = [
  "src/music/theory.ts",
  "src/music/repeats.ts",
  "src/music/practiceDrills.ts",
  "src/music/transpose.ts",
  "src/music/jianpu.ts",
  "src/music/fingerings.ts",
  "src/music/abcImporter.ts",
  "src/music/midiImporter.ts",
];

let exitCode = 0;

try {
  fs.rmSync(cacheDir, { recursive: true, force: true });
  fs.mkdirSync(cacheDir, { recursive: true });

  const compileRes = spawnSync(
    "pnpm",
    [
      "exec",
      "tsc",
      ...entryFiles,
      "--module",
      "commonjs",
      "--target",
      "es2020",
      "--esModuleInterop",
      "--moduleResolution",
      "node",
      "--skipLibCheck",
      "--outDir",
      cacheDir,
    ],
    {
      stdio: "inherit",
      shell: process.platform === "win32",
    }
  );

  if (compileRes.status !== 0) {
    exitCode = compileRes.status ?? 1;
  } else {
    const testRes = spawnSync("node", ["--test", "tests/music.test.mjs"], {
      stdio: "inherit",
      env: { ...process.env, FNOTE_TEST_OUT: cacheDir },
    });
    exitCode = testRes.status ?? 1;
  }
} finally {
  fs.rmSync(cacheDir, { recursive: true, force: true });
}

process.exit(exitCode);
