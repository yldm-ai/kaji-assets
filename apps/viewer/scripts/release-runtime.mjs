import { execFileSync } from "node:child_process";
const [tag, option, ...extra] = process.argv.slice(2);
if (
  !/^runtime\/v[01]\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(tag) ||
  extra.length ||
  (option !== undefined && option !== "--push")
)
  throw new Error("Usage: pnpm studio:release runtime/vX.Y.Z [--push]");
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const head = git("rev-parse", "HEAD");
const ref = "refs/tags/" + tag;
if (
  git("status", "--porcelain") ||
  git("ls-remote", "origin", "refs/heads/main").split(/\s/)[0] !== head
)
  throw new Error("Release from a clean checkout of the current origin/main commit.");
if (git("ls-remote", "origin", ref) || git("tag", "--list", tag))
  throw new Error("Version already exists");
const runs = JSON.parse(
  execFileSync(
    "gh",
    [
      "run",
      "list",
      "--workflow",
      "deploy-viewer.yml",
      "--event",
      "push",
      "--branch",
      "main",
      "--commit",
      head,
      "--json",
      "conclusion,headSha",
      "--limit",
      "1",
    ],
    { encoding: "utf8" },
  ),
);
if (runs[0]?.headSha !== head || runs[0]?.conclusion !== "success")
  throw new Error("Wait for the main build and deployment to pass.");
execFileSync("go", ["test", "./..."], {
  cwd: "runtime",
  env: { ...process.env, GOWORK: "off" },
  stdio: "inherit",
});
console.log(option ? "Publishing" : "Dry run", tag, head);
execFileSync("git", ["push", ...(option ? [] : ["--dry-run"]), "origin", head + ":" + ref], {
  stdio: "inherit",
});
