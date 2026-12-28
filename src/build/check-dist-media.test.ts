import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
const {
  isDisallowedDistFile,
  checkDistMedia,
}: {
  isDisallowedDistFile: (relPath: string) => boolean;
  checkDistMedia: (distDir: string) => {
    ok: boolean;
    violations: string[];
    allowed: string[];
  };
} =
  // @ts-expect-error -- ESM build script sits outside tsconfig's src include/allowJs
  await import("../../scripts/check-dist-media.mjs");

function makeTempDist(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "exo-dist-media-"));
}

function writeTempFile(root: string, relPath: string, content = "x"): void {
  const fullPath = path.join(root, relPath);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, content);
}

test("isDisallowedDistFile permits only rmix-BAE's 4 hashed wav loops", () => {
  const allowedLoops = [
    "assets/bass-qxXicXKm.wav",
    "assets/drums-BAsmAmmS.wav",
    "assets/kick-DK6fn423.wav",
    "assets/snare-WLd4PnI-.wav",
    "./assets/bass-qxXicXKm.wav",
    "assets\\drums-BAsmAmmS.wav",
    "assets/KICK-1234abcd.WAV",
  ];

  for (const rel of allowedLoops) {
    assert.equal(isDisallowedDistFile(rel), false, `expected allowed: ${rel}`);
  }
});

test("isDisallowedDistFile rejects audio, video, ebook, and pdf files outside allowlist", () => {
  const disallowed = [
    "assets/bass-audiobook-ch1.wav",
    "assets/book.mp3",
    "audiobooks/ch1.m4b",
    "docs/paper.pdf",
    "books/novel.epub",
    "books/comic.cbz",
    "books/comic2.cbr",
    "books/kindle.mobi",
    "books/kindle2.azw",
    "books/kindle3.azw3",
    "assets/track.mid",
    "assets/track.midi",
    "assets/extra.wav",
    "assets/loop.ogg",
    "assets/loop.opus",
    "assets/loop.flac",
    "assets/loop.aac",
    "assets/loop.m4a",
    "assets/loop.aiff",
    "assets/loop.aif",
    "assets/loop.wma",
    "video/clip.mp4",
    "video/clip.m4v",
    "video/clip.mov",
    "video/clip.webm",
    "video/clip.mkv",
    "video/clip.avi",
    "video/clip.ogv",
    "video/clip.3gp",
    "nested/assets/bass-qxXicXKm.wav",
    "bass-qxXicXKm.wav",
    "docs\\PAPER.PDF",
    "./audiobooks/ch2.m4b",
  ];

  for (const rel of disallowed) {
    assert.equal(isDisallowedDistFile(rel), true, `expected rejected: ${rel}`);
  }
});

test("isDisallowedDistFile allows non-media build assets", () => {
  const nonMedia = [
    "index.html",
    "assets/index-abc12345.js",
    "assets/style-abc12345.css",
    "assets/font-abc12345.woff2",
    "assets/icon-abc12345.svg",
    "assets/thumb-abc12345.png",
    "assets/data-abc12345.json",
  ];

  for (const rel of nonMedia) {
    assert.equal(isDisallowedDistFile(rel), false, `expected non-media allowed: ${rel}`);
  }
});

