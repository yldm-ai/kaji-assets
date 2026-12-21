export interface RenderSchedulerOptions {
  /** Called once per animation frame. Return true if motion continues (e.g. damping). */
  onFrame: () => boolean;
  schedule?: (cb: () => void) => number;
  cancel?: (id: number) => void;
}

export interface RenderScheduler {
  request: (frames?: number) => void;
  setInteracting: (active: boolean) => void;
  setContinuous: (active: boolean) => void;
  dispose: () => void;
}

/**
 * Coalesces on-demand render requests into at most one pending animation frame.
 * Re-entrant calls to request() from inside onFrame() (such as OrbitControls
 * firing its synchronous "change" event during controls.update()) never queue a
 * duplicate requestAnimationFrame.
 */
export function createRenderScheduler(options: RenderSchedulerOptions): RenderScheduler {
  const schedule = options.schedule ?? ((cb) => requestAnimationFrame(cb));
  const cancel = options.cancel ?? ((id) => cancelAnimationFrame(id));

  let rafId = 0;
  let inRender = false;
  let disposed = false;
  let interacting = false;
  let continuous = false;
  let settleFrames = 0;

  const scheduleNext = () => {
    if (disposed || inRender || rafId !== 0) return;
    rafId = schedule(tick);
  };

  const tick = () => {
    rafId = 0;
    if (disposed) return;

    inRender = true;
    let moved = false;
    try {
      moved = options.onFrame();
    } finally {
      inRender = false;
    }

    if (disposed) return;

    if (interacting || continuous || moved) {
      settleFrames = Math.max(settleFrames, 6);
      scheduleNext();
    } else if (settleFrames > 0) {
      settleFrames -= 1;
      scheduleNext();
    }
  };

  return {
    request(frames = 2) {
      if (disposed) return;
      settleFrames = Math.max(settleFrames, frames);
      scheduleNext();
    },
    setInteracting(active) {
      if (disposed) return;
      interacting = active;
      settleFrames = Math.max(settleFrames, active ? 6 : 10);
      scheduleNext();
    },
    setContinuous(active) {
      if (disposed) return;
      continuous = active;
      if (active) {
        scheduleNext();
      }
    },
    dispose() {
      disposed = true;
      if (rafId !== 0) {
        cancel(rafId);
        rafId = 0;
      }
    },
  };
}
