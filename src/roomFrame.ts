// Only rendering waits for a frame. Protocol state and acknowledgements stay synchronous.
export function roomFrame(
  render: (scene: boolean, cursors: boolean) => void,
  clock: Pick<
    Window,
    "requestAnimationFrame" | "cancelAnimationFrame"
  > = window,
) {
  let id: number | undefined;
  let scene = false,
    cursors = false;
  function cancel() {
    if (id !== undefined) clock.cancelAnimationFrame(id);
    id = undefined;
    scene = cursors = false;
  }
  function flush() {
    const draw = scene,
      pointers = cursors;
    cancel();
    if (draw || pointers) render(draw, pointers);
  }
  function schedule(change: "scene" | "cursors") {
    if (change === "scene") scene = true;
    else cursors = true;
    id ??= clock.requestAnimationFrame(flush);
  }
  return { schedule, flush, cancel };
}
