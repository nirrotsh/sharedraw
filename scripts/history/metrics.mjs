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
export function syncLatency(samples) {
  assert.equal(samples.length, 20);
  assert.ok(samples.every((n) => Number.isFinite(n) && n > 0));
  const sorted = samples.slice().sort((a, b) => a - b);
  return { median: median(sorted), p95: sorted[18] };
}
export function metrics(prefix, control = false) {
  const result = {};
  const sizes = control ? {} : read(prefix + "size.json"),
    times = read(prefix + "time.json");
  assert.ok(
    (control || Object.keys(sizes).length) && Object.keys(times).length,
  );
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
  if (existsSync(prefix + "sync.json")) {
    for (const [key, value] of Object.entries(
      syncLatency(read(prefix + "sync.json")),
    ))
      result["sync / click to remote canvas / " + key] = value;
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

export function compare(samples, refs, controls = []) {
  return Object.keys(samples[0]).map((name) => {
    const singleBrowserSample =
      /^(startup|sync) /.test(name) &&
      controls.length &&
      !(name in controls[0]);
    const values = (singleBrowserSample ? samples.slice(0, 1) : samples).map(
      (s) => s[name],
    );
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
    const ratios =
      size || singleBrowserSample
        ? []
        : controls.map((s, i) => (100 * (values[i] - s[name])) / s[name]);
    assert.ok(ratios.every(Number.isFinite), name);
    const paired = ratios.length ? median(ratios) : null;
    const fail =
      breached &&
      !confirm &&
      (size || (ratios.length === 3 && ratios.every((delta) => delta > limit)));
    return {
      name,
      value,
      deltas,
      confirm,
      paired,
      fail,
      warn: deltas.some((d) => d !== null && d > warn),
    };
  });
}

export function sqliteMetrics(report) {
  const values = {};
  for (const phase of ["cold", "warm", "after flush"])
    for (const operation of ["pointers", "patch", "replay"])
      for (const counter of ["reads", "writes"]) {
        const n = report[phase]?.[operation]?.[counter];
        const key = ["sqlite", phase, operation, counter].join(" / ");
        assert.ok(Number.isSafeInteger(n) && n >= 0, key);
        values[key] = n;
      }
  return values;
}

export function applyBackfill(history, additions, run, environment) {
  for (const item of additions) {
    const row = history.find((r) => r.kind === "main" && r.sha === item.sha);
    if (item.kind === "main") {
      if (!row) history.push(item);
      continue;
    }
    assert.ok(row, "Missing sync target");
    if (row.values["sync / click to remote canvas / median"] !== undefined)
      continue;
    Object.assign(row.values, item.values);
    row.syncRun = run;
    row.syncEnvironment = environment;
  }
}