test("checkDistMedia passes when temp dist has only non-media assets and allowlisted wav loops", () => {
  const tmpDir = makeTempDist();
  try {
    writeTempFile(tmpDir, "index.html", "<!doctype html>");
    writeTempFile(tmpDir, "assets/index-abc12345.js", "console.log(1);");
    writeTempFile(tmpDir, "assets/style-abc12345.css", "body{}");
    writeTempFile(tmpDir, "assets/bass-qxXicXKm.wav");
    writeTempFile(tmpDir, "assets/drums-BAsmAmmS.wav");
    writeTempFile(tmpDir, "assets/kick-DK6fn423.wav");
    writeTempFile(tmpDir, "assets/snare-WLd4PnI-.wav");

    const res = checkDistMedia(tmpDir);
    assert.equal(res.ok, true);
    assert.deepEqual(res.violations, []);
    assert.deepEqual(res.allowed, [
      "assets/bass-qxXicXKm.wav",
      "assets/drums-BAsmAmmS.wav",
      "assets/kick-DK6fn423.wav",
      "assets/snare-WLd4PnI-.wav",
    ]);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("checkDistMedia fails and reports every violation when disallowed media exists", () => {
  const tmpDir = makeTempDist();
  try {
    writeTempFile(tmpDir, "assets/bass-qxXicXKm.wav");
    writeTempFile(tmpDir, "assets/book.mp3");
    writeTempFile(tmpDir, "audiobooks/ch1.m4b");
    writeTempFile(tmpDir, "docs/paper.pdf");
    writeTempFile(tmpDir, "books/novel.epub");
    writeTempFile(tmpDir, "video/clip.mp4");

    const res = checkDistMedia(tmpDir);
    assert.equal(res.ok, false);
    assert.deepEqual(res.allowed, ["assets/bass-qxXicXKm.wav"]);
    assert.deepEqual(res.violations, [
      "assets/book.mp3",
      "audiobooks/ch1.m4b",
      "books/novel.epub",
      "docs/paper.pdf",
      "video/clip.mp4",
    ]);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("checkDistMedia fails cleanly when dist directory is missing", () => {
  const tmpDir = makeTempDist();
  const missingDir = path.join(tmpDir, "does-not-exist");
  try {
    const res = checkDistMedia(missingDir);
    assert.equal(res.ok, false);
    assert.equal(res.allowed.length, 0);
    assert.equal(res.violations.length, 1);
    assert.match(res.violations[0], /missing dist directory/i);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("checkDistMedia fails cleanly when dist directory is empty", () => {
  const emptyDir = makeTempDist();
  try {
    const res = checkDistMedia(emptyDir);
    assert.equal(res.ok, false);
    assert.equal(res.allowed.length, 0);
    assert.equal(res.violations.length, 1);
    assert.match(res.violations[0], /dist directory is empty/i);
  } finally {
    fs.rmSync(emptyDir, { recursive: true, force: true });
  }
});

test("checkDistMedia flags dangling symlinks with blocked media extensions", () => {
  const tmpDir = makeTempDist();
  try {
    writeTempFile(tmpDir, "index.html", "<!doctype html>");
    const linkDir = path.join(tmpDir, "audiobooks");
    fs.mkdirSync(linkDir, { recursive: true });
    fs.symlinkSync("/nonexistent/target.m4b", path.join(linkDir, "dangling.m4b"));

    const res = checkDistMedia(tmpDir);
    assert.equal(res.ok, false);
    assert.deepEqual(res.violations, ["audiobooks/dangling.m4b"]);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("check-dist-media CLI exits 1 on violations and 0 when clean", () => {
  const scriptPath = path.resolve(import.meta.dirname, "../../scripts/check-dist-media.mjs");
  const cleanDir = makeTempDist();
  const dirtyDir = makeTempDist();
  const emptyDir = makeTempDist();
  try {
    writeTempFile(cleanDir, "assets/bass-qxXicXKm.wav");
    writeTempFile(cleanDir, "assets/index-abc12345.js");

    const okRun = spawnSync(process.execPath, [scriptPath, cleanDir], { encoding: "utf8" });
    assert.equal(okRun.status, 0);
    assert.match(okRun.stdout, /1 allowlisted media file/);
    assert.match(okRun.stdout, /assets\/bass-qxXicXKm\.wav/);

    writeTempFile(dirtyDir, "audiobooks/ch1.m4b");
    const badRun = spawnSync(process.execPath, [scriptPath, dirtyDir], { encoding: "utf8" });
    assert.equal(badRun.status, 1);
    assert.match(badRun.stderr, /audiobooks\/ch1\.m4b/);

    const missingRun = spawnSync(process.execPath, [scriptPath, path.join(cleanDir, "missing")], {
      encoding: "utf8",
    });
    assert.equal(missingRun.status, 1);
    assert.match(missingRun.stderr, /missing dist directory/i);

    const emptyRun = spawnSync(process.execPath, [scriptPath, emptyDir], { encoding: "utf8" });
    assert.equal(emptyRun.status, 1);
    assert.match(emptyRun.stderr, /dist directory is empty/i);
  } finally {
    fs.rmSync(cleanDir, { recursive: true, force: true });
    fs.rmSync(dirtyDir, { recursive: true, force: true });
    fs.rmSync(emptyDir, { recursive: true, force: true });
  }
});
