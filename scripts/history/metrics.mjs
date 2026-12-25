import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";

export const read = (path) => JSON.parse(readFileSync(path, "utf8"));
export function median(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  return (
    (sorted[Math.floor((sorted.length - 1) / 2)] +
      sorted[Math.floor(sorted.length / 2)]) /
    2
  );
}
export function metrics(prefix) {
  const result = {};
  const sizes = read(prefix + "size.json"),
    times = read(prefix + "time.json");
  assert.ok(Object.keys(sizes).length && Object.keys(times).length);
  for (const [name, value] of Object.entries(sizes))
    result["gzip / " + name] = value;
  for (const [name, value] of Object.entries(times))
    for (const key of ["median", "p95"])
      result["cpu / " + name + " / " + key] = value[key];
  if (existsSync(prefix + "startup.json")) {
    const rows = read(prefix + "startup.json");
    for (const screen of ["login", "dashboard", "board"]) {
      const values = rows
        .filter((r) => r.screen === screen)
        .map((r) => r.ms)
        .sort((a, b) => a - b);
      assert.equal(values.length, 20);
      result["startup / " + screen + " / median"] = median(values);
      result["startup / " + screen + " / p95"] = values[18];
    }
  }
  for (const [name, n] of Object.entries(result))
    assert.ok(Number.isFinite(n) && n > 0, name);
  return result;
}

export function references(history, pin) {
  const main = history.filter((r) => r.kind === "main");
  const fixed = main.find((r) => r.sha === pin);
  assert.ok(fixed, "Pinned main commit missing from history");
  const previous = main.at(-1);
  const release = main.find((r) => r.version === previous.version);
  const recent = main.slice(-10);
  const rolling = {};
  for (const key of Object.keys(previous.values)) {
    const samples = recent.map((r) => r.values[key]).filter(Number.isFinite);
    rolling[key] = median(samples);
  }
  return {
    previous: previous.values,
    recent: rolling,
    release: release.values,
    fixed: fixed.values,
  };
}

export function compare(samples, refs) {
  return Object.keys(samples[0]).map((name) => {
    const values = samples.map((s) => s[name]);
    assert.ok(values.every(Number.isFinite), name);
    const value = median(values);
    const size = name.startsWith("gzip");
    const [warn, limit] = size
      ? [5, 10]
      : name.startsWith("cpu")
        ? [10, 20]
        : [15, 25];
    const deltas = Object.values(refs).map((ref) =>
      ref[name] === undefined ? null : (100 * (value - ref[name])) / ref[name],
    );
    const breached = deltas.some((d) => d !== null && d > limit);
    const confirm = breached && !size && samples.length < 3;
    const fail = breached && !confirm;
    return {
      name,
      value,
      deltas,
      confirm,
      fail,
      warn: deltas.some((d) => d !== null && d > warn),
    };
  });
}
