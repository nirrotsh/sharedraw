import type { Shape } from "./shapes";

// Each node is a group so its labels move with it in the editor.
export function votingDiagram(updated: number): Shape[] {
  const shapes: Shape[] = [];
  function base(
    group: string,
    x: number,
    y: number,
    width: number,
    height: number,
  ) {
    const n = shapes.length;
    return {
      id: "voting-" + n,
      index: "a" + n.toString(36),
      version: 1,
      versionNonce: n + 1,
      isDeleted: false,
      x,
      y,
      width,
      height,
      angle: 0,
      strokeColor: "#1e3a5f",
      backgroundColor: "transparent",
      fillStyle: "solid" as const,
      strokeWidth: 2,
      strokeStyle: "solid" as const,
      roundness: null,
      roughness: 0,
      opacity: 100,
      seed: n + 1,
      updated,
      locked: false,
      link: null,
      frameId: null,
      groupIds: group ? [group] : [],
      boundElements: null,
    };
  }
  function label(
    group: string,
    text: string,
    center: number,
    y: number,
    width: number,
    fontSize = 20,
  ) {
    shapes.push({
      ...base(group, center - width / 2, y, width, fontSize * 1.15),
      type: "text",
      text,
      originalText: text,
      fontFamily: 2,
      fontSize,
      textAlign: "center",
      verticalAlign: "top",
      containerId: null,
      autoResize: true,
      lineHeight: 1.15,
    });
  }
  function arrow(x: number, width: number) {
    shapes.push({
      ...base("", x, 80, width, 0),
      type: "arrow",
      points: [
        [0, 0],
        [width, 0],
      ],
      startBinding: null,
      endBinding: null,
      startArrowhead: null,
      endArrowhead: "arrow",
      lastCommittedPoint: null,
    });
  }
  shapes.push({
    ...base("phone", 20, 20, 72, 120),
    type: "rectangle",
    roundness: { type: 3 },
    backgroundColor: "#dbeafe",
  });
  shapes.push({
    ...base("phone", 51, 121, 10, 10),
    type: "ellipse",
    backgroundColor: "#1e3a5f",
  });
  label("phone", "Vote", 56, 68, 42);
  label("phone", "Mobile app", 56, 152, 100);
  arrow(104, 64);
  shapes.push({
    ...base("cloud", 180, 36, 140, 88),
    type: "ellipse",
    backgroundColor: "#f1f5f9",
  });
  label("cloud", "Cloud", 250, 68, 54);
  arrow(332, 64);
  shapes.push({
    ...base("server", 408, 36, 150, 88),
    type: "rectangle",
    roundness: { type: 3 },
    backgroundColor: "#d1fae5",
  });
  label("server", "Java server", 483, 68, 104);
  arrow(570, 94);
  shapes.push({
    ...base("db", 676, 12, 192, 136),
    type: "rectangle",
    roundness: { type: 3 },
    backgroundColor: "#fef3c7",
  });
  label("db", "MySQL", 772, 26, 68);
  shapes.push({
    ...base("db", 676, 61, 192, 0),
    type: "line",
    points: [
      [0, 0],
      [192, 0],
    ],
    startBinding: null,
    endBinding: null,
    startArrowhead: null,
    endArrowhead: null,
    lastCommittedPoint: null,
  });
  label("db", "country_code", 772, 75, 108, 18);
  label("db", "votes", 772, 108, 44, 18);
  return shapes;
}
